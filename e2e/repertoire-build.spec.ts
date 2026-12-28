import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import type { Score } from '../src/engine/uci'
import type { LineTree, OpeningConfig, RepertoireEngineRecord } from '../src/repertoire/types'
import { diffPaths, serialise } from '../src/coach/notes/packetsFile'

/*
 * T-402 repertoire:build generator with the REAL Stockfish worker (as
 * e2e/notes-packets.spec.ts). The page imports the app's own modules from the
 * dev server (engine + the pure tree builder src/repertoire/tree.ts, whose
 * data imports Vite resolves); the Node side reads/writes files and compares.
 * Off by default; run through `npm run repertoire:build`.
 *
 * Loop: engineFensNeeded(record) -> analyse the missing FENs at the D44
 * budget (depth 16, 1.5M nodes, MultiPV 3, Clear Hash) -> repeat until none
 * is missing (which positions are reached depends on the engine's verdicts).
 * Then (T-661) the same loop over unusualFensNeeded(record): opponent nodes
 * searched with MultiPV 10 (record.unusual, UNUSUAL_ENGINE_BUDGET) and the
 * punishing-line positions with the D44 MultiPV 3 budget (record.positions).
 * Then buildLineTree with the ECO name source (src/openings/eco.ts).
 */
const RUN = process.env.REPERTOIRE_BUILD === '1'
const CHECK = process.env.REPERTOIRE_BUILD_CHECK === '1'
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const OPENING = process.env.REPERTOIRE_OPENING ?? ''
const MODULES = { browser: '/src/engine/browser.ts', tree: '/src/repertoire/tree.ts', unusual: '/src/repertoire/unusual.ts', continuation: '/src/repertoire/continuation.ts', eco: '/src/openings/eco.ts' }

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

