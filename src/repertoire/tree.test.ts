import { describe, expect, it } from 'vitest'
import { Chess } from 'chess.js'
import { normaliseFen } from '../openings/book'
import type { ExplorerSnapshot } from '../openings/explorer'
import { PACKET_ENGINE_BUDGET } from '../coach/notes/packet'
import {
  acceptedScore,
  buildLineTree,
  engineFensNeeded,
  REPERTOIRE_ENGINE_BUDGET,
} from './tree'
import { configOf, engineOf, fenAfter, rootToLeafPaths, snapshotOf, type FixtureEngine } from './testFixtures'
import type { LineTree } from './types'

const key = (sans: string[]): string => normaliseFen(fenAfter(sans))

/** Legality replay and snapshot-total check shared by every fixture tree. */
function checkTree(tree: LineTree, snapshot: ExplorerSnapshot): void {
  for (const path of rootToLeafPaths(tree)) {
    const c = new Chess()
    for (const san of path) expect(() => c.move(san), `${path.join(' ')}`).not.toThrow()
  }
  for (const n of Object.values(tree.nodes)) {
    const sum = n.moves.reduce((s, m) => s + m.games, 0)
    expect(sum).toBeLessThanOrEqual(n.total)
    const snapNode = snapshot.nodes.find((x) => {
      const c = new Chess()
      for (const u of x.play) c.move({ from: u.slice(0, 2), to: u.slice(2, 4) })
      return normaliseFen(c.fen()) === n.key
    })
    expect(n.inSnapshot).toBe(snapNode !== undefined)
  }
}

// ---- your positions: candidates, accepted, main ---------------------------------------

// Root = initial position, you are White. Shares: e4 50 %, d4 30 %, Nf3 10.1 %,
// c4 exactly 5 % (candidate), b3 4.9 % (not a candidate).
const ROOT_SNAP = snapshotOf([], [[[], 1000, [['e4', 500], ['d4', 300], ['Nf3', 101], ['c4', 50], ['b3', 49]]]])
const rootWith = (lines: FixtureEngine[1]) =>
  buildLineTree(configOf('white', []), ROOT_SNAP, null, engineOf([[[], lines]]))

