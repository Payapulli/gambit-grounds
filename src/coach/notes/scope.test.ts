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
  mergeScopeDoc,
  renderInputs,
  renderScopeMarkdown,
  SCOPE_GENERATED_END,
  scopeDocGeneratedPart,
  scopeDocIsFresh,
  scopeDocTail,
  scopeInputs,
  scopeTotals,
  type ScopeEngineRecord,
  type Snapshot,
  type SnapshotMove,
} from './scope'
import { setConfig, setPaths } from './sets'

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

  it('T-422 note side: noteSide b keeps only Black-to-move nodes (all note moves Black), noteSide w only White-to-move; unset keeps both', () => {
    const black = computeScope(SYNTH, { ...DEFAULT_SCOPE_RULE, noteSide: 'b' })
    expect(black.nodes).toBe(4)
    expect(black.nodeNotes).toBe(4)
    expect(black.positions.map((p) => p.line.join(' '))).toEqual(['e4 e5 Nf3 Nc6 Nc3', 'e4 e5 Bc4', 'e4 e5 Nf3 Nc6 Bc4 Bc5 O-O'])
    expect(black.positions.map((p) => p.rank)).toEqual([2, 1, 3])
    for (const p of black.positions) {
      expect(new Chess(p.fen).turn()).toBe('b')
      expect(p.notes.map((m) => m.san)).toEqual(['Nf6'])
    }
    const white = computeScope(SYNTH, { ...DEFAULT_SCOPE_RULE, noteSide: 'w' })
    expect(white.positions.map((p) => p.line.join(' '))).toEqual(['e4 e5', 'e4 e5 Nf3 Nc6', 'e4 e5 Nf3 Nc6 Bc4 Bc5'])
    for (const p of white.positions) expect(new Chess(p.fen).turn()).toBe('w')
    expect(black.positions.length + white.positions.length).toBe(s.positions.length)
    // The rendered rule names the note side only when one is set.
    expect(renderScopeMarkdown('synth', 'x.json', SYNTH, black, null, 'y.json')).toContain('- Note side: Black')
    expect(renderScopeMarkdown('synth', 'x.json', SYNTH, s, null, 'y.json')).not.toContain('Note side')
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
    // T-311: the generated part ends with the marker line; nothing follows it.
    expect(md.endsWith(`\n${SCOPE_GENERATED_END}\n`)).toBe(true)
    expect(scopeDocGeneratedPart(md)).toBe(md)
    expect(scopeDocTail(md)).toBe('')
  })

  // T-311: generated part + hand-written tail. The check compares exactly the generated part up to and including the
  // marker line; regeneration (mergeScopeDoc) keeps the tail.
  describe('scope doc: generated part and hand-written tail', () => {
    const generated = renderScopeMarkdown('synth', 'x.json', SYNTH, s, null, 'x.engine.json')
    const tail = '\n## Note drafting log (T-311)\n\nBatch 1: 10 drafts.\n'

    it('a doc with the current generated part and any tail is fresh; the tail is read back exactly', () => {
      const doc = generated + tail
      expect(scopeDocIsFresh(doc, generated)).toBe(true)
      expect(scopeDocIsFresh(generated, generated)).toBe(true)
      expect(scopeDocGeneratedPart(doc)).toBe(generated)
      expect(scopeDocTail(doc)).toBe(tail)
    })

    it('a stale generated part still fails, whatever the tail', () => {
      const stale = generated.replace('| Positions (distinct positionKey) | 6 |', '| Positions (distinct positionKey) | 7 |')
      expect(stale).not.toBe(generated)
      expect(scopeDocIsFresh(stale + tail, generated)).toBe(false)
      // One extra character before the marker is stale too.
      const extra = generated.replace(`\n${SCOPE_GENERATED_END}\n`, `\nx\n${SCOPE_GENERATED_END}\n`)
      expect(scopeDocIsFresh(extra + tail, generated)).toBe(false)
      // A doc without the marker line (for example the pre-T-311 layout) is stale.
      const noMarker = generated.replace(`${SCOPE_GENERATED_END}\n`, '')
      expect(scopeDocGeneratedPart(noMarker)).toBeNull()
      expect(scopeDocIsFresh(noMarker, generated)).toBe(false)
      // The marker must be a whole line: inline text does not count.
      expect(scopeDocGeneratedPart(`text ${SCOPE_GENERATED_END}\nrest`)).toBeNull()
    })

    it('regeneration keeps the tail after the marker and replaces only the generated part', () => {
      const old = generated.replace('| Positions (distinct positionKey) | 6 |', '| Positions (distinct positionKey) | 7 |') + tail
      const merged = mergeScopeDoc(generated, old)
      expect(merged).toBe(generated + tail)
      expect(scopeDocTail(merged)).toBe(tail)
      expect(mergeScopeDoc(generated, null)).toBe(generated)
      expect(mergeScopeDoc(generated, generated + tail)).toBe(generated + tail)
      // An existing doc without the marker has no tail to keep.
      expect(mergeScopeDoc(generated, 'old doc without a marker\n')).toBe(generated)
    })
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

  it('docs/COACH_SCOPE.md is up to date with the snapshot and the recorded engine output (generated part, byte-exact up to the marker)', () => {
    const md = readFileSync(join(ROOT, 'docs/COACH_SCOPE.md'), 'utf8')
    const generated = renderScopeMarkdown('vienna', SNAPSHOT_PATH, snapshot, s, record, ENGINE_PATH)
    expect(scopeDocGeneratedPart(md)).toBe(generated)
    expect(md.startsWith(generated)).toBe(true)
    // T-311: the hand-written tail after the marker holds the note drafting log.
    expect(scopeDocTail(md)).toContain('## Note drafting log (T-311)')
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

// ---- the real KID snapshot and the committed files (T-422) ----------------------------

describe('KID scope (data/raw/explorer/masters-kid.json, set kid: total >= 1000, Black note side)', () => {
  const cfg = setConfig('kid')
  const KID_ENGINE = setPaths('kid').engine
  const kidSnapshot = readJson<Snapshot>(cfg.snapshot)
  const kidRecord = existsSync(join(ROOT, KID_ENGINE)) ? readJson<ScopeEngineRecord>(KID_ENGINE) : null
  const s = computeScope(kidSnapshot, cfg.rule)

  it('counts: 63 Black-to-move nodes (108 node-notes) -> 50 positions, 90 notes, 20 commonMistakes positions', () => {
    expect(s.rule.minTotal).toBe(1000)
    expect(s.nodes).toBe(63)
    expect(s.nodeNotes).toBe(108)
    expect(s.positions).toHaveLength(50)
    expect(scopeInputs(s)).toHaveLength(90)
    expect(s.positions.filter((p) => p.commonMistakes)).toHaveLength(20)
  })

  it('side filter: no White note moves; every Black-to-move node with total >= 1000 is a position', () => {
    for (const p of s.positions) {
      expect(new Chess(p.fen).turn()).toBe('b')
      for (const m of p.notes) expect(new Chess(p.fen).move(m.san).color).toBe('b')
    }
    const keys = new Set(s.positions.map((p) => p.positionKey))
    for (const n of kidSnapshot.nodes.filter((x) => x.total >= 1000)) {
      const c = new Chess()
      for (const u of n.play) c.move({ from: u.slice(0, 2), to: ({ e1h1: 'g1', e8h8: 'g8', e1a1: 'c1', e8a8: 'c8' } as Record<string, string>)[u] ?? u.slice(2, 4) })
      expect(keys.has(positionKeyOf(c.fen()))).toBe(c.turn() === 'b')
    }
  })

  it('data/coach/packets/inputs.json (set kid) is the scope', () => {
    const inputs = readJson<PacketInputsFile>('data/coach/packets/inputs.json')
    expect(inputs.sets.kid).toEqual(scopeInputs(s))
  })

  it('docs/COACH_SCOPE_KID.md is up to date with the snapshot and the recorded engine output (generated part, byte-exact up to the marker)', () => {
    const md = readFileSync(join(ROOT, cfg.scopeDoc), 'utf8')
    const generated = renderScopeMarkdown('kid', cfg.snapshot, kidSnapshot, s, kidRecord, KID_ENGINE)
    expect(scopeDocGeneratedPart(md)).toBe(generated)
    expect(md).toContain('- Note side: Black')
  })

  it('the committed KID packets cover every scope position with Black to move, and their sub-entries match the bounded rule', () => {
    expect(kidRecord).not.toBeNull()
    const t = scopeTotals(s, kidRecord)
    expect(t).toMatchObject({ commonMistakesCandidates: 48, subEntries: 265, engineSearches: 216 })
    const stored = readJson<PacketsFile>(setPaths('kid').packets)
    expect(stored.set).toBe('kid')
    expect(stored.packets).toHaveLength(90)
    let sum = 0
    for (const p of s.positions) {
      const e = engineCandidates(p, kidRecord, s.rule)
      p.notes.forEach((n, i) => {
        const sp = stored.packets.find((x) => x.positionKey === p.positionKey && x.move === n.san)!
        expect(sp).toBeDefined()
        expect(new Chess(sp.packet.move.fenBefore).turn()).toBe('b')
        expect(sp.packet.alternatives.length, `${numbered(p.line)} ${n.san} (rank ${p.rank}, subEntries ${p.subEntries})`).toBe(e.alternativesPerNote![i])
        expect(sp.packet.alternatives.length).toBeLessThanOrEqual(s.rule.maxAlternatives)
        sum += sp.packet.alternatives.length
      })
    }
    expect(sum).toBe(t.subEntries)
  })
})

// ---- the real Caro-Kann snapshot and the committed files (T-424) ----------------------

describe('Caro-Kann scope (data/raw/explorer/masters-caro-kann.json, set caro-kann: total >= 2000, Black note side)', () => {
  const cfg = setConfig('caro-kann')
  const CK_ENGINE = setPaths('caro-kann').engine
  const ckSnapshot = readJson<Snapshot>(cfg.snapshot)
  const ckRecord = existsSync(join(ROOT, CK_ENGINE)) ? readJson<ScopeEngineRecord>(CK_ENGINE) : null
  const s = computeScope(ckSnapshot, cfg.rule)

  it('counts: 50 Black-to-move nodes (85 node-notes) -> 36 positions, 67 notes, 20 commonMistakes positions', () => {
    expect(s.rule.minTotal).toBe(2000)
    expect(s.nodes).toBe(50)
    expect(s.nodeNotes).toBe(85)
    expect(s.positions).toHaveLength(36)
    expect(scopeInputs(s)).toHaveLength(67)
    expect(s.positions.filter((p) => p.commonMistakes)).toHaveLength(20)
  })

  it('threshold rule: total >= 2000 gives at least 10 positions, so the 1000 fallback is not used (it would give 61)', () => {
    expect(s.positions.length).toBeGreaterThanOrEqual(10)
    expect(computeScope(ckSnapshot, { ...cfg.rule, minTotal: 1000 }).positions).toHaveLength(61)
  })

  it('side filter: no White note moves; every Black-to-move node with total >= 2000 is a position', () => {
    for (const p of s.positions) {
      expect(new Chess(p.fen).turn()).toBe('b')
      for (const m of p.notes) expect(new Chess(p.fen).move(m.san).color).toBe('b')
    }
    const keys = new Set(s.positions.map((p) => p.positionKey))
    for (const n of ckSnapshot.nodes.filter((x) => x.total >= 2000)) {
      const c = new Chess()
      for (const u of n.play) c.move({ from: u.slice(0, 2), to: ({ e1h1: 'g1', e8h8: 'g8', e1a1: 'c1', e8a8: 'c8' } as Record<string, string>)[u] ?? u.slice(2, 4) })
      expect(keys.has(positionKeyOf(c.fen()))).toBe(c.turn() === 'b')
    }
  })

  it('data/coach/packets/inputs.json (set caro-kann) is the scope', () => {
    const inputs = readJson<PacketInputsFile>('data/coach/packets/inputs.json')
    expect(inputs.sets['caro-kann']).toEqual(scopeInputs(s))
  })

  it('docs/COACH_SCOPE_CARO_KANN.md is up to date with the snapshot and the recorded engine output (generated part, byte-exact up to the marker)', () => {
    const md = readFileSync(join(ROOT, cfg.scopeDoc), 'utf8')
    const generated = renderScopeMarkdown('caro-kann', cfg.snapshot, ckSnapshot, s, ckRecord, CK_ENGINE)
    expect(scopeDocGeneratedPart(md)).toBe(generated)
    expect(md).toContain('- Note side: Black')
  })

  it('the committed Caro-Kann packets cover every scope position with Black to move, and their sub-entries match the bounded rule', () => {
    expect(ckRecord).not.toBeNull()
    const t = scopeTotals(s, ckRecord)
    expect(t).toMatchObject({ commonMistakesCandidates: 43, subEntries: 197, engineSearches: 159 })
    const stored = readJson<PacketsFile>(setPaths('caro-kann').packets)
    expect(stored.set).toBe('caro-kann')
    expect(stored.packets).toHaveLength(67)
    let sum = 0
    for (const p of s.positions) {
      const e = engineCandidates(p, ckRecord, s.rule)
      p.notes.forEach((n, i) => {
        const sp = stored.packets.find((x) => x.positionKey === p.positionKey && x.move === n.san)!
        expect(sp).toBeDefined()
        expect(new Chess(sp.packet.move.fenBefore).turn()).toBe('b')
        expect(sp.packet.alternatives.length, `${numbered(p.line)} ${n.san} (rank ${p.rank}, subEntries ${p.subEntries})`).toBe(e.alternativesPerNote![i])
        expect(sp.packet.alternatives.length).toBeLessThanOrEqual(s.rule.maxAlternatives)
        sum += sp.packet.alternatives.length
      })
    }
    expect(sum).toBe(t.subEntries)
  })
})
