/**
 * T-509: the Daily Lines left-line bonus (M5 item 6, D49 T-509 addendum).
 * Synthetic games only: fake short game ids, the allowlisted test username, every SAN
 * list checked legal by chess.js.
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { userLeftCounts } from '../import/leftCounts'
import { matchGame } from '../import/match'
import { normaliseFen } from '../openings/book'
import { InMemoryProgressStore } from '../progress/memory'
import type { GameSummary, ItemState } from '../progress/types'
import {
  LEFT_BONUS_CAP,
  branchWeight,
  eligibleReplies,
  firstItems,
  leftBonus,
  mulberry32,
  planPath,
  planSession,
  timesLeftInBranch,
} from './daily'
import { getOrCreateDailySession, progressSnapshot, storedLeftCounts, type Clock } from './dailySession'
import { REPERTOIRE_OPENINGS } from './openings'
import { addDays } from './strength'
import type { LineTree, TreeMove, TreeNode } from './types'

const loadTree = (id: string): LineTree =>
  JSON.parse(readFileSync(new URL(`../../data/repertoire/${id}.tree.json`, import.meta.url), 'utf8')) as LineTree
/** Every opening of data/repertoire/openings.json (Vienna, KID, Caro-Kann). */
const ALL_TREES = REPERTOIRE_OPENINGS.map((o) => loadTree(o.id))
const VIENNA = ALL_TREES.find((t) => t.opening.id === 'vienna') as LineTree

const TODAY = '2026-12-25'
const at = (y: number, mo: number, d: number, h = 12): Clock => () => new Date(y, mo - 1, d, h, 0)

// ---------------------------------------------------------------------------
// Synthetic trees (made-up keys and labels; only the shape and counts matter)
// ---------------------------------------------------------------------------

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

function mkTree(spec: Spec): LineTree {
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
  const items = Object.values(nodes)
    .filter((n) => n.yours && n.main !== null)
    .map((n) => ({ key: n.key, fen: 'synthetic', line: [], moveNumber: 1, main: n.main as string, accepted: [n.main as string], engineDisagrees: false, w: 1, name: null, eco: null }))
  return { opening: { id: 'synthetic', name: 'Synthetic', colour: 'white', start: [], snapshot: 'synthetic' }, rootKey: 'root', nodes, items }
}

/** A chain of `n` of your decision positions starting at `${p}y1`. */
function chain(spec: Spec, p: string, n: number): string {
  for (let i = 1; i <= n; i++) {
    spec[`${p}y${i}`] = { yours: true, moves: [[`${p}m${i}`, `${p}o${i}`]] }
    if (i < n) spec[`${p}o${i}`] = { yours: false, moves: [[`${p}r${i}`, `${p}y${i + 1}`]] }
  }
  return `${p}y1`
}

/** Root (opponent) with two equal replies 'left' -> Ly1 and 'other' -> Oy1, each a chain of 4 of your moves. */
function twoBranchTree(): LineTree {
  const spec: Spec = { root: { yours: false, moves: [['left', 'Ly1', 50], ['other', 'Oy1', 50]] } }
  chain(spec, 'L', 4)
  chain(spec, 'O', 4)
  return mkTree(spec)
}

const reply = (tree: LineTree, key: string, san: string): TreeMove => tree.nodes[key].moves.find((m) => m.san === san) as TreeMove

// ---------------------------------------------------------------------------
// Synthetic games on the real trees
// ---------------------------------------------------------------------------

let gameNo = 0
function game(userColor: 'white' | 'black', sanPlies: string[]): GameSummary {
  const c = new Chess()
  for (const san of sanPlies) c.move(san) // throws on an illegal move
  gameNo++
  return {
    url: `https://www.chess.com/game/live/${5090 + gameNo}`, // fake short id (privacy guard: <= 7 digits)
    userColor,
    result: 'loss',
    timeClass: 'blitz',
    date: '2026-12-01',
    opponentRating: null,
    sanPlies,
  }
}