describe('your positions', () => {
  it('candidates are the explorer moves with share >= 5 % (exact boundary included)', () => {
    const t = rootWith([['e4', { cp: 30 }], ['d4', { cp: 20 }], ['Nf3', { cp: 10 }]])
    const root = t.nodes[t.rootKey]
    expect(root.candidates.map((c) => c.san)).toEqual(['e4', 'd4', 'Nf3', 'c4'])
    checkTree(t, ROOT_SNAP)
  })

  it('accepted = in the top 3 and within 50 cp of the best (50 accepted, 51 not); main = most played accepted', () => {
    const t = rootWith([['e4', { cp: 30 }], ['d4', { cp: -20 }], ['Nf3', { cp: -21 }]])
    const root = t.nodes[t.rootKey]
    expect(root.candidates.filter((c) => c.accepted).map((c) => c.san)).toEqual(['e4', 'd4'])
    expect(root.candidates.find((c) => c.san === 'Nf3')?.engineRank).toBe(3)
    expect(root.main).toBe('e4')
    expect(root.engineDisagrees).toBe(false)
    expect(root.moves.map((m) => [m.san, m.main, m.accepted])).toEqual([['e4', true, true], ['d4', false, true]])
  })

  it('a candidate outside the engine top 3 is not accepted; main is the most played ACCEPTED move', () => {
    const t = rootWith([['d4', { cp: 30 }], ['c4', { cp: 25 }], ['g3', { cp: 20 }]])
    const root = t.nodes[t.rootKey]
    const e4 = root.candidates.find((c) => c.san === 'e4')
    expect(e4?.engineRank).toBeNull()
    expect(e4?.accepted).toBe(false)
    expect(root.main).toBe('d4')
    expect(root.moves.map((m) => m.san)).toEqual(['d4', 'c4'])
    expect(t.items[0].accepted).toEqual(['d4', 'c4'])
  })

  it('engineDisagrees: no candidate accepted -> main is the most played candidate, flagged', () => {
    const t = rootWith([['g3', { cp: 40 }], ['b3', { cp: 35 }], ['a3', { cp: 30 }]])
    const root = t.nodes[t.rootKey]
    expect(root.main).toBe('e4')
    expect(root.engineDisagrees).toBe(true)
    expect(root.moves.map((m) => [m.san, m.accepted])).toEqual([['e4', false]])
    expect(t.items[0]).toMatchObject({ main: 'e4', accepted: [], engineDisagrees: true, w: 1 })
  })

  it('mate for the side to move beats any cp: only the mating candidate is accepted', () => {
    const t = rootWith([['Nf3', { mate: 3 }], ['e4', { cp: 900 }], ['d4', { cp: 880 }]])
    const root = t.nodes[t.rootKey]
    expect(root.candidates.filter((c) => c.accepted).map((c) => c.san)).toEqual(['Nf3'])
    expect(root.main).toBe('Nf3')
    expect(root.engineDisagrees).toBe(false)
  })

  it('several mates for the side to move are all accepted; main is the most played of them', () => {
    const t = rootWith([['Nf3', { mate: 2 }], ['e4', { mate: 5 }], ['d4', { cp: 800 }]])
    const root = t.nodes[t.rootKey]
    expect(root.candidates.filter((c) => c.accepted).map((c) => c.san)).toEqual(['e4', 'Nf3'])
    expect(root.main).toBe('e4')
  })

  it('a move that allows a mate is never accepted, even when it is the engine best', () => {
    const t = rootWith([['e4', { mate: -5 }], ['d4', { mate: -3 }], ['Nf3', { mate: -2 }]])
    const root = t.nodes[t.rootKey]
    expect(root.candidates.every((c) => !c.accepted)).toBe(true)
    expect(root.main).toBe('e4')
    expect(root.engineDisagrees).toBe(true)
  })

  it('acceptedScore covers each branch of the rule', () => {
    expect(acceptedScore({ cp: 0 }, { cp: 50 })).toBe(true)
    expect(acceptedScore({ cp: -1 }, { cp: 50 })).toBe(false)
    expect(acceptedScore({ mate: 4 }, { mate: 1 })).toBe(true)
    expect(acceptedScore({ cp: 2000 }, { mate: 7 })).toBe(false)
    expect(acceptedScore({ mate: -1 }, { cp: 0 })).toBe(false)
    expect(acceptedScore({ mate: -8 }, { mate: -8 })).toBe(false)
    expect(acceptedScore({ cp: 0 }, { mate: -2 })).toBe(false)
  })

  it('uses the side-to-move score (Black to move)', () => {
    // Black: Nf6 is -20 for Black, d5 -75 (55 cp worse). In White's view d5 would look "best".
    const snap = snapshotOf(['d4'], [[['d4'], 1000, [['Nf6', 600], ['d5', 400]]]])
    const rec = engineOf([[['d4'], [['Nf6', { cp: -20 }], ['e6', { cp: -30 }], ['d5', { cp: -75 }]]]])
    const t = buildLineTree(configOf('black', ['d4']), snap, null, rec)
    const root = t.nodes[t.rootKey]
    expect(rec.positions[t.rootKey].lines[2].score).toEqual({ cp: 75 })
    expect(root.candidates.map((c) => [c.san, c.accepted])).toEqual([['Nf6', true], ['d5', false]])
    expect(root.main).toBe('Nf6')
  })
})

// ---- opponent positions ---------------------------------------------------------------

describe('opponent positions', () => {
  it('replies = share >= 2 % and >= 20 games; weight proportional to games; needs no engine data', () => {
    // 2000 games: c4 2.25 % (in), Nf3 1.95 % with 39 games (out), g3 19 games (out).
    const snap = snapshotOf([], [[[], 2000, [['e4', 1200], ['d4', 600], ['c4', 45], ['Nf3', 39], ['g3', 19]]]])
    const t = buildLineTree(configOf('black', []), snap, null, engineOf([]))
    const root = t.nodes[t.rootKey]
    expect(root.moves.map((m) => m.san)).toEqual(['e4', 'd4', 'c4'])
    expect(root.moves.map((m) => m.weight)).toEqual([1200 / 1845, 600 / 1845, 45 / 1845])
    checkTree(t, snap)
  })

  it('a reply with share >= 2 % but under 20 games is not a reply', () => {
    const snap = snapshotOf([], [[[], 500, [['e4', 300], ['d4', 150], ['Nf3', 20], ['c4', 19]]]])
    const t = buildLineTree(configOf('black', []), snap, null, engineOf([]))
    expect(t.nodes[t.rootKey].moves.map((m) => m.san)).toEqual(['e4', 'd4', 'Nf3'])
  })

  it('a move to a position missing from the snapshot ends the line there', () => {
    const snap = snapshotOf([], [[[], 1000, [['e4', 600], ['d4', 400]]]])
    const t = buildLineTree(configOf('black', []), snap, null, engineOf([]))
    const e4 = t.nodes[key(['e4'])]
    expect(e4).toMatchObject({ inSnapshot: false, end: 'not-in-snapshot', moves: [], total: 0 })
    expect(t.items).toEqual([]) // your positions outside the snapshot are not line items
    expect(rootToLeafPaths(t)).toEqual([['e4'], ['d4']])
  })
})

// ---- transposition merge and reach weights (hand-computed) ---------------------------------

