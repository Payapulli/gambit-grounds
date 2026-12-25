import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { buildPacket, engineFens, PACKET_ENGINE_BUDGET, type EngineRecord, type PacketInput, type RecordedPosition } from './packet'
import { serialise } from './packetsFile'
import { canonicalJson } from './hash'
import { DEFAULT_SCOPE_RULE, computeScope, type Snapshot } from './scope'
import { setDeps } from './setDeps'
import { DEFAULT_SET, DEFAULT_SET_RULE, SETS, parseSetArgs, setConfig, setPaths } from './sets'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const json = (p: string): unknown => JSON.parse(readFileSync(join(ROOT, p), 'utf8'))

describe('set config (src/coach/notes/sets.ts)', () => {
  it('every set names an existing snapshot and ideas file; the Vienna rule is the scope default', () => {
    for (const c of Object.values(SETS)) {
      expect(c.name in SETS).toBe(true)
      expect(() => json(c.snapshot)).not.toThrow()
      expect(() => json(c.ideas)).not.toThrow()
    }
    expect(DEFAULT_SET_RULE).toEqual(DEFAULT_SCOPE_RULE)
    expect(setConfig('vienna').rule).toEqual(DEFAULT_SCOPE_RULE)
    expect(() => setConfig('nope')).toThrow(/unknown set/)
    expect(setPaths('kid')).toMatchObject({ packets: 'data/coach/packets/kid.json', engine: 'data/coach/packets/kid.engine.json' })
  })

  it('T-422: the KID rule is the default rule with total >= 1000 and Black as the note side; Vienna keeps both sides', () => {
    expect(setConfig('kid').rule).toEqual({ ...DEFAULT_SET_RULE, minTotal: 1000, noteSide: 'b' })
    expect(setConfig('vienna').rule.noteSide).toBeUndefined()
  })

  it('T-424: the Caro-Kann rule is the default rule (total >= 2000) with Black as the note side', () => {
    expect(setConfig('caro-kann')).toMatchObject({
      snapshot: 'data/raw/explorer/masters-caro-kann.json',
      ideas: 'data/ideas/caro-kann.json',
      scopeDoc: 'docs/COACH_SCOPE_CARO_KANN.md',
    })
    expect(setConfig('caro-kann').rule).toEqual({ ...DEFAULT_SET_RULE, noteSide: 'b' })
    expect(parseSetArgs(['--set', 'caro-kann', '--check'])).toEqual({ set: 'caro-kann', check: true })
  })

  it('parses --set and --check; the default set is vienna; unknown input is an error', () => {
    expect(parseSetArgs([])).toEqual({ set: DEFAULT_SET, check: false })
    expect(parseSetArgs(['--check'])).toEqual({ set: 'vienna', check: true })
    expect(parseSetArgs(['--set', 'kid', '--check'])).toEqual({ set: 'kid', check: true })
    expect(parseSetArgs(['--set=kid'])).toEqual({ set: 'kid', check: false })
    expect(parseSetArgs(['--set', 'zzz'])).toHaveProperty('error')
    expect(parseSetArgs(['--set'])).toHaveProperty('error')
    expect(parseSetArgs(['--bogus'])).toHaveProperty('error')
  })
})

describe('serialise layout', () => {
  it('keeps short values on one line, indents long ones, and parses back to the same data', () => {
    const v = { b: [1, 2, 3], a: { long: 'x'.repeat(300), s: { cp: 3 } } }
    const text = serialise(v)
    expect(text).toContain('"b": [1,2,3]')
    expect(text).toContain('"s": {"cp":3}')
    expect(text.split('\n').length).toBeGreaterThan(3)
    expect(canonicalJson(JSON.parse(text))).toBe(canonicalJson(v))
    expect(text.endsWith('\n')).toBe(true)
  })
})

/*
 * KID packets from a TINY FIXTURE engine (no Stockfish, no Vienna files): the
 * "engine" lists the first legal moves of the position with made-up scores.
 * The test is about the pipeline's wiring per set (snapshot, ideas, thresholds,
 * sub-entry positions), not about chess content; nothing here is stored.
 */