/**
 * A user-White Vienna game that follows the stem, then the root reply `r`, and
 * then has the user play a legal move that is not a tree move there and does
 * not transpose into a tree node (so matchGame gives userLeft at `r.to`).
 */
function viennaLeftAt(r: TreeMove): GameSummary {
  const line = [...VIENNA.opening.start, r.san]
  const c = new Chess()
  for (const s of line) c.move(s)
  const node = VIENNA.nodes[r.to]
  for (const m of c.moves()) {
    if (node.moves.some((e) => e.san === m)) continue
    c.move(m)
    const onTree = VIENNA.nodes[normaliseFen(c.fen())] !== undefined
    c.undo()
    if (!onTree) return game('white', [...line, m])
  }
  throw new Error(`no off-tree move at ${r.to}`)
}

const VIENNA_ROOT = VIENNA.nodes[VIENNA.rootKey]
/** The two root replies with the most games whose target is a line item (the brief's Vienna root is an opponent node). */
const ROOT_REPLIES = VIENNA_ROOT.moves.filter((m) => !m.repeats && VIENNA.items.some((i) => i.key === m.to))

describe('left-line bonus formula', () => {
  it('bonus = 1 + min(timesLeft, 5) / 5: 1.0 at 0, 1.2 at 1, 2.0 at 5 and at 9', () => {
    expect(LEFT_BONUS_CAP).toBe(5)
    expect(leftBonus(0)).toBe(1)
    expect(leftBonus(1)).toBeCloseTo(1.2, 12)
    expect(leftBonus(2)).toBeCloseTo(1.4, 12)
    expect(leftBonus(5)).toBe(2)
    expect(leftBonus(9)).toBe(2)
    expect(() => leftBonus(-1)).toThrow()
    expect(() => leftBonus(1.5)).toThrow()
    expect(() => leftBonus(Number.NaN)).toThrow()
  })

  it('timesLeft of a branch sums the userLeft counts at its first items only (the first two decision positions)', () => {
    const tree = twoBranchTree()
    const left = reply(tree, 'root', 'left')
    expect(firstItems(tree, left)).toEqual(['Ly1', 'Ly2'])
    expect(timesLeftInBranch(tree, left, {})).toBe(0)
    expect(timesLeftInBranch(tree, left, { Ly1: 2, Ly2: 1 })).toBe(3)
    // deeper positions, other branches and opponent positions do not count
    expect(timesLeftInBranch(tree, left, { Ly3: 4, Oy1: 7, Lo1: 2 })).toBe(0)
    expect(timesLeftInBranch(tree, reply(tree, 'root', 'other'), { Ly1: 2, Oy2: 3 })).toBe(3)
  })

  it('branchWeight is multiplied by the bonus (new chain: base 1 + 2 + 2 = 5)', () => {
    const tree = twoBranchTree()
    const left = reply(tree, 'root', 'left')
    expect(branchWeight(tree, left, {}, TODAY)).toBe(5)
    expect(branchWeight(tree, left, {}, TODAY, {})).toBe(5)
    expect(branchWeight(tree, left, {}, TODAY, { Ly1: 1 })).toBeCloseTo(6, 12)
    expect(branchWeight(tree, left, {}, TODAY, { Ly1: 5 })).toBe(10)
    expect(branchWeight(tree, left, {}, TODAY, { Ly1: 5, Ly2: 4 })).toBe(10)
    // the bonus multiplies the due-ness term too
    const strong: ItemState = { box: 5, lastSeen: '2026-12-24', nextDue: '2027-01-23' }
    const base = branchWeight(tree, left, { Ly1: strong, Ly2: strong }, TODAY)
    expect(branchWeight(tree, left, { Ly1: strong, Ly2: strong }, TODAY, { Ly2: 5 })).toBeCloseTo(2 * base, 12)
  })
})