// You are White from the initial position.
//   R  (you)      d4 600, c4 400; engine d4 +30, c4 +25, e4 +20 -> both accepted, main d4
//   1.d4 (opp)    Nf6 420, e6 180                -> 0.7 / 0.3
//   A 1.d4 Nf6    c4 300, Nf3 120; main c4       w = 0.7
//   B 1.d4 e6     c4 150, e4 30;  main c4        w = 0.3
//   Q 1.d4 Nf6 2.c4 (opp) e6 120, g6 180         -> 0.4 / 0.6   (also 1.c4 Nf6 2.d4)
//   B2 1.d4 e6 2.c4 (opp) Nf6 125, f5 25         -> 5/6 / 1/6
//   P 1.d4 Nf6 2.c4 e6 = 1.d4 e6 2.c4 Nf6 (you)  w = 0.7*0.4 + 0.3*(5/6) = 0.28 + 0.25 = 0.53
//   1.c4 (opp)    Nf6 300, e5 100
//   C 1.c4 Nf6    d4 200, Nc3 100; main d4 -> transposes to Q; C is off the main line: w = 0
const T_SNAP = snapshotOf([], [
  [[], 1000, [['d4', 600], ['c4', 400]]],
  [['d4'], 600, [['Nf6', 420], ['e6', 180]]],
  [['d4', 'Nf6'], 420, [['c4', 300], ['Nf3', 120]]],
  [['d4', 'e6'], 180, [['c4', 150], ['e4', 30]]],
  [['d4', 'Nf6', 'c4'], 300, [['e6', 120], ['g6', 180]]],
  [['d4', 'e6', 'c4'], 150, [['Nf6', 125], ['f5', 25]]],
  [['d4', 'Nf6', 'c4', 'e6'], 245, [['Nc3', 145], ['Nf3', 100]]],
  [['d4', 'e6', 'c4', 'Nf6'], 245, [['Nc3', 145], ['Nf3', 100]]],
  [['c4'], 400, [['Nf6', 300], ['e5', 100]]],
  [['c4', 'Nf6'], 300, [['d4', 200], ['Nc3', 100]]],
  [['c4', 'Nf6', 'd4'], 300, [['e6', 120], ['g6', 180]]],
])
const T_ENGINE: FixtureEngine[] = [
  [[], [['d4', { cp: 30 }], ['c4', { cp: 25 }], ['e4', { cp: 20 }]]],
  [['d4', 'Nf6'], [['c4', { cp: 30 }], ['Nf3', { cp: 25 }], ['g3', { cp: 10 }]]],
  [['d4', 'e6'], [['c4', { cp: 30 }], ['e4', { cp: 10 }], ['Nf3', { cp: 5 }]]],
  [['d4', 'Nf6', 'c4', 'e6'], [['Nc3', { cp: 35 }], ['Nf3', { cp: 30 }], ['g3', { cp: 20 }]]],
  [['c4', 'Nf6'], [['d4', { cp: 25 }], ['Nc3', { cp: 20 }], ['g3', { cp: 15 }]]],
]
const T_CONFIG = configOf('white', [])

describe('transpositions and reach weights', () => {
  const t = buildLineTree(T_CONFIG, T_SNAP, null, engineOf(T_ENGINE))

  it('merges positions reached by different move orders into one node', () => {
    const q = key(['d4', 'Nf6', 'c4'])
    expect(key(['c4', 'Nf6', 'd4'])).toBe(q)
    const into = Object.values(t.nodes).flatMap((n) => n.moves.filter((m) => m.to === q).map((m) => `${n.line.join(' ')} ${m.san}`))
    expect(into.sort()).toEqual(['c4 Nf6 d4', 'd4 Nf6 c4'])
    const p = key(['d4', 'Nf6', 'c4', 'e6'])
    const intoP = Object.values(t.nodes).flatMap((n) => n.moves.filter((m) => m.to === p).map((m) => m.san))
    expect(intoP.sort()).toEqual(['Nf6', 'e6'])
    expect(t.items.filter((i) => i.key === p)).toHaveLength(1)
    expect(new Set(Object.keys(t.nodes)).size).toBe(Object.keys(t.nodes).length)
    checkTree(t, T_SNAP)
  })

  it('reach weights match the hand computation; the root item has w = 1', () => {
    const w = Object.fromEntries(t.items.map((i) => [i.line.join(' '), i.w]))
    expect(Object.keys(w).sort()).toEqual(['', 'c4 Nf6', 'd4 Nf6', 'd4 Nf6 c4 e6', 'd4 e6'].sort())
    expect(t.items[0].key).toBe(t.rootKey)
    expect(w['']).toBe(1)
    expect(w['d4 Nf6']).toBeCloseTo(0.7, 12)
    expect(w['d4 e6']).toBeCloseTo(0.3, 12)
    expect(w['d4 Nf6 c4 e6']).toBeCloseTo(0.53, 12)
    expect(w['c4 Nf6']).toBe(0)
    expect(t.nodes[key(['d4', 'Nf6', 'c4'])].w).toBeCloseTo(0.7, 12)
  })

  it('line items carry the move number, main and accepted moves', () => {
    const b = t.items.find((i) => i.line.join(' ') === 'd4 e6')
    expect(b).toMatchObject({ moveNumber: 2, main: 'c4', accepted: ['c4', 'e4'], engineDisagrees: false })
  })
})

