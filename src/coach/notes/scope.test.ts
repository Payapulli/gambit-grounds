import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { explorerBook } from '../../openings/explorer'
import type { PacketInputsFile, PacketsFile } from './packetsFile'
import {
  ALT_MIN_GAMES,
  DEFAULT_SCOPE_RULE,
  pickAlternativeUcis,
  subEntryPositionKeys,
  computeScope,
  engineCandidates,
  meetsShare,
  numbered,
  positionKeyOf,
  renderInputs,
  renderScopeMarkdown,
  scopeInputs,
  scopeTotals,
  type ScopeEngineRecord,
  type Snapshot,
  type SnapshotMove,
} from './scope'

const mv = (uci: string, san: string, games: number): SnapshotMove => ({ uci, san, white: games, draws: 0, black: 0 })

/*
 * Synthetic tree. A: 1.e4 e5 (5000): Nf3 2962, Nc3 1000, Bc4 500 (exactly 10 %),
 * d4 499 (just under), h3 20 (= ALT_MIN_GAMES), a3 19 (below). C is under 2000.
 * D and E are the same position by two move orders. F ties B on total and comes
 * later. G sits exactly on 2000 and lists castling as e1h1; H's line castles.
 */
const SYNTH: Snapshot = {
  start: ['e2e4', 'e7e5'],
  nodes: [
    {
      play: ['e2e4', 'e7e5'],
      total: 5000,
      moves: [mv('g1f3', 'Nf3', 2962), mv('b1c3', 'Nc3', 1000), mv('f1c4', 'Bc4', 500), mv('d2d4', 'd4', 499), mv('h2h3', 'h3', 20), mv('a2a3', 'a3', 19)],
    },
    { play: ['e2e4', 'e7e5', 'g1f3', 'b8c6'], total: 3000, moves: [mv('f1b5', 'Bb5', 2000), mv('b1c3', 'Nc3', 1000)] },
    { play: ['e2e4', 'e7e5', 'b1c3', 'b8c6'], total: 1999, moves: [mv('g1f3', 'Nf3', 1999)] },
    { play: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'b1c3'], total: 2500, moves: [mv('g8f6', 'Nf6', 2500)] },
    { play: ['e2e4', 'e7e5', 'b1c3', 'b8c6', 'g1f3'], total: 2500, moves: [mv('g8f6', 'Nf6', 2500)] },
    { play: ['e2e4', 'e7e5', 'f1c4'], total: 3000, moves: [mv('g8f6', 'Nf6', 3000)] },
    { play: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5'], total: 2000, moves: [mv('e1h1', 'O-O', 1500), mv('c2c3', 'c3', 500)] },
    { play: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5', 'e1h1'], total: 2100, moves: [mv('g8f6', 'Nf6', 2100)] },
  ],
}

describe('scope rule on a synthetic tree', () => {
  const s = computeScope(SYNTH)
  const at = (line: string) => s.positions.find((p) => p.line.join(' ') === line)!

  it('share >= 10 % is an exact integer test', () => {
    expect(meetsShare(500, 5000)).toBe(true)
    expect(meetsShare(499, 5000)).toBe(false)
    expect(meetsShare(1, 0)).toBe(false)
  })

  it('keeps nodes with total >= 2000 only, merges transpositions, counts nodes and positions', () => {
    expect(s.nodes).toBe(7)
    expect(s.nodeNotes).toBe(11)
    expect(s.positions).toHaveLength(6)
    expect(s.positions.some((p) => p.line.join(' ') === 'e4 e5 Nc3 Nc6')).toBe(false)
    const d = at('e4 e5 Nf3 Nc6 Nc3')
    expect(d.nodes).toBe(2)
    expect(s.positions.some((p) => p.line.join(' ') === 'e4 e5 Nc3 Nc6 Nf3')).toBe(false)
  })

  it('notes = moves with share >= 10 %; lesser = below 10 % with >= ALT_MIN_GAMES; the rest below min', () => {
    const a = at('e4 e5')
    expect(a.notes.map((m) => m.san)).toEqual(['Nf3', 'Nc3', 'Bc4'])
    expect(a.lesser.map((m) => m.san)).toEqual(['d4', 'h3'])
    expect(a.belowMin.map((m) => m.san)).toEqual(['a3'])
    expect(ALT_MIN_GAMES).toBe(20)
    expect(a.notes[2]).toEqual({ san: 'Bc4', uci: 'f1c4', games: 500, percent: 10 })
  })

  it('castling: e1h1 in a node list becomes chess.js O-O / e1g1; a castling play gives the SAN line', () => {
    const g = at('e4 e5 Nf3 Nc6 Bc4 Bc5')
    expect(g.total).toBe(2000)
    expect(g.notes.map((m) => [m.san, m.uci])).toEqual([
      ['O-O', 'e1g1'],
      ['c3', 'c2c3'],
    ])
    expect(at('e4 e5 Nf3 Nc6 Bc4 Bc5 O-O').notes.map((m) => m.san)).toEqual(['Nf6'])
  })

  it('ranks by total, ties by first appearance; positionKey/fen match the line', () => {
    expect(s.positions.map((p) => [p.line.join(' '), p.rank])).toEqual([
      ['e4 e5', 1],
      ['e4 e5 Nf3 Nc6', 2],
      ['e4 e5 Nf3 Nc6 Nc3', 4],
      ['e4 e5 Bc4', 3],
      ['e4 e5 Nf3 Nc6 Bc4 Bc5', 6],
      ['e4 e5 Nf3 Nc6 Bc4 Bc5 O-O', 5],
    ])
    for (const p of s.positions) {
      const c = new Chess()
      for (const san of p.line) c.move(san)
      expect(p.fen).toBe(c.fen())
      expect(p.positionKey).toBe(positionKeyOf(c.fen()))
      expect(p.commonMistakes).toBe(true) // fewer than 20 positions
    }
  })

  it('inputs: one per (position, note move) in position order', () => {
    const inputs = scopeInputs(s)
    expect(inputs).toHaveLength(10)
    expect(inputs.slice(0, 3)).toEqual(['Nf3', 'Nc3', 'Bc4'].map((move) => ({ positionKey: at('e4 e5').positionKey, line: ['e4', 'e5'], move })))
    const json = JSON.parse(renderInputs({ sets: { zz: [], aa: [] } }, 'synth', inputs)) as PacketInputsFile
    expect(Object.keys(json.sets)).toEqual(['aa', 'synth', 'zz'])
    expect(json.sets.synth).toEqual(inputs)
  })

  it('engine candidates mirror the packet alternatives rule', () => {
    const a = at('e4 e5')
    const record: ScopeEngineRecord = {
      engine: { name: 'test', package: 'test' },
      positions: {
        [a.fen]: {
          depth: 16,
          lines: [
            { uci: 'g1f3', san: 'Nf3' },
            { uci: 'd2d4', san: 'd4' },
            { uci: 'a2a3', san: 'a3' },
          ],
        },
      },
    }
    const e = engineCandidates(a, record)
    expect(e.top).toEqual(['Nf3', 'd4', 'a3'])
    // T-315 cap 4: per note, the first 3 other explorer moves (>= 20 games) plus the engine's best other move not taken (a3);
    // the searched non-note moves are d4 and a3 (h3 is cut by the cap).
    expect(e.commonMistakes).toEqual(['d4', 'a3'])
    expect(e.alternativesPerNote).toEqual([4, 4, 4])
    expect(engineCandidates(at('e4 e5 Bc4'), record)).toEqual({ top: null, commonMistakes: null, alternativesPerNote: null })
    expect(scopeTotals(s, record).subEntries).toBeNull()
    expect(scopeTotals(s, null)).toMatchObject({ positions: 6, notes: 10, commonMistakesPositions: 6, engineSearches: null })
  })

  it('pickAlternativeUcis: cap-1 explorer moves by games plus the engine best other move; the next explorer move when there is none', () => {
    expect(pickAlternativeUcis(['a', 'b', 'c', 'd', 'e'], ['x', 'a'], 'p', 4)).toEqual(['a', 'b', 'c', 'x'])
    expect(pickAlternativeUcis(['a', 'b', 'c', 'd', 'e'], ['p', 'b', 'c'], 'p', 4)).toEqual(['a', 'b', 'c', 'd'])
    expect(pickAlternativeUcis(['a', 'b', 'c', 'd'], ['d'], 'p', 4)).toEqual(['a', 'b', 'c', 'd'])
    expect(pickAlternativeUcis(['a', 'p'], [], 'p', 4)).toEqual(['a'])
    expect(pickAlternativeUcis([], ['p', 'y', 'z'], 'p', 4)).toEqual(['y'])
    expect(pickAlternativeUcis(['a'], ['a'], 'p', 0)).toEqual([])
  })

  it('subEntries = commonMistakes or at least two note moves (ifDeviates)', () => {
    expect(at('e4 e5').ifDeviates).toBe(true)
    expect(at('e4 e5 Bc4').ifDeviates).toBe(false)
    expect(at('e4 e5 Bc4').subEntries).toBe(true) // fewer than 20 positions: all commonMistakes
    const tight = computeScope(SYNTH, { ...DEFAULT_SCOPE_RULE, commonMistakesPositions: 1 })
    const one = tight.positions.find((p) => p.line.join(' ') === 'e4 e5 Bc4')!
    expect(one.commonMistakes).toBe(false)
    expect(one.subEntries).toBe(false)
    expect(subEntryPositionKeys(tight)).toEqual(tight.positions.filter((p) => p.commonMistakes || p.notes.length >= 2).map((p) => p.positionKey))
  })

  it('renders the markdown deterministically, with pending engine columns without a record', () => {
    const md = renderScopeMarkdown('synth', 'x.json', SYNTH, s, null, 'x.engine.json')
    expect(renderScopeMarkdown('synth', 'x.json', SYNTH, s, null, 'x.engine.json')).toBe(md)
    expect(md).toContain('| Positions (distinct positionKey) | 6 |')
    expect(md).toContain('pending')
    expect(numbered(['e4', 'e5', 'Nc3'])).toBe('1.e4 e5 2.Nc3')
  })
})

// ---- the real Vienna snapshot and the committed files ---------------------------------

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const readJson = <T>(p: string): T => JSON.parse(readFileSync(join(ROOT, p), 'utf8')) as T
const SNAPSHOT_PATH = 'data/raw/explorer/masters-vienna.json'
const ENGINE_PATH = 'data/coach/packets/vienna.engine.json'
const snapshot = readJson<Snapshot>(SNAPSHOT_PATH)
const record = existsSync(join(ROOT, ENGINE_PATH)) ? readJson<ScopeEngineRecord>(ENGINE_PATH) : null

describe('Vienna pilot scope (data/raw/explorer/masters-vienna.json)', () => {
  const s = computeScope(snapshot)

  it('counts: 55 nodes (103 node-notes) -> 28 positions, 55 notes, 20 commonMistakes positions', () => {
    expect(s.nodes).toBe(55)
    expect(s.nodeNotes).toBe(103)
    expect(s.positions).toHaveLength(28)
    expect(scopeInputs(s)).toHaveLength(55)
    expect(s.positions.filter((p) => p.commonMistakes)).toHaveLength(20)
    // Every in-scope node is one of the positions.
    const keys = new Set(s.positions.map((p) => p.positionKey))
    for (const n of snapshot.nodes.filter((x) => x.total >= 2000)) {
      const c = new Chess()
      for (const u of n.play) c.move({ from: u.slice(0, 2), to: ({ e1h1: 'g1', e8h8: 'g8', e1a1: 'c1', e8a8: 'c8' } as Record<string, string>)[u] ?? u.slice(2, 4) })
      expect(keys.has(positionKeyOf(c.fen()))).toBe(true)
    }
  })

  it('agrees with the app explorer book (totals and move counts per position)', () => {
    for (const p of s.positions) {
      const t = explorerBook.lookup(p.fen)
      expect(t.total).toBe(p.total)
      const all = [...p.notes, ...p.lesser, ...p.belowMin]
      expect(all.map((m) => [m.san, m.games]).sort()).toEqual(t.moves.map((m) => [m.san, m.games]).sort())
      for (const m of p.notes) expect(m.games * 10).toBeGreaterThanOrEqual(p.total)
      for (const m of [...p.lesser, ...p.belowMin]) expect(m.games * 10).toBeLessThan(p.total)
    }
  })

  it('the commonMistakes positions are the 20 highest totals', () => {
    const totals = s.positions.map((p) => p.total).sort((a, b) => b - a)
    const cut = totals[19]
    for (const p of s.positions) {
      if (p.commonMistakes) expect(p.total).toBeGreaterThanOrEqual(cut)
      else expect(p.total).toBeLessThanOrEqual(cut)
    }
  })

  it('data/coach/packets/inputs.json (set vienna) is the scope (notes:scope is not stale)', () => {
    const inputs = readJson<PacketInputsFile>('data/coach/packets/inputs.json')
    expect(inputs.sets.vienna).toEqual(scopeInputs(s))
    expect(readFileSync(join(ROOT, 'data/coach/packets/inputs.json'), 'utf8')).toBe(renderInputs(inputs, 'vienna', scopeInputs(s)))
  })

  it('docs/COACH_SCOPE.md is up to date with the snapshot and the recorded engine output', () => {
    const md = readFileSync(join(ROOT, 'docs/COACH_SCOPE.md'), 'utf8')
    expect(md).toBe(renderScopeMarkdown('vienna', SNAPSHOT_PATH, snapshot, s, record, ENGINE_PATH))
  })

  it('the committed packets cover every scope position, and their sub-entries match the bounded rule', () => {
    expect(record).not.toBeNull()
    const t = scopeTotals(s, record)
    expect(t.subEntries).not.toBeNull()
    const stored = readJson<PacketsFile>('data/coach/packets/vienna.json')
    expect(stored.packets).toHaveLength(55)
    let sum = 0
    for (const p of s.positions) {
      const e = engineCandidates(p, record)
      p.notes.forEach((n, i) => {
        const sp = stored.packets.find((x) => x.positionKey === p.positionKey && x.move === n.san)!
        expect(sp).toBeDefined()
        expect(sp.packet.alternatives).toHaveLength(e.alternativesPerNote![i])
        expect(sp.packet.alternatives.length).toBeLessThanOrEqual(s.rule.maxAlternatives)
        for (const a of sp.packet.alternatives) {
          // Either an explorer move with enough games, or an engine top move.
          const ex = sp.packet.explorer.moves.find((m) => m.san === a.san)
          expect((ex !== undefined && ex.games >= ALT_MIN_GAMES) || a.engineRank !== null).toBe(true)
        }
        sum += sp.packet.alternatives.length
      })
    }
    expect(sum).toBe(t.subEntries)
  })
})
