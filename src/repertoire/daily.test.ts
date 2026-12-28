import { readFileSync } from 'node:fs'
import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { normaliseFen } from '../openings/book'
import type { DailySession, ItemState } from '../progress/types'
import {
  branchWeight,
  createDrillWalker,
  cyclicNodes,
  daysSinceLastSeen,
  DrillWalker,
  drawReply,
  firstItems,
  drillLength,
  fnv1a32,
  itemDueness,
  MAX_TARGET_LENGTH,
  maxYourMoves,
  MIN_PATH_YOUR_MOVES,
  mulberry32,
  NEVER_SEEN_DAYS,
  openingSeed,
  openingWeight,
  planPath,
  planSession,
  replyRng,
  replySeed,
  SESSION_SIZE,
  targetLength,
  weightedShuffle,
} from './daily'
import { addDays, localDateString } from './strength'
import type { LineItem, LineTree, TreeMove, TreeNode } from './types'

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** The committed real trees (T-402). */
const loadTree = (id: string): LineTree =>
  JSON.parse(readFileSync(new URL(`../../data/repertoire/${id}.tree.json`, import.meta.url), 'utf8')) as LineTree
const VIENNA = loadTree('vienna')
const KID = loadTree('kings-indian')
const CARO = loadTree('caro-kann')

/** A copy of a tree under another opening id (to have a 3rd and 4th opening for selection tests). */
function renamed(tree: LineTree, id: string): LineTree {
  return { ...tree, opening: { ...tree.opening, id } }
}

/**
 * SYNTHETIC trees for the statistical tests: node keys and move labels are
 * made up (not chess positions or moves); only the tree shape and the game
 * counts matter to the walk. Edge = [label, target key, games].
 */
type Edge = [label: string, to: string, games?: number]
type Spec = Record<string, { yours: boolean; moves: Edge[] }>

function blankNode(key: string, yours: boolean): TreeNode {
  return {
    key,
    fen: 'synthetic',
    line: [],
    sideToMove: yours ? 'white' : 'black',
    yours,
    inSnapshot: true,
    total: 0,
    name: null,
    eco: null,
    end: 'no-moves',
    moves: [],
    candidates: [],
    main: null,
    engineDisagrees: false,
    w: 1,
  }
}

function mkTree(spec: Spec, rootKey = 'root'): LineTree {
  const nodes: Record<string, TreeNode> = {}
  for (const [key, s] of Object.entries(spec)) nodes[key] = blankNode(key, s.yours)
  for (const [key, s] of Object.entries(spec)) {
    const n = nodes[key]
    const sum = s.moves.reduce((a, e) => a + (e[2] ?? 1), 0)
    n.moves = s.moves.map(([san, to, games = 1], i): TreeMove => ({
      san,
      uci: `u-${san}`,
      games,
      share: 0,
      weight: s.yours ? null : games / sum,
      accepted: s.yours ? true : null,
      main: s.yours && i === 0,
      to,
      repeats: false,
    }))
    if (n.moves.length > 0) {
      n.end = null
      if (s.yours) n.main = s.moves[0][0]
    }
    for (const m of n.moves) nodes[m.to] ??= blankNode(m.to, !s.yours)
  }
  const items: LineItem[] = Object.values(nodes)
    .filter((n) => n.yours && n.main !== null)
    .map((n) => ({ key: n.key, fen: 'synthetic', line: [], moveNumber: 1, main: n.main as string, accepted: [n.main as string], engineDisagrees: false, w: 1, name: null, eco: null }))
  return { opening: { id: 'synthetic', name: 'Synthetic', colour: 'white', start: [], snapshot: 'synthetic' }, rootKey, nodes, items }
}

/** Adds a chain of `n` of your decision positions starting at `${p}y1` (main move, one reply, ...). */
function chain(spec: Spec, p: string, n: number): string {
  for (let i = 1; i <= n; i++) {
    spec[`${p}y${i}`] = { yours: true, moves: [[`${p}m${i}`, `${p}o${i}`]] }
    if (i < n) spec[`${p}o${i}`] = { yours: false, moves: [[`${p}r${i}`, `${p}y${i + 1}`]] }
  }
  return `${p}y1`
}

const TODAY = '2026-12-25'