// ---- missing engine data, budget, start, cycles --------------------------------------------

describe('input checks', () => {
  it('throws with the FEN when a needed position has no recorded engine data', () => {
    const partial = engineOf(T_ENGINE.filter(([play]) => play.join(' ') !== 'c4 Nf6'))
    const fen = fenAfter(['c4', 'Nf6'])
    expect(() => buildLineTree(T_CONFIG, T_SNAP, null, partial)).toThrow(fen)
  })

  it('engineFensNeeded lists the positions still to record until the tree is complete', () => {
    expect(engineFensNeeded(T_CONFIG, T_SNAP, engineOf([]))).toEqual([fenAfter([])])
    const afterRoot = engineFensNeeded(T_CONFIG, T_SNAP, engineOf(T_ENGINE.slice(0, 1)))
    expect(afterRoot).toEqual([fenAfter(['c4', 'Nf6']), fenAfter(['d4', 'Nf6']), fenAfter(['d4', 'e6'])].sort())
    expect(engineFensNeeded(T_CONFIG, T_SNAP, engineOf(T_ENGINE))).toEqual([])
  })

  it('rejects a record made with another budget than D44 (and the budget equals the M3 packet budget)', () => {
    expect(REPERTOIRE_ENGINE_BUDGET).toEqual(PACKET_ENGINE_BUDGET)
    const rec = engineOf(T_ENGINE)
    rec.budget = { ...rec.budget, depth: 18 }
    expect(() => buildLineTree(T_CONFIG, T_SNAP, null, rec)).toThrow(/budget/)
  })

  it('rejects recorded lines that are not min(3, legal moves) long', () => {
    const rec = engineOf(T_ENGINE)
    rec.positions[key([])].lines.pop()
    expect(() => buildLineTree(T_CONFIG, T_SNAP, null, rec)).toThrow(/expected 3 engine lines/)
  })

  it('rejects a config start that is not the snapshot start, or a root missing from the snapshot', () => {
    expect(() => buildLineTree(configOf('white', ['e4']), T_SNAP, null, engineOf([]))).toThrow(/does not match snapshot start/)
    const noRoot = snapshotOf(['e4'], [[['e4', 'e5'], 100, []]])
    expect(() => buildLineTree(configOf('white', ['e4']), noRoot, null, engineOf([]))).toThrow(/root position is not in the snapshot/)
  })

  it('takes the name from the book, else the snapshot node', () => {
    const named = { lookup: (fen: string) => (normaliseFen(fen) === key([]) ? { name: 'Start', eco: 'A00' } : { name: null, eco: null }) }
    const t = buildLineTree(T_CONFIG, T_SNAP, named, engineOf(T_ENGINE))
    expect(t.nodes[t.rootKey]).toMatchObject({ name: 'Start', eco: 'A00' })
    expect(t.nodes[key(['d4'])]).toMatchObject({ name: null, eco: null })
  })

  it('a cycle (repeated position) is kept as a repeat edge, never followed, and counted once in w', () => {
    const snap = snapshotOf([], [
      [[], 100, [['Nf3', 100]]],
      [['Nf3'], 100, [['Nf6', 100]]],
      [['Nf3', 'Nf6'], 100, [['Ng1', 100]]],
      [['Nf3', 'Nf6', 'Ng1'], 100, [['Ng8', 100]]],
    ])
    const rec = engineOf([
      [[], [['Nf3', { cp: 20 }], ['e4', { cp: 20 }], ['d4', { cp: 20 }]]],
      [['Nf3', 'Nf6'], [['Ng1', { cp: 0 }], ['d4', { cp: 0 }], ['g3', { cp: 0 }]]],
    ])
    const t = buildLineTree(configOf('white', []), snap, null, rec)
    expect(Object.keys(t.nodes)).toHaveLength(4)
    const last = t.nodes[key(['Nf3', 'Nf6', 'Ng1'])]
    expect(last.moves).toMatchObject([{ san: 'Ng8', to: t.rootKey, repeats: true }])
    expect(t.items.map((i) => i.w)).toEqual([1, 1])
    expect(rootToLeafPaths(t)).toEqual([['Nf3', 'Nf6', 'Ng1', 'Ng8']])
    checkTree(t, snap)
  })
})