function fakePosition(fen: string): RecordedPosition | null {
  const c = new Chess(fen)
  const moves = c.moves({ verbose: true })
  if (moves.length === 0) return null
  const lines = moves.slice(0, PACKET_ENGINE_BUDGET.multiPv).map((m, i) => ({
    uci: `${m.from}${m.to}${m.promotion ?? ''}`,
    san: m.san,
    scoreStm: { cp: 10 * i },
    score: { cp: c.turn() === 'w' ? 10 * i : -10 * i },
    pv: [m.san],
  }))
  return { depth: PACKET_ENGINE_BUDGET.depth, lines }
}

function fakeRecord(inputs: PacketInput[], deps: Parameters<typeof engineFens>[2]): EngineRecord {
  const record: EngineRecord = { engine: { name: 'fixture', package: 'fixture' }, budget: { ...PACKET_ENGINE_BUDGET }, positions: {} }
  for (let round = 0; round < 4; round++) {
    const missing = [...new Set(inputs.flatMap((i) => engineFens(i, record, deps)))].filter((f) => !(f in record.positions))
    if (missing.length === 0) return record
    for (const f of missing) record.positions[f] = fakePosition(f)
  }
  throw new Error('fixture engine: FENs still missing after 4 rounds')
}

describe('KID set (data/raw/explorer/masters-kid.json): small packet set from a fixture engine', () => {
  const cfg = setConfig('kid')
  const snapshot = json(cfg.snapshot) as Snapshot
  const ideas = json(cfg.ideas)
  // Only the first position is a commonMistakes position, so the other kinds show up.
  const rule = { ...cfg.rule, commonMistakesPositions: 1 }
  const sd = setDeps(snapshot, ideas, rule)
  const withSubs = sd.scope.positions.filter((p) => p.subEntries)
  const without = sd.scope.positions.filter((p) => !p.subEntries)
  const pick = [...withSubs.slice(0, 2), ...without.slice(0, 2)]
  const inputs = pick.map((p) => sd.inputs.find((i) => i.positionKey === p.positionKey)!)
  const record = fakeRecord(inputs, sd.deps)
  const packets = inputs.map((i) => buildPacket(i, record, sd.deps))

  it('the scope comes from the KID snapshot (its own total and notes), with the set rule', () => {
    expect(sd.scope.rule).toEqual(rule)
    // The note side is Black: the first position is the first snapshot node with Black to move (odd ply count from the initial position).
    expect(sd.scope.positions[0].total).toBe(snapshot.nodes.find((n) => n.play.length % 2 === 1 && n.total >= rule.minTotal)!.total)
    expect(sd.scope.positions[0].commonMistakes).toBe(true)
    expect(computeScope(snapshot, rule).positions).toHaveLength(sd.scope.positions.length)
    expect(withSubs.length).toBeGreaterThan(0)
  })

  it('packets use the KID explorer snapshot only, and match the scope input', () => {
    expect(sd.deps.explorer!.snapshots).toHaveLength(1)
    expect(packets.length).toBeGreaterThan(0)
    packets.forEach((p, k) => {
      const pos = pick[k]
      expect(p.positionKey).toBe(pos.positionKey)
      expect(p.explorer.inTree).toBe(true)
      expect(p.explorer.total).toBe(pos.total)
      expect(p.move.line).toEqual(pos.line)
      expect(p.explorer.moves.map((m) => m.san).sort()).toEqual([...pos.notes, ...pos.lesser, ...pos.belowMin].map((m) => m.san).sort())
    })
  })

  it('alternatives: capped, and only in commonMistakes / ifDeviates positions', () => {
    packets.forEach((p, k) => {
      const subs = pick[k].subEntries
      expect(p.alternatives.length).toBeLessThanOrEqual(rule.maxAlternatives)
      if (!subs) expect(p.alternatives).toEqual([])
      else expect(p.alternatives.length).toBeGreaterThan(0)
      for (const a of p.alternatives) expect(a.uci).not.toBe(p.move.uci)
    })
  })

  it('rebuilding gives identical packets, and the record holds exactly the needed FENs', () => {
    expect(canonicalJson(inputs.map((i) => buildPacket(i, record, sd.deps)))).toBe(canonicalJson(packets))
    const needed = new Set(inputs.flatMap((i) => engineFens(i, record, sd.deps)))
    expect([...needed].sort()).toEqual(Object.keys(record.positions).sort())
  })
})
