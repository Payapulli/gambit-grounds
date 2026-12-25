import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import type { EngineRecord, Packet, PacketEngineBudget, PacketInput } from '../src/coach/notes/packet'
import type { Score } from '../src/engine/uci'
import {
  compareEngineRecords,
  comparePacketsFiles,
  packetsFile,
  serialise,
  type PacketInputsFile,
  type PacketsFile,
} from '../src/coach/notes/packetsFile'
import { DEFAULT_SET, setConfig, setPaths, type SetRule } from '../src/coach/notes/sets'
import type { SetDeps } from '../src/coach/notes/setDeps'
import { computeScope, subEntryPositionKeys, type Snapshot } from '../src/coach/notes/scope'

/*
 * T-306 notes:packets generator with the REAL Stockfish worker (stockfish@19.0.2
 * lite single-threaded WASM served by the vite plugin). As in
 * e2e/ideas-sanity.spec.ts and e2e/top-lines-stability.spec.ts, the page
 * imports the app's own modules from the dev server (the engine AND the pure
 * packet builder src/coach/notes/packet.ts, whose data imports Vite resolves);
 * no test hook is added to the app. The Node side only hashes, writes and
 * compares (src/coach/notes/packetsFile.ts).
 *
 * Off by default; run through `npm run notes:packets` (scripts/notes-packets.ts),
 * which sets NOTES_PACKETS=1 and, for `-- --check`, NOTES_PACKETS_CHECK=1.
 *
 * For the one set named by NOTES_PACKETS_SET (default vienna; src/coach/notes/sets.ts
 * lists the sets; `npm run notes:packets -- --set <name>`), whose inputs are in
 * data/coach/packets/inputs.json and whose explorer snapshot and ideas file
 * are read here and passed to the page (src/coach/notes/setDeps.ts):
 *   1. ask the builder which FENs it needs (engineFens), analyse the missing
 *      ones with a fresh engine at the packet budget (TOP_LINES_BUDGET, MultiPV
 *      3, Clear Hash before each search: D44), and repeat until nothing is
 *      missing (engine-only alternatives are known only once the position
 *      before the move has been analysed);
 *   2. build every packet with buildPacket from that recorded engine output;
 *   3. write data/coach/packets/<set>.json and <set>.engine.json, or with
 *      --check compare them with the stored files and fail on any difference.
 */
const RUN = process.env.NOTES_PACKETS === '1'
const CHECK = process.env.NOTES_PACKETS_CHECK === '1'
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const DIR = join(ROOT, 'data/coach/packets')
const MODULES = { browser: '/src/engine/browser.ts', packet: '/src/coach/notes/packet.ts', setDeps: '/src/coach/notes/setDeps.ts' }
const SET = process.env.NOTES_PACKETS_SET || DEFAULT_SET

interface PageEngine {
  whenReady(): Promise<void>
  analyse(
    fen: string,
    budget: unknown,
    options: { multiPv: number },
  ): Promise<{ topLines?: { depth: number; lines: Array<{ move: { uci: string; san: string }; scoreStm: Score; score: Score; pv: string[] }> } | null }>
  engineName(): string | null
  dispose(): void
}
interface PacketModule {
  PACKET_ENGINE_BUDGET: PacketEngineBudget
  engineFens(input: PacketInput, record: Pick<EngineRecord, 'positions'>, deps: SetDeps['deps']): string[]
  buildPacket(input: PacketInput, record: EngineRecord, deps: SetDeps['deps']): Packet
}
interface SetDepsModule {
  setDeps(snapshot: unknown, ideasData: unknown, rule: SetRule): SetDeps
}