describe('path choice with the bonus', () => {
  const count = (tree: LineTree, left: Record<string, number> | undefined): number => {
    let n = 0
    for (let seed = 0; seed < 1000; seed++) {
      const plan = left === undefined ? planPath(tree, {}, TODAY, 5, mulberry32(seed)) : planPath(tree, {}, TODAY, 5, mulberry32(seed), left)
      if (plan.moves[0] === 'left') n++
    }
    return n
  }

  it('a line left 5 times is drawn more often than without the bonus over seeds 0..999', () => {
    const tree = twoBranchTree()
    const without = count(tree, undefined)
    const withBonus = count(tree, { Ly1: 5 })
    // equal games and equal (new) due-ness: without about 1/2; with the bonus 2 * 5 / (2 * 5 + 5) = 2/3
    expect(Math.abs(without / 1000 - 0.5)).toBeLessThan(0.05)
    expect(Math.abs(withBonus / 1000 - 2 / 3)).toBeLessThan(0.05)
    expect(withBonus).toBeGreaterThan(without + 100)
    // the cap: 9 times left draws exactly like 5 (same weights, same streams)
    expect(count(tree, { Ly1: 9 })).toBe(withBonus)
    // one time left is in between
    const once = count(tree, { Ly1: 1 })
    expect(once).toBeGreaterThanOrEqual(without)
    expect(once).toBeLessThanOrEqual(withBonus)
  })

  it('with no imported games the selection is byte-identical to the call without counts (synthetic and real trees)', () => {
    const tree = twoBranchTree()
    for (let seed = 0; seed < 200; seed++) {
      expect(JSON.stringify(planPath(tree, {}, TODAY, 6, mulberry32(seed), {}))).toBe(JSON.stringify(planPath(tree, {}, TODAY, 6, mulberry32(seed))))
    }
    for (let d = 0; d < 30; d++) {
      const date = addDays(TODAY, d)
      expect(JSON.stringify(planSession(ALL_TREES, {}, date, {}))).toBe(JSON.stringify(planSession(ALL_TREES, {}, date)))
    }
  })

  // Golden hashes of planSession(ALL_TREES, progress, date) over 40 dates. The same hashes are
  // produced by the pre-T-509 daily.ts (origin/main f9ea827; checked by running this test with that
  // file, see the T-509 evidence): with no imported games the selection did not change by one byte.
  // Re-pinned by T-651 (D54): MIN_PATH_YOUR_MOVES 3 -> 5 changes which replies may be drawn, so the
  // planned paths change; the previous hashes (da49710e..., ad7f124e...) are those of the 3-move rule.
  // Re-pinned by T-705: the Vienna and Caro-Kann trees were rebuilt from the deeper masters snapshots.
  // The code is unchanged: this test's digests with main's tree files (1319235^) are still the previous
  // hashes (42e47dec..., 553d7505...); swapping in either rebuilt tree alone changes them.
  it('golden: daily sessions on the real trees equal the pinned output (no progress and with progress)', () => {
    const progress: Record<string, Record<string, ItemState>> = {}
    for (const t of ALL_TREES) {
      const states: Record<string, ItemState> = {}
      // T-606: items reached only through an owner-preferred move the engine rule does not accept
      // (the Vienna Gambit branches) are new; the fixture is indexed over the other items, as before.
      const byKey = new Map(t.items.map((it) => [it.key, it]))
      const viaPreferredOnly = (item: (typeof t.items)[number]): boolean => {
        const c = new Chess()
        for (const san of item.line) {
          const at = byKey.get(normaliseFen(c.fen()))
          if (at?.preferred?.some((p) => p.san === san && !p.engineAccepted)) return true
          c.move(san)
        }
        return false
      }
      t.items.filter((item) => !viaPreferredOnly(item)).forEach((item, i) => {
        if (i % 3 === 0) states[item.key] = { box: 1 + (i % 5), lastSeen: '2026-12-20', nextDue: addDays('2026-12-20', i % 9) }
      })
      progress[t.opening.id] = states
    }
    const digest = (p: Record<string, Record<string, ItemState>>): string => {
      const h = createHash('sha256')
      for (let d = 0; d < 40; d++) {
        const s = planSession(ALL_TREES, p, addDays(TODAY, d))
        // D54 (T-651): every golden plan has at least 5 of your moves (all three roots reach 6 or 7)
        for (const id of s.openings) expect(s.plans[id].itemKeys.length).toBeGreaterThanOrEqual(5)
        h.update(JSON.stringify(s))
      }
      return h.digest('hex')
    }
    expect(digest({})).toBe(GOLDEN_NO_PROGRESS)
    expect(digest(progress)).toBe(GOLDEN_WITH_PROGRESS)
  })
})