/** Replays plies on the real board: legal, and (when given) every item key is the position before your move. */
function checkPlanLegal(tree: LineTree, moves: string[], itemKeys: string[] | null = null): void {
  const c = new Chess()
  for (const s of tree.nodes[tree.rootKey].line) c.move(s)
  const colour = tree.opening.colour === 'white' ? 'w' : 'b'
  let k = 0
  for (const san of moves) {
    if (c.turn() === colour) {
      if (itemKeys) expect(normaliseFen(c.fen())).toBe(itemKeys[k])
      k++
    }
    expect(() => c.move(san)).not.toThrow()
  }
  if (itemKeys) expect(k).toBe(itemKeys.length)
}

// ---------------------------------------------------------------------------
// Hash and PRNG
// ---------------------------------------------------------------------------

/**
 * The published mulberry32 reference (Tommy Ettinger's algorithm in bryc's
 * JavaScript form), kept verbatim apart from `let` and types, to cross-check
 * the implementation over many outputs.
 */
function mulberry32Reference(a: number): () => number {
  return function () {
    let t = (a += 0x6d2b79f5)
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('FNV-1a 32 and mulberry32', () => {
  it('FNV-1a 32 matches the published test vectors', () => {
    expect(fnv1a32('')).toBe(0x811c9dc5)
    expect(fnv1a32('a')).toBe(0xe40c292c)
    expect(fnv1a32('foobar')).toBe(0xbf9cf968)
  })

  it('mulberry32 equals the reference algorithm for 1000 outputs of several seeds', () => {
    for (const seed of [0, 1, 42, 0x7fffffff, 0xdeadbeef, 0xffffffff, fnv1a32('2026-12-25|vienna')]) {
      const a = mulberry32(seed)
      const b = mulberry32Reference(seed)
      for (let i = 0; i < 1000; i++) expect(a()).toBe(b())
    }
  })

  it('mulberry32 known answers (first outputs times 2^32)', () => {
    const first = (seed: number) => {
      const r = mulberry32(seed)
      return [r(), r(), r()].map((x) => x * 4294967296)
    }
    expect(first(0)).toEqual(KNOWN_MULBERRY_0)
    expect(first(42)).toEqual(KNOWN_MULBERRY_42)
    for (const x of first(1)) expect(Number.isInteger(x) && x >= 0 && x < 4294967296).toBe(true)
  })

  it('seeds come from the local date string plus the opening id (and the attempt)', () => {
    expect(localDateString(new Date(2026, 11, 25, 23, 59, 59))).toBe('2026-12-25')
    expect(localDateString(new Date(2026, 11, 26, 0, 0, 1))).toBe('2026-12-26')
    expect(openingSeed('2026-12-25', 'vienna')).toBe(fnv1a32('2026-12-25|vienna'))
    expect(replySeed('2026-12-25', 'vienna', 2)).toBe(fnv1a32('2026-12-25|vienna|2'))
    expect(replyRng('2026-12-25', 'vienna', 0)()).toBe(mulberry32(fnv1a32('2026-12-25|vienna|0'))())
    expect(() => openingSeed('2026-13-01', 'vienna')).toThrow()
    expect(() => replySeed('2026-12-25', 'vienna', -1)).toThrow()
  })
})

// Obtained by running mulberry32 once and checked against mulberry32Reference
// (the cross-check test above compares the two for 1000 outputs per seed).
// mulberry32(0) first output 1144304738 / 2^32 = 0.26642920868471265.
const KNOWN_MULBERRY_0 = [1144304738, 1416247, 958946056]
// mulberry32(42) first output 2581720956 / 2^32 = 0.6011037519201636.
const KNOWN_MULBERRY_42 = [2581720956, 1925393290, 3661312704]

// ---------------------------------------------------------------------------
// Opening selection
// ---------------------------------------------------------------------------

describe('daily session selection', () => {
  it('opening weight formula and days since last seen (never seen = 14)', () => {
    expect(openingWeight(100, 0)).toBe(1)
    expect(openingWeight(0, 14)).toBe(5)
    expect(openingWeight(50, 30)).toBe(1 + 1 + 2)
    expect(openingWeight(75, 7)).toBe(1 + 0.5 + 1)
    expect(daysSinceLastSeen({}, TODAY)).toBe(NEVER_SEEN_DAYS)
    const s = (lastSeen: string): ItemState => ({ box: 1, lastSeen, nextDue: addDays(lastSeen, 1) })
    expect(daysSinceLastSeen({ a: s('2026-12-20'), b: s('2026-12-23') }, TODAY)).toBe(2)
    expect(daysSinceLastSeen({ a: s('2026-12-27') }, TODAY)).toBe(0)
  })

  it('target length is a seeded integer 5..10 and takes every value', () => {
    const seen = new Set<number>()
    for (let i = 0; i < 200; i++) {
      const n = targetLength(addDays(TODAY, i), 'vienna')
      expect(Number.isInteger(n) && n >= 5 && n <= 10).toBe(true)
      seen.add(n)
    }
    expect([...seen].sort((a, b) => a - b)).toEqual([5, 6, 7, 8, 9, 10])
  })

  it('weighted shuffle puts the heavier opening first in proportion to its weight', () => {
    // weights 3 and 1: P(heavy first) = 3/4 for a weighted draw without replacement
    let heavyFirst = 0
    const n = 2000
    for (let i = 0; i < n; i++) {
      const order = weightedShuffle([{ id: 'light', weight: 1 }, { id: 'heavy', weight: 3 }], addDays('2020-01-01', i))
      if (order[0] === 'heavy') heavyFirst++
    }
    expect(Math.abs(heavyFirst / n - 0.75)).toBeLessThan(0.04)
  })

  it('same date and same progress give the same session (real Vienna and KID trees)', () => {
    const progress = { vienna: { [VIENNA.items[0].key]: { box: 2, lastSeen: '2026-12-20', nextDue: '2026-12-23' } } }
    const a = planSession([VIENNA, KID], progress, TODAY)
    const b = planSession([VIENNA, KID], structuredClone(progress), TODAY)
    expect(b).toEqual(a)
    expect([...a.openings].sort()).toEqual(['kings-indian', 'vienna'])
  })

  it('a different date gives a different session for at least 9 of 10 date pairs', () => {
    // With only 2 openings and 2 slots the SET of openings is always the same
    // (both are chosen), so "different session" is measured on the full
    // session content: the opening order, each target length N and each
    // planned path (moves and item keys). The date field itself is excluded.
    let differing = 0
    for (let i = 0; i < 10; i++) {
      const d1 = addDays(TODAY, 37 * i)
      const d2 = addDays(d1, 1)
      const s1 = planSession([VIENNA, KID], {}, d1)
      const s2 = planSession([VIENNA, KID], {}, d2)
      expect(new Set(s1.openings)).toEqual(new Set(s2.openings))
      const content = (s: DailySession) => JSON.stringify({ openings: s.openings, plans: s.plans })
      if (content(s1) !== content(s2)) differing++
    }
    expect(differing).toBeGreaterThanOrEqual(9)
  })

  it('uses min(3, number of openings): 1, 2, 3 and 4 openings', () => {
    expect(planSession([VIENNA], {}, TODAY).openings).toEqual(['vienna'])
    expect(planSession([VIENNA, KID], {}, TODAY).openings).toHaveLength(2)
    const three = planSession([VIENNA, KID, renamed(KID, 'third')], {}, TODAY)
    expect(new Set(three.openings)).toEqual(new Set(['vienna', 'kings-indian', 'third']))
    const four = planSession([VIENNA, KID, renamed(KID, 'third'), renamed(VIENNA, 'fourth')], {}, TODAY)
    expect(four.openings).toHaveLength(3)
    expect(new Set(four.openings).size).toBe(3)
    expect(Object.keys(four.plans).sort()).toEqual([...four.openings].sort())
    expect(() => planSession([], {}, TODAY)).toThrow()
    expect(() => planSession([VIENNA, VIENNA], {}, TODAY)).toThrow()
  })

  it('with the three real trees (Vienna, KID, Caro-Kann; T-410) every session picks all 3 openings, each with a planned path', () => {
    for (let i = 0; i < 20; i++) {
      const date = addDays(TODAY, 11 * i)
      const s = planSession([VIENNA, KID, CARO], {}, date)
      expect(s.openings).toHaveLength(3)
      expect(new Set(s.openings)).toEqual(new Set(['vienna', 'kings-indian', 'caro-kann']))
      expect(Object.keys(s.plans).sort()).toEqual(['caro-kann', 'kings-indian', 'vienna'])
      const plan = s.plans[CARO.opening.id]
      // T-707: the plan length is max(N, 8) (drillLength), N = targetLength stays 5..10
      expect(plan.targetLength).toBe(drillLength(targetLength(date, CARO.opening.id)))
      expect(plan.itemKeys.length).toBeLessThanOrEqual(plan.targetLength)
      expect(plan.itemKeys.length).toBeGreaterThanOrEqual(Math.min(3, maxYourMoves(CARO, CARO.rootKey)))
      checkPlanLegal(CARO, plan.moves, plan.itemKeys)
    }
  })

  it('engineDisagrees items that are all due and weak (box 1) never exceed the cap: N (5..10) items per opening, 3 openings per session (T-419)', () => {
    // Every item and node of copies of the real trees is flagged
    // engineDisagrees (test data, not a claim about any move), and every item
    // is a due box-1 item (the state such items stay in, D47 addendum T-404).
    const flagged = (t: LineTree): LineTree => ({
      ...t,
      opening: { ...t.opening, id: `${t.opening.id}-flagged` },
      nodes: Object.fromEntries(Object.entries(t.nodes).map(([k, n]) => [k, { ...n, engineDisagrees: n.main !== null }])),
      items: t.items.map((x) => ({ ...x, accepted: [], engineDisagrees: true })),
    })
    const base = [VIENNA, KID, CARO]
    const trees = [...base, ...base.map(flagged)]
    for (const t of trees.slice(3)) expect(t.items.every((x) => x.engineDisagrees)).toBe(true)
    let flaggedPlanned = 0
    for (let i = 0; i < 20; i++) {
      const date = addDays(TODAY, 5 * i)
      const due: ItemState = { box: 1, lastSeen: addDays(date, -3), nextDue: addDays(date, -2) }
      const progress: Record<string, Record<string, ItemState>> = {}
      for (const t of trees) progress[t.opening.id] = Object.fromEntries(t.items.map((x) => [x.key, due]))
      const s = planSession(trees, progress, date)
      // the session size is unchanged: 3 openings of 6
      expect(s.openings).toHaveLength(SESSION_SIZE)
      let flaggedInSession = 0
      for (const id of s.openings) {
        const plan = s.plans[id]
        expect(plan.targetLength).toBe(drillLength(targetLength(date, id)))
        expect(plan.targetLength).toBeLessThanOrEqual(MAX_TARGET_LENGTH)
        expect(plan.itemKeys.length).toBeLessThanOrEqual(plan.targetLength)
        const tree = trees.find((t) => t.opening.id === id) as LineTree
        const items = new Map(tree.items.map((x) => [x.key, x]))
        const flaggedHere = plan.itemKeys.filter((k) => items.get(k)?.engineDisagrees).length
        expect(flaggedHere).toBeLessThanOrEqual(plan.targetLength)
        flaggedInSession += flaggedHere
        // the flag does not change planning: the flagged copy plans exactly as its unflagged tree would under that id
        const unflagged = base.find((t) => id === t.opening.id || id === `${t.opening.id}-flagged`) as LineTree
        expect(planPath(unflagged, progress[id], date, plan.targetLength, replyRng(date, id, 0))).toEqual(plan)
        // practise again cannot go past N either
        const w = createDrillWalker(tree, s, id, 1)
        while (!w.done) {
          if (w.opponentToMove) w.opponentReply()
          else w.playYourMove(w.expected()[0].san)
        }
        expect(w.yourMoves).toBeLessThanOrEqual(plan.targetLength)
      }
      expect(flaggedInSession).toBeLessThanOrEqual(SESSION_SIZE * MAX_TARGET_LENGTH)
      flaggedPlanned += flaggedInSession
    }
    // not vacuous: flagged openings were chosen and their items planned
    expect(flaggedPlanned).toBeGreaterThan(0)
  })

  it('a new session is not started and its plans replay legally on the real trees', () => {
    for (let i = 0; i < 20; i++) {
      const date = addDays(TODAY, i)
      const s = planSession([VIENNA, KID], {}, date)
      expect(s).toMatchObject({ date, attemptCounters: {}, completedOpenings: [], completed: false })
      for (const tree of [VIENNA, KID]) {
        const plan = s.plans[tree.opening.id]
        expect(plan.targetLength).toBe(drillLength(targetLength(date, tree.opening.id)))
        expect(plan.itemKeys.length).toBeLessThanOrEqual(plan.targetLength)
        expect(plan.itemKeys.length).toBeGreaterThanOrEqual(Math.min(3, maxYourMoves(tree, tree.rootKey)))
        checkPlanLegal(tree, plan.moves, plan.itemKeys)
      }
    }
  })
})

// ---------------------------------------------------------------------------
// Path choice
// ---------------------------------------------------------------------------

describe('path choice', () => {
  it('due-ness: new 2, due and weak high, not due and strong 0', () => {
    expect(itemDueness(undefined, TODAY)).toBe(2)
    // box 1 seen 5 days ago, due 4 days ago: strength max(10, 20 - 20) = 10
    expect(itemDueness({ box: 1, lastSeen: '2026-12-20', nextDue: '2026-12-21' }, TODAY)).toBeCloseTo(1.9)
    // due today, box 3: strength 60
    expect(itemDueness({ box: 3, lastSeen: '2026-12-18', nextDue: TODAY }, TODAY)).toBeCloseTo(1.4)
    // box 5, not due: strength 100
    expect(itemDueness({ box: 5, lastSeen: '2026-12-24', nextDue: '2027-01-23' }, TODAY)).toBe(0)
  })

  it('first items = the items at the first two decision positions of a branch', () => {
    const spec: Spec = {
      root: { yours: false, moves: [['a', 'Ay1'], ['b', 'By1']] },
      Ay1: { yours: true, moves: [['am1', 'Ao1']] },
      Ao1: { yours: false, moves: [['ar1', 'Ay2'], ['ar2', 'Ay3']] },
      Ay2: { yours: true, moves: [['am2', 'Ao2']] },
      Ay3: { yours: true, moves: [['am3', 'Ao3']] },
      Ao2: { yours: false, moves: [['ar3', 'Ay4']] },
      Ay4: { yours: true, moves: [['am4', 'Aend']] },
    }
    const tree = mkTree(spec)
    const [a, b] = tree.nodes.root.moves
    expect(firstItems(tree, a)).toEqual(['Ay1', 'Ay2', 'Ay3'])
    expect(firstItems(tree, b)).toEqual([]) // By1 is a leaf, not an item
    expect(branchWeight(tree, a, {}, TODAY)).toBe(1 + 3 * 2)
    expect(branchWeight(tree, b, {}, TODAY)).toBe(1)
  })

  it('maxYourMoves with a transposition cycle WITHOUT repeats marks does not depend on which node was asked first (T-419)', () => {
    // SYNTHETIC tree shape only (made-up keys and labels, no chess claim):
    // A -> oA -> B -> oB -> A is a cycle of NON-repeat edges (a transposition
    // the cycle guard did not mark); oA can also go to a tail X of 2 of your
    // moves. From B the longest path goes THROUGH A: B, A, X1, X2.
    const spec: Spec = {
      A: { yours: true, moves: [['a', 'oA']] },
      oA: { yours: false, moves: [['toB', 'B'], ['toX', 'Xy1']] },
      B: { yours: true, moves: [['b', 'oB']] },
      oB: { yours: false, moves: [['toA', 'A']] },
    }
    chain(spec, 'X', 2)
    const fresh = () => mkTree(spec, 'A')
    // Hand values: from A: A, X1, X2 = 3 (or A, B = 2); from B: B, A, X1, X2 = 4; from oB: A, X1, X2 = 3.
    expect(maxYourMoves(fresh(), 'A')).toBe(3)
    expect(maxYourMoves(fresh(), 'B')).toBe(4)
    expect(maxYourMoves(fresh(), 'oB')).toBe(3)
    // Shared cache: asking from A first must not change the later answers from B and oB.
    const shared = fresh()
    expect(maxYourMoves(shared, 'A')).toBe(3)
    expect(maxYourMoves(shared, 'B')).toBe(maxYourMoves(fresh(), 'B'))
    expect(maxYourMoves(shared, 'oB')).toBe(maxYourMoves(fresh(), 'oB'))
    expect(maxYourMoves(shared, 'A')).toBe(3)
    // And the other order.
    const shared2 = fresh()
    expect(maxYourMoves(shared2, 'B')).toBe(4)
    expect(maxYourMoves(shared2, 'A')).toBe(3)
    expect(maxYourMoves(shared2, 'oA')).toBe(maxYourMoves(fresh(), 'oA'))
    // the cycle is found; the tail is not on it (so it stays memoised)
    expect(cyclicNodes(fresh())).toEqual(new Set(['A', 'oA', 'B', 'oB']))
  })

  it('the real trees have no cycle of non-repeat edges (every maxYourMoves value is memoised)', () => {
    for (const tree of [VIENNA, KID, CARO]) expect(cyclicNodes(tree).size).toBe(0)
  })

  it('T-707 (D57, was D54 with 5): paths of 7 of your moves are not chosen while one of 8 exists; otherwise the longest available', () => {
    expect(MIN_PATH_YOUR_MOVES).toBe(8)
    const spec: Spec = { root: { yours: false, moves: [['seven', 'Fy1', 95], ['eight', 'Vy1', 5]] } }
    chain(spec, 'F', 7)
    chain(spec, 'V', 8)
    const tree = mkTree(spec)
    for (let seed = 0; seed < 300; seed++) {
      const plan = planPath(tree, {}, TODAY, 10, mulberry32(seed))
      expect(plan.moves[0]).toBe('eight')
      expect(plan.itemKeys).toHaveLength(8)
      expect(drawReply(tree, 'root', 0, mulberry32(seed))?.san).toBe('eight')
    }
    // no branch reaches 8: the longest (7) is kept, the 6 is not drawn
    const spec2: Spec = { root: { yours: false, moves: [['six', 'Ty1', 95], ['seven', 'Fy1', 5]] } }
    chain(spec2, 'T', 6)
    chain(spec2, 'F', 7)
    const tree2 = mkTree(spec2)
    for (let seed = 0; seed < 100; seed++) expect(planPath(tree2, {}, TODAY, 5, mulberry32(seed)).moves[0]).toBe('seven')
  })

  it('paths shorter than 3 of your moves are not chosen while a longer one exists', () => {
    const spec: Spec = { root: { yours: false, moves: [['short', 'Sy1', 90], ['long', 'Ly1', 10]] } }
    chain(spec, 'S', 2)
    chain(spec, 'L', 9)
    const tree = mkTree(spec)
    for (let seed = 0; seed < 300; seed++) {
      const plan = planPath(tree, {}, TODAY, 5, mulberry32(seed))
      expect(plan.moves[0]).toBe('long')
      // T-707: N = 5 plans max(5, 8) = 8 of your moves where the tree allows
      expect(plan.itemKeys).toHaveLength(8)
    }
    // when no branch reaches 3, the short ones are used
    const spec2: Spec = { root: { yours: false, moves: [['x', 'Xy1'], ['y', 'Yy1']] } }
    chain(spec2, 'X', 2)
    chain(spec2, 'Y', 1)
    const tree2 = mkTree(spec2)
    const firsts = new Set<string>()
    for (let seed = 0; seed < 50; seed++) firsts.add(planPath(tree2, {}, TODAY, 5, mulberry32(seed)).moves[0])
    expect(firsts).toEqual(new Set(['x']))
  })

  it('ends at max(N, 8) of your moves (T-707) or where the tree ends', () => {
    const spec: Spec = { root: { yours: false, moves: [['a', 'Ay1']] } }
    chain(spec, 'A', 9)
    const tree = mkTree(spec)
    const p5 = planPath(tree, {}, TODAY, 5, mulberry32(1))
    expect(p5.itemKeys).toEqual(['Ay1', 'Ay2', 'Ay3', 'Ay4', 'Ay5', 'Ay6', 'Ay7', 'Ay8'])
    expect(p5.targetLength).toBe(8)
    expect(p5.moves).toEqual(['a', 'Am1', 'Ar1', 'Am2', 'Ar2', 'Am3', 'Ar3', 'Am4', 'Ar4', 'Am5', 'Ar5', 'Am6', 'Ar6', 'Am7', 'Ar7', 'Am8'])
    expect(planPath(tree, {}, TODAY, 9, mulberry32(1)).itemKeys).toHaveLength(9)
    expect(planPath(tree, {}, TODAY, 10, mulberry32(1)).itemKeys).toHaveLength(9)
    // a tree shorter than 8: the plan ends where the tree ends
    const short: Spec = { root: { yours: false, moves: [['a', 'Ay1']] } }
    chain(short, 'A', 6)
    expect(planPath(mkTree(short), {}, TODAY, 5, mulberry32(1)).itemKeys).toHaveLength(6)
    expect(() => planPath(tree, {}, TODAY, 4, mulberry32(1))).toThrow()
    expect(() => planPath(tree, {}, TODAY, 11, mulberry32(1))).toThrow()
  })

  it("a due item's branch is picked more often over 1000 seeded draws", () => {
    const spec: Spec = { root: { yours: false, moves: [['due', 'Dy1', 50], ['fresh', 'Fy1', 50]] } }
    chain(spec, 'D', 4)
    chain(spec, 'F', 4)
    const tree = mkTree(spec)
    const dueState: ItemState = { box: 1, lastSeen: '2026-12-20', nextDue: '2026-12-21' }
    const strongState: ItemState = { box: 5, lastSeen: '2026-12-24', nextDue: '2027-01-23' }
    const states: Record<string, ItemState> = {}
    for (let i = 1; i <= 4; i++) {
      states[`Dy${i}`] = dueState
      states[`Fy${i}`] = strongState
    }
    const count = (st: Record<string, ItemState>) => {
      let due = 0
      for (let seed = 0; seed < 1000; seed++) if (planPath(tree, st, TODAY, 5, mulberry32(seed)).moves[0] === 'due') due++
      return due
    }
    // branch weights: due 1 + 2 * 1.9 = 4.8, fresh 1 + 0 = 1, equal game counts: P(due) = 4.8 / 5.8, about 0.83
    const due = count(states)
    expect(due).toBeGreaterThan(1000 - due)
    expect(due).toBeGreaterThan(750)
    // control: with no progress both branches are equally new, so about half each
    expect(Math.abs(count({}) / 1000 - 0.5)).toBeLessThan(0.05)
  })
})

// ---------------------------------------------------------------------------
// Drill walker
// ---------------------------------------------------------------------------

describe('drill walker', () => {
  it('reply frequencies over 5000 draws are within 3 percentage points of the game-count weights', () => {
    const spec: Spec = { root: { yours: false, moves: [['a', 'Ay1', 50], ['b', 'By1', 30], ['c', 'Cy1', 20]] } }
    chain(spec, 'A', 3)
    chain(spec, 'B', 3)
    chain(spec, 'C', 3)
    const tree = mkTree(spec)
    const rng = mulberry32(2026)
    const counts: Record<string, number> = { a: 0, b: 0, c: 0 }
    for (let i = 0; i < 5000; i++) counts[(drawReply(tree, 'root', 0, rng) as TreeMove).san]++
    expect(Math.abs(counts.a / 5000 - 0.5)).toBeLessThan(0.03)
    expect(Math.abs(counts.b / 5000 - 0.3)).toBeLessThan(0.03)
    expect(Math.abs(counts.c / 5000 - 0.2)).toBeLessThan(0.03)
  })

  it('the PRNG is injectable: the same injected stream gives the same drill', () => {
    const run = (seed: number) => {
      const w = new DrillWalker({ tree: VIENNA, targetLength: 8, rng: mulberry32(seed) })
      while (!w.done) {
        if (w.opponentToMove) w.opponentReply()
        else w.playYourMove((w.node as TreeNode).main as string)
      }
      return w.moves
    }
    expect(run(7)).toEqual(run(7))
    checkPlanLegal(VIENNA, run(7))
  })

  /** Plays the drill with the main move every time; returns the plies. */
  function playMain(w: DrillWalker): string[] {
    while (!w.done) {
      if (w.opponentToMove) expect(w.opponentReply()).not.toBeNull()
      else expect(w.playYourMove(w.expected()[0].san)).not.toBeNull()
    }
    return w.moves
  }

  it('the first try follows the planned path; practise again (attempt + 1) changes at least one reply over 20 dates', () => {
    let changed = 0
    for (let i = 0; i < 20; i++) {
      const date = addDays(TODAY, 11 * i)
      const session = planSession([VIENNA, KID], {}, date)
      for (const tree of [VIENNA, KID]) {
        const id = tree.opening.id
        const first = playMain(createDrillWalker(tree, session, id, 0))
        expect(first).toEqual(session.plans[id].moves)
        const again = playMain(createDrillWalker(tree, session, id, 1))
        checkPlanLegal(tree, again)
        // Both runs play the main move at every one of your positions, so the
        // first ply where they differ is necessarily an opponent reply.
        if (again.join(' ') !== first.join(' ')) changed++
      }
    }
    expect(changed).toBeGreaterThanOrEqual(1)
  })

  it('the attempt counter alone changes the drawn replies: attempt 1 vs 2, and attempt 1 vs the attempt-0 stream drawn without a plan', () => {
    // Isolates the seed (T-405 review carry-in): every run below draws each
    // reply by the game-count weights (no plan), playing the main move, so
    // the only difference between runs is the attempt part of the seed.
    let diff12 = 0
    let diff01 = 0
    for (let i = 0; i < 20; i++) {
      const date = addDays(TODAY, 7 * i)
      const session = planSession([VIENNA, KID], {}, date)
      for (const tree of [VIENNA, KID]) {
        const id = tree.opening.id
        const n = session.plans[id].targetLength
        const drawOnly0 = playMain(new DrillWalker({ tree, targetLength: n, rng: replyRng(date, id, 0) }))
        const a1 = playMain(createDrillWalker(tree, session, id, 1))
        const a2 = playMain(createDrillWalker(tree, session, id, 2))
        // the same attempt is reproducible
        expect(playMain(createDrillWalker(tree, session, id, 1))).toEqual(a1)
        if (a1.join(' ') !== a2.join(' ')) diff12++
        if (a1.join(' ') !== drawOnly0.join(' ')) diff01++
      }
    }
    // 40 runs (20 dates x 2 openings); the real trees branch at the first reply, so different seeds must differ often.
    expect(diff12).toBeGreaterThanOrEqual(10)
    expect(diff01).toBeGreaterThanOrEqual(10)
  })

  it('an accepted non-main move continues in its branch (real Vienna tree); a move outside the tree does not advance', () => {
    // find an item whose non-main accepted move leads to an opponent position with replies
    let found: { item: string; edge: TreeMove } | null = null
    for (const item of VIENNA.items) {
      const n = VIENNA.nodes[item.key]
      const edge = n.moves.find((m) => !m.main && m.accepted && !m.repeats && (VIENNA.nodes[m.to]?.moves.length ?? 0) > 0)
      if (edge) {
        found = { item: item.key, edge }
        break
      }
    }
    expect(found).not.toBeNull()
    const { item, edge } = found as { item: string; edge: TreeMove }
    const line = VIENNA.nodes[item].line.slice(VIENNA.nodes[VIENNA.rootKey].line.length)
    // drive the walker to the item: plan = the plies leading there
    const w = new DrillWalker({ tree: VIENNA, targetLength: 10, rng: mulberry32(3), plan: line })
    for (const san of line) {
      if (w.opponentToMove) expect(w.opponentReply()?.san).toBe(san)
      else expect(w.playYourMove(san)?.san).toBe(san)
    }
    expect(w.key).toBe(item)
    expect(w.yourTurn).toBe(true)
    expect(w.playYourMove('a2a3x')).toBeNull()
    expect(w.key).toBe(item)
    const played = w.playYourMove(edge.uci)
    expect(played).toEqual(edge)
    expect(played?.main).toBe(false)
    expect(w.key).toBe(edge.to)
    const reply = w.opponentReply() as TreeMove
    expect(VIENNA.nodes[edge.to].moves.map((m) => m.san)).toContain(reply.san)
    checkPlanLegal(VIENNA, w.moves)
  })

  it('a non-main branch in a synthetic tree, and the drill ends at N', () => {
    const spec: Spec = {
      root: { yours: true, moves: [['m1', 'X'], ['m2', 'Y']] },
      X: { yours: false, moves: [['x1', 'Xy1']] },
      Y: { yours: false, moves: [['y1', 'Yy1']] },
    }
    chain(spec, 'X', 6)
    chain(spec, 'Y', 6)
    const tree = mkTree(spec)
    const w = new DrillWalker({ tree, targetLength: 5, rng: mulberry32(1), plan: ['m1', 'x1'] })
    expect(w.playYourMove('m2')?.main).toBe(false)
    expect(w.opponentReply()?.san).toBe('y1') // left the plan: drawn from Y's replies
    while (!w.done) {
      if (w.opponentToMove) w.opponentReply()
      else w.playYourMove(w.expected()[0].san)
    }
    expect(w.yourMoves).toBe(5)
    expect(w.opponentReply()).toBeNull()
  })
})