test('notes:packets: build fact packets with the real engine (write, or --check against the stored files)', async ({ page }) => {
  test.skip(!RUN, 'run with npm run notes:packets')
  // T-310: the Vienna pilot set (55 packets, about 200 searches) needs more than the T-306 30 minutes on slow machines.
  test.setTimeout(7_200_000)
  await page.goto('/?testBot=off#/explorer') // board only: the page itself starts no engine
  const cfg = setConfig(SET)
  const allInputs = JSON.parse(readFileSync(join(DIR, 'inputs.json'), 'utf8')) as PacketInputsFile
  expect(allInputs.sets[SET], `inputs.json has no set "${SET}" (run npm run notes:scope -- --set ${SET})`).toBeDefined()
  const inputs: PacketInputsFile = { sets: { [SET]: allInputs.sets[SET] } }
  const data = {
    snapshot: JSON.parse(readFileSync(join(ROOT, cfg.snapshot), 'utf8')) as unknown,
    ideas: JSON.parse(readFileSync(join(ROOT, cfg.ideas), 'utf8')) as unknown,
    rule: cfg.rule,
    subEntryKeys: [] as string[],
  }
  // The scope as this checkout computes it (scope.ts imports only chess.js, so Node loads it here).
  data.subEntryKeys = subEntryPositionKeys(computeScope(data.snapshot as Snapshot, cfg.rule)).sort()
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }
  const stockfish = pkg.dependencies.stockfish
  expect(stockfish, 'package.json pins an exact stockfish version').toMatch(/^\d+\.\d+\.\d+$/)

  const result = await page.evaluate(
    async ({ inputs, data, stockfish, m }) => {
      const { createBrowserEngine } = (await import(/* @vite-ignore */ m.browser)) as { createBrowserEngine: () => PageEngine }
      const P = (await import(/* @vite-ignore */ m.packet)) as PacketModule
      const D = (await import(/* @vite-ignore */ m.setDeps)) as SetDepsModule
      const { deps } = D.setDeps(data.snapshot, data.ideas, data.rule)
      // T-422: playwright.config.ts reuses a running dev server on port 5173. If that server serves other
      // src/coach/notes code (another checkout, or modules it did not reload), the page's scope differs from
      // this checkout's and the packets would be built silently wrong. Fail loud instead.
      const pageKeys = [...(deps.alternativesAt ?? [])].sort()
      if (JSON.stringify(pageKeys) !== JSON.stringify(data.subEntryKeys))
        throw new Error(
          `the dev server's src/coach/notes scope differs from this checkout's (sub-entry positions: page ${pageKeys.length}, checkout ${data.subEntryKeys.length}); stop the server on port 5173 and rerun`,
        )
      const B = P.PACKET_ENGINE_BUDGET
      const sets: Record<string, { record: EngineRecord; packets: Packet[]; log: string[] }> = {}
      for (const set of Object.keys(inputs.sets).sort()) {
        const pairs = inputs.sets[set]
        const record: EngineRecord = { engine: { name: '', package: `stockfish@${stockfish}` }, budget: { ...B }, positions: {} }
        const log: string[] = []
        for (let round = 1; ; round++) {
          const missing = [...new Set(pairs.flatMap((p) => P.engineFens(p, record, deps)))]
            .filter((f) => !Object.prototype.hasOwnProperty.call(record.positions, f))
            .sort()
          if (missing.length === 0) break
          if (round > 4) throw new Error(`${set}: engine FENs still missing after 4 rounds`)
          const engine = createBrowserEngine()
          await engine.whenReady()
          for (const fen of missing) {
            const a = await engine.analyse(fen, { depth: B.depth, nodes: B.nodes }, { multiPv: B.multiPv })
            const t = a.topLines
            record.positions[fen] = t
              ? { depth: t.depth, lines: t.lines.map((l) => ({ uci: l.move.uci, san: l.move.san, scoreStm: l.scoreStm, score: l.score, pv: l.pv })) }
              : null
          }
          const name = engine.engineName()
          engine.dispose()
          if (!name) throw new Error('engine sent no id name')
          if (record.engine.name && record.engine.name !== name) throw new Error(`engine name changed: ${record.engine.name} vs ${name}`)
          record.engine.name = name
          log.push(`round ${round}: analysed ${missing.length} position(s)`)
        }
        sets[set] = { record, packets: pairs.map((p) => P.buildPacket(p, record, deps)), log }
      }
      return { budget: B, sets }
    },
    { inputs, data, stockfish, m: MODULES },
  )

  console.log(`NOTES PACKETS mode: ${CHECK ? 'check' : 'write'}; budget ${JSON.stringify(result.budget)}`)
  const failures: string[] = []
  for (const set of Object.keys(result.sets).sort()) {
    const { record, packets, log } = result.sets[set]
    for (const l of log) console.log(`  ${set}: ${l}`)
    const fresh = packetsFile(set, packets)
    const packetsPath = join(ROOT, setPaths(set).packets)
    const enginePath = join(ROOT, setPaths(set).engine)
    console.log(`  ${set}: engine "${record.engine.name}" (${record.engine.package}), ${Object.keys(record.positions).length} positions, ${fresh.packets.length} packets`)
    for (const p of fresh.packets) console.log(`    ${p.positionKey} | ${p.move}  sha256 ${p.packetHash}`)
    if (CHECK) {
      if (!existsSync(packetsPath) || !existsSync(enginePath)) {
        failures.push(`${set}: stored files missing (run npm run notes:packets first)`)
        continue
      }
      const stored = JSON.parse(readFileSync(packetsPath, 'utf8')) as PacketsFile
      const storedRecord = JSON.parse(readFileSync(enginePath, 'utf8')) as EngineRecord
      const diffs = [...comparePacketsFiles(stored, fresh), ...compareEngineRecords(storedRecord, record)]
      for (const d of diffs) console.log(`    DIFFERENT ${set}: ${d}`)
      if (diffs.length === 0) console.log(`  ${set}: SAME (${fresh.packets.length} packets and the engine record identical to the stored files)`)
      failures.push(...diffs.map((d) => `${set}: ${d}`))
    } else {
      mkdirSync(DIR, { recursive: true })
      writeFileSync(packetsPath, serialise(fresh))
      writeFileSync(enginePath, serialise(record))
      console.log(`  ${set}: wrote data/coach/packets/${set}.json and ${set}.engine.json`)
    }
  }
  console.log(`NOTES PACKETS ${CHECK ? (failures.length === 0 ? 'CHECK PASS' : `CHECK FAIL (${failures.length} difference(s))`) : 'WRITE DONE'}`)
  expect(failures).toEqual([])
})