const GOLDEN_NO_PROGRESS = '746792f17e292c65c1e7b8f050087146d7405298a0930cc2b4bf9fbecee1a824'
const GOLDEN_WITH_PROGRESS = '1d61440134773e400685c968a1b7495634f908eb94251abf4592865d670628f7'

describe('userLeft counts from imported games', () => {
  it('the real Vienna root has at least two replies that lead to line items', () => {
    expect(VIENNA_ROOT.yours).toBe(false)
    expect(ROOT_REPLIES.length).toBeGreaterThanOrEqual(2)
  })

  it('counts userLeft outcomes by opening and position key; other outcomes do not count', () => {
    const [a, b] = ROOT_REPLIES
    const games = [viennaLeftAt(a), viennaLeftAt(a), viennaLeftAt(a), viennaLeftAt(b)]
    for (const g of games) expect(matchGame(g, ALL_TREES).kind).toBe('userLeft')
    const inBook = game('white', [...VIENNA.opening.start, a.san])
    const noRep = game('white', ['d4', 'd5'])
    const stemLeft = game('white', ['e4', 'e5', 'Nf3']) // userLeft on the stem: not a tree item
    expect(matchGame(inBook, ALL_TREES).kind).toBe('inBook')
    expect(matchGame(stemLeft, ALL_TREES).kind).toBe('userLeft')
    const counts = userLeftCounts([...games, inBook, noRep, stemLeft], ALL_TREES)
    expect(Object.keys(counts)).toEqual(['vienna'])
    expect(counts.vienna[a.to]).toBe(3)
    expect(counts.vienna[b.to]).toBe(1)
    // the stem position is counted but is not a tree node, so no branch can use it
    const stemKey = Object.keys(counts.vienna).find((k) => k !== a.to && k !== b.to) as string
    expect(VIENNA.nodes[stemKey]).toBeUndefined()
    expect(timesLeftInBranch(VIENNA, a, counts.vienna)).toBe(3)
    expect(userLeftCounts([], ALL_TREES)).toEqual({})
  })

  it('getOrCreateDailySession plans with the stored games (bonus at the left line) and without games as before', () => {
    const [a] = ROOT_REPLIES
    const plain = new InMemoryProgressStore()
    plain.setSettings({ unusualReplies: 'off' }) // this test is about the left-line bonus; unusual replies have their own tests (T-662)
    const s0 = getOrCreateDailySession(plain, ALL_TREES, at(2026, 12, 25))
    expect(s0).toEqual(planSession(ALL_TREES, progressSnapshot(plain, ALL_TREES), '2026-12-25'))
    expect(storedLeftCounts(plain, ALL_TREES)).toEqual({})

    const store = new InMemoryProgressStore()
    store.setSettings({ unusualReplies: 'off' })
    const games = Array.from({ length: 5 }, () => viennaLeftAt(a))
    store.mergeImportedGames('test_user_1', games, '2026-12-25T08:00:00.000Z')
    const left = storedLeftCounts(store, ALL_TREES)
    expect(left).toEqual(userLeftCounts(games, ALL_TREES))
    expect(left.vienna[a.to]).toBe(5)
    const s = getOrCreateDailySession(store, ALL_TREES, at(2026, 12, 25))
    expect(s).toEqual(planSession(ALL_TREES, progressSnapshot(store, ALL_TREES), '2026-12-25', left))
    // only the planned paths may change; the opening choice and order do not use the bonus
    expect(s.openings).toEqual(s0.openings)
    for (const id of s.openings) expect(s.plans[id].targetLength).toBe(s0.plans[id].targetLength)
  })

  it('over 100 dates the real Vienna plan takes the left reply more often with 5 games left there', () => {
    // D54 (T-651): only replies that can reach 5 of your moves are drawn, which leaves one at the Vienna
    // root (2...Nc6 reaches 4). So the bonus is checked at the first opponent position on the planned
    // path (most played eligible reply, then your main move) that has at least two eligible replies.
    const path: string[] = []
    let key = VIENNA.rootKey
    let yours = 0
    let eligible: TreeMove[] = []
    for (;;) {
      const n = VIENNA.nodes[key]
      if (n.yours) {
        const main = n.moves.find((m) => m.main) as TreeMove
        path.push(main.san)
        yours++
        key = main.to
        continue
      }
      eligible = eligibleReplies(VIENNA, n, yours).filter((m) => !m.repeats && VIENNA.items.some((i) => i.key === m.to))
      if (eligible.length >= 2) break
      const top = [...eligibleReplies(VIENNA, n, yours)].sort((x, y) => y.games - x.games)[0]
      path.push(top.san)
      key = top.to
    }
    // the least played eligible reply, so the effect is not hidden by a reply drawn almost always
    const a = [...eligible].sort((x, y) => (x.weight as number) - (y.weight as number))[0]
    const line = [...VIENNA.opening.start, ...path, a.san]
    const c = new Chess()
    for (const s of line) c.move(s)
    const off = c.moves().find((m) => {
      if (VIENNA.nodes[a.to].moves.some((e) => e.san === m)) return false
      c.move(m)
      const onTree = VIENNA.nodes[normaliseFen(c.fen())] !== undefined
      c.undo()
      return !onTree
    }) as string
    const left = userLeftCounts(Array.from({ length: 5 }, () => game('white', [...line, off])), ALL_TREES)
    expect(left.vienna[a.to]).toBe(5)
    let reached = 0
    let without = 0
    let withBonus = 0
    const idx = path.length
    const samePrefix = (moves: string[]) => path.every((s, i) => moves[i] === s)
    for (let d = 0; d < 100; d++) {
      const date = addDays(TODAY, d)
      const plain = planSession(ALL_TREES, {}, date).plans.vienna.moves
      const bonus = planSession(ALL_TREES, {}, date, left).plans.vienna.moves
      if (samePrefix(plain)) reached++
      if (samePrefix(plain) && plain[idx] === a.san) without++
      if (samePrefix(bonus) && bonus[idx] === a.san) withBonus++
    }
    expect(reached).toBeGreaterThan(20)
    expect(withBonus).toBeGreaterThan(without)
  })

  it('trees that are not the full matched set give no bonus instead of failing the session', () => {
    const [a] = ROOT_REPLIES
    const store = new InMemoryProgressStore()
    store.setSettings({ unusualReplies: 'off' })
    store.mergeImportedGames('test_user_1', [viennaLeftAt(a)], '2026-12-25T08:00:00.000Z')
    const two = ALL_TREES.filter((t) => t.opening.id !== 'caro-kann')
    expect(storedLeftCounts(store, two)).toEqual({})
    const s = getOrCreateDailySession(store, two, at(2026, 12, 25))
    expect(s).toEqual(planSession(two, progressSnapshot(store, two), '2026-12-25'))
  })
})
