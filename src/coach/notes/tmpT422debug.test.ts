import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { it } from 'vitest'
import { computeScope, engineCandidates, type Snapshot, type ScopeEngineRecord } from './scope'
import { setConfig } from './sets'
import type { PacketsFile } from './packetsFile'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const rj = <T>(p: string): T => JSON.parse(readFileSync(join(ROOT, p), 'utf8')) as T

it('debug T-422', () => {
  const cfg = setConfig('kid')
  const snap = rj<Snapshot>(cfg.snapshot)
  const rec = rj<ScopeEngineRecord>('data/coach/packets/kid.engine.json')
  const st = rj<PacketsFile>('data/coach/packets/kid.json')
  const all = computeScope(snap, { ...cfg.rule, noteSide: undefined })
  const side = computeScope(snap, cfg.rule)
  let mSide = 0
  let mAll = 0
  for (const p of side.positions) {
    const pa = all.positions.find((x) => x.positionKey === p.positionKey)!
    const es = engineCandidates(p, rec, side.rule)
    const ea = engineCandidates(pa, rec, all.rule)
    p.notes.forEach((n, i) => {
      const sp = st.packets.find((x) => x.positionKey === p.positionKey && x.move === n.san)!
      if (sp.packet.alternatives.length !== es.alternativesPerNote![i]) mSide++
      if (sp.packet.alternatives.length !== ea.alternativesPerNote![i]) mAll++
    })
  }
  console.log(`T422DEBUG mismatches vs side scope ${mSide}, vs all-sides scope ${mAll}`)
})