test('repertoire:build: record engine data and build the line tree (write, or --check against the stored files)', async ({ page }) => {
  test.skip(!RUN, 'run with npm run repertoire:build -- --opening <id>')
  test.setTimeout(7_200_000)
  await page.goto('/?testBot=off#/explorer')
  const openings = (JSON.parse(readFileSync(join(ROOT, 'data/repertoire/openings.json'), 'utf8')) as { openings: OpeningConfig[] }).openings
  const config = openings.find((o) => o.id === OPENING)
  expect(config, `no opening "${OPENING}" in data/repertoire/openings.json`).toBeDefined()
  const snapshot = JSON.parse(readFileSync(join(ROOT, (config as OpeningConfig).snapshot), 'utf8')) as unknown
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }
  const stockfish = pkg.dependencies.stockfish
  expect(stockfish, 'package.json pins an exact stockfish version').toMatch(/^\d+\.\d+\.\d+$/)

  // T-707: write mode may reuse the searches of the stored engine file (same engine package and D44 budget):
  // a search at a fixed depth/nodes budget with Clear Hash on one thread is deterministic, so a reused
  // search equals a new one. Only positions the build asks for are copied, so the record holds exactly what the
  // tree needs. --check never reuses (it rebuilds everything from the engine and compares).
  const storedEnginePath = join(ROOT, `data/repertoire/${OPENING}.engine.json`)
  const cache: RepertoireEngineRecord | null = !CHECK && process.env.REPERTOIRE_BUILD_FRESH !== '1' && existsSync(storedEnginePath)
    ? (JSON.parse(readFileSync(storedEnginePath, 'utf8')) as RepertoireEngineRecord)
    : null
  const result = await page.evaluate(
    async ({ config, snapshot, stockfish, m, cache }) => {
      const { createBrowserEngine } = (await import(/* @vite-ignore */ m.browser)) as { createBrowserEngine: () => PageEngine }
      const T = (await import(/* @vite-ignore */ m.tree)) as {
        REPERTOIRE_ENGINE_BUDGET: RepertoireEngineRecord['budget']
        engineFensNeeded(c: unknown, s: unknown, r: RepertoireEngineRecord): string[]
        unusualFensNeeded(c: unknown, s: unknown, r: RepertoireEngineRecord): { wide: string[]; top: string[] }
        buildLineTree(c: unknown, s: unknown, book: unknown, r: RepertoireEngineRecord): LineTree
      }
      const U = (await import(/* @vite-ignore */ m.unusual)) as { UNUSUAL_ENGINE_BUDGET: RepertoireEngineRecord['budget'] }
      const C = (await import(/* @vite-ignore */ m.continuation)) as { CONTINUE_TARGET_YOUR_MOVES: number }
      const E = (await import(/* @vite-ignore */ m.eco)) as { ecoNames: { lookup(fen: string): { name: string; eco: string } | null } }
      const B = T.REPERTOIRE_ENGINE_BUDGET
      const record: RepertoireEngineRecord = { engine: { name: '', package: `stockfish@${stockfish}` }, budget: { ...B }, positions: {} }
      const log: string[] = []
      const sameBudget = (a: RepertoireEngineRecord['budget'] | undefined, b: RepertoireEngineRecord['budget']) =>
        !!a && a.depth === b.depth && a.nodes === b.nodes && a.multiPv === b.multiPv && a.clearHash === b.clearHash && a.go === b.go
      const usable = cache !== null && cache.engine.package === record.engine.package && sameBudget(cache.budget, B)
      if (usable) record.engine.name = cache.engine.name
      /** Copies the stored search of each FEN when there is one; returns the FENs still to analyse. */
      const reuse = (fens: string[], from: RepertoireEngineRecord['positions'] | undefined, into: RepertoireEngineRecord['positions']) => {
        if (!usable || !from) return fens
        const left: string[] = []
        for (const fen of fens) {
          const key = fen.split(' ').slice(0, 4).join(' ')
          if (Object.prototype.hasOwnProperty.call(from, key)) into[key] = from[key]
          else left.push(fen)
        }
        return left
      }
      let reused = 0
      // T-707: the tree continues the short not-in-snapshot leaves with Stockfish's line (searches in `positions`).
      record.continuation = { targetYourMoves: C.CONTINUE_TARGET_YOUR_MOVES }
      const analyse = async (engine: PageEngine, fen: string, multiPv: number, into: RepertoireEngineRecord['positions']) => {
        const a = await engine.analyse(fen, { depth: B.depth, nodes: B.nodes }, { multiPv })
        const t = a.topLines
        if (!t) throw new Error(`no top lines for ${fen}`)
        const key = fen.split(' ').slice(0, 4).join(' ')
        into[key] = {
          fen,
          depth: t.depth,
          lines: t.lines.map((l) => ({ uci: l.move.uci, san: l.move.san, scoreStm: l.scoreStm, score: l.score, pv: l.pv })),
        }
      }
      const finish = (engine: PageEngine) => {
        const name = engine.engineName()
        engine.dispose()
        if (!name) throw new Error('engine sent no id name')
        if (record.engine.name && record.engine.name !== name) throw new Error(`engine name changed: ${record.engine.name} vs ${name}`)
        record.engine.name = name
      }
      for (let round = 1; ; round++) {
        const needed = T.engineFensNeeded(config, snapshot, record)
        if (needed.length === 0) break
        if (round > 80) throw new Error('engine FENs still missing after 80 rounds')
        const missing = reuse(needed, cache?.positions, record.positions)
        reused += needed.length - missing.length
        if (missing.length === 0) continue
        const engine = createBrowserEngine()
        await engine.whenReady()
        for (const fen of missing) await analyse(engine, fen, B.multiPv, record.positions)
        finish(engine)
        log.push(`round ${round}: analysed ${missing.length} position(s)`)
      }
      // T-661: unusual replies (MultiPV 10 at the first opponent nodes) and their punishing lines (D44 MultiPV 3).
      const UB = U.UNUSUAL_ENGINE_BUDGET
      record.unusual = { budget: { ...UB }, positions: {} }
      for (let round = 1; ; round++) {
        const raw = T.unusualFensNeeded(config, snapshot, record)
        if (raw.wide.length === 0 && raw.top.length === 0) break
        if (round > 80) throw new Error('unusual-reply engine FENs still missing after 80 rounds')
        const UBok = usable && cache?.unusual !== undefined && sameBudget(cache.unusual.budget, UB)
        const need = {
          wide: UBok ? reuse(raw.wide, cache?.unusual?.positions, record.unusual.positions) : raw.wide,
          top: reuse(raw.top, cache?.positions, record.positions),
        }
        reused += raw.wide.length + raw.top.length - need.wide.length - need.top.length
        if (need.wide.length === 0 && need.top.length === 0) continue
        const engine = createBrowserEngine()
        await engine.whenReady()
        for (const fen of need.wide) await analyse(engine, fen, UB.multiPv, record.unusual.positions)
        for (const fen of need.top) await analyse(engine, fen, B.multiPv, record.positions)
        finish(engine)
        log.push(`unusual round ${round}: analysed ${need.wide.length} MultiPV ${UB.multiPv} + ${need.top.length} MultiPV ${B.multiPv} position(s)`)
      }
      const book = {
        lookup(fen: string) {
          const r = E.ecoNames.lookup(fen)
          return r ? { name: r.name, eco: r.eco } : { name: null, eco: null }
        },
      }
      log.push(`reused ${reused} stored search(es) from the committed engine file`)
      return { record, tree: T.buildLineTree(config, snapshot, book, record), log }
    },
    { config, snapshot, stockfish, m: MODULES, cache },
  )

  const enginePath = join(ROOT, `data/repertoire/${OPENING}.engine.json`)
  const treePath = join(ROOT, `data/repertoire/${OPENING}.tree.json`)
  for (const l of result.log) console.log(`  ${OPENING}: ${l}`)
  console.log(`REPERTOIRE BUILD mode: ${CHECK ? 'check' : 'write'}; engine "${result.record.engine.name}", ${Object.keys(result.record.positions).length} positions, ${Object.keys(result.tree.nodes).length} tree nodes, ${result.tree.unusual?.length ?? 0} unusual branches`)
  const failures: string[] = []
  if (CHECK) {
    if (!existsSync(enginePath) || !existsSync(treePath)) failures.push(`${OPENING}: stored files missing (run npm run repertoire:build first)`)
    else {
      const sr = JSON.parse(readFileSync(enginePath, 'utf8')) as unknown
      const st = JSON.parse(readFileSync(treePath, 'utf8')) as unknown
      for (const p of diffPaths(sr, result.record)) failures.push(`engine record differs at ${p}`)
      for (const p of diffPaths(st, result.tree)) failures.push(`tree differs at ${p}`)
      if (serialise(result.record) !== readFileSync(enginePath, 'utf8') || serialise(result.tree) !== readFileSync(treePath, 'utf8')) {
        if (failures.length === 0) failures.push('files differ in layout only')
      }
    }
    for (const f of failures) console.log(`    DIFFERENT ${f}`)
    if (failures.length === 0) console.log(`  ${OPENING}: SAME (engine record and tree identical to the stored files)`)
  } else {
    writeFileSync(enginePath, serialise(result.record))
    writeFileSync(treePath, serialise(result.tree))
    console.log(`  ${OPENING}: wrote data/repertoire/${OPENING}.engine.json and ${OPENING}.tree.json`)
  }
  console.log(`REPERTOIRE BUILD ${CHECK ? (failures.length === 0 ? 'CHECK PASS' : `CHECK FAIL (${failures.length})`) : 'WRITE DONE'}`)
  expect(failures).toEqual([])
})
