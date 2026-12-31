/**
 * Daily session selection and the drill walker (docs/milestones/M4-daily-lines.md
 * section 2, D47 and its T-405 addendum).
 *
 * Pure: no clock, no storage. Inputs are the line trees, a progress snapshot
 * (openingId -> itemKey -> ItemState), the LOCAL date `YYYY-MM-DD` (the caller
 * derives it with strength.ts `localDateString`) and, where randomness is
 * used, an injectable PRNG. src/repertoire/dailySession.ts persists the day's
 * session through a ProgressStore with an injectable clock.
 *
 * Randomness
 * - FNV-1a 32-bit over the UTF-8 bytes of a string; mulberry32 PRNG.
 * - Opening stream: mulberry32(fnv1a32(`${date}|${openingId}`)). Draw 1 is the
 *   opening's weighted-shuffle key, draw 2 its target length N.
 * - Reply stream of attempt a (0 = first try of the day, 1 = first "practise
 *   again", ...): mulberry32(fnv1a32(`${date}|${openingId}|${a}`)). The
 *   session's planned path is drawn with the attempt-0 stream.
 *
 * Session (section 2)
 * - Order = weighted shuffle without replacement (Efraimidis-Spirakis: key =
 *   ln(u) / weight with u the opening stream's first draw, largest key first;
 *   equivalent to drawing openings one by one with probability proportional to
 *   weight). Session = the first min(3, number of openings).
 * - weight = 1 + (100 - strength)/50 + min(days since last seen, 14)/7;
 *   strength = strength.ts `openingStrength`; days since last seen = whole
 *   days from the latest `lastSeen` of the opening's item states to today
 *   (never below 0); an opening never seen counts as 14 days (NEVER_SEEN_DAYS).
 * - Target length N = 5 + floor(6 * draw 2) (5..10 of your moves).
 *
 * Path (planPath): start at the tree root; at your positions play the MAIN
 * move; at opponent positions draw a reply with weight = reply weight (game
 * count share) * branch weight, where branch weight = 1 + sum of due-ness of
 * the branch's FIRST ITEMS. End after drillLength(N) = max(N, 8) of your
 * moves (T-707; N stays 5..10) or when the tree ends.
 * Replies that cannot reach 8 of your moves in total are excluded while
 * another reply can; otherwise only the replies reaching the longest path
 * available are kept (MIN_PATH_YOUR_MOVES = 8, T-707/D57; 5 in D54, 3
 * before; "reach" assumes you play main). So whenever the tree has a path of
 * 8 of your moves from the root, the planned path has at least 8.
 * - DUE-NESS of an item on `today`: (1 if new or nextDue <= today, else 0) +
 *   (100 - itemStrength) / 100. So new = 2, a due box-1 item about 1.8 to 1.9,
 *   a not-yet-due box-5 item 0.
 * - FIRST ITEMS of a reply branch: the line items at your first
 *   FIRST_ITEMS_DEPTH (= 2) decision positions of the branch: the item the
 *   reply leads to, plus every item reached from it by its main move and then
 *   any (non-repeat) opponent reply. Each item counted once.
 * - LEFT-LINE BONUS (M5 item 6, D49 T-509 addendum): the branch weight is
 *   multiplied by 1 + min(timesLeft, 5) / 5, where timesLeft = the number of
 *   imported games whose T-503 outcome is userLeft at one of the branch's
 *   FIRST ITEMS (the same positions the due-ness uses), summed over them.
 *   With no imported games every bonus is exactly 1, so paths are unchanged.
 *
 * Drill walker: follows the planned path on the first try (attempt 0) while
 * you stay on it; elsewhere (practise again, or after you played another
 * accepted move) each reply is drawn by the reply weights alone (game counts)
 * from the attempt's reply stream, with the same 8-move rule (counting your
 * moves already played). An accepted move that is not main continues in that
 * branch when the tree follows it, and its replies are steered the same way.
 * A drill that ends before 8 of your moves because the BOOK data ends there
 * (`endedShort`: a not-in-snapshot leaf the engine continuation did not
 * extend, or a snapshot position without moves) is a data gap
 * (docs/DATA_GAPS.md), never filled with invented moves. Past the end of
 * the explorer data the tree holds Stockfish's recorded line (T-707,
 * `engine: true`), which is engine data, not book.
 */
import type { DailySession, ItemState, SessionPlan } from '../progress/types'
import { MAX_TARGET_LENGTH, MIN_TARGET_LENGTH } from '../progress/types'
import { dayNumber, daysBetween, itemStrength, openingStrength } from './strength'
import type { LineTree, TreeMove, TreeNode } from './types'

export { MAX_TARGET_LENGTH, MIN_TARGET_LENGTH }

/** A PRNG: returns a float in [0, 1). */
export type Rng = () => number

/** Openings per session (section 2). */
export const SESSION_SIZE = 3
/** Days since last seen of an opening that has never been seen. */
export const NEVER_SEEN_DAYS = 14
/** Cap of the days-since-last-seen term. */
export const DAYS_SEEN_CAP = 14
/**
 * A planned or drawn path reaches at least this many of your moves while the
 * tree allows it (T-707, D57: 8, was 5 in D54 and 3 before). The engine
 * continuation (continuation.ts) extends the trees so that 8 is reachable on
 * every drill path except decided positions.
 */
export const MIN_PATH_YOUR_MOVES = 8

/**
 * The drill length of a drawn target N (T-707): N stays 5..10 (targetLength),
 * but a planned line never stops before MIN_PATH_YOUR_MOVES of your moves while
 * the tree goes on: max(N, 8), at most MAX_TARGET_LENGTH.
 */
export function drillLength(target: number): number {
  return Math.min(MAX_TARGET_LENGTH, Math.max(target, MIN_PATH_YOUR_MOVES))
}
/** Your decision positions of a branch whose items count for the branch weight. */
export const FIRST_ITEMS_DEPTH = 2

// ---------------------------------------------------------------------------
// FNV-1a and mulberry32
// ---------------------------------------------------------------------------

const FNV_OFFSET_BASIS = 0x811c9dc5
const FNV_PRIME = 0x01000193
const utf8 = new TextEncoder()

/** FNV-1a 32-bit hash of the UTF-8 bytes of `s`, as an unsigned integer. */
export function fnv1a32(s: string): number {
  let h = FNV_OFFSET_BASIS
  for (const byte of utf8.encode(s)) {
    h ^= byte
    h = Math.imul(h, FNV_PRIME) >>> 0
  }
  return h >>> 0
}

/** mulberry32 PRNG (32-bit state); each call returns a float in [0, 1). */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function checkDate(date: string): void {
  dayNumber(date)
}

function checkAttempt(attempt: number): void {
  if (!Number.isInteger(attempt) || attempt < 0) throw new Error(`attempt must be a non-negative integer: ${attempt}`)
}

/** Seed of an opening's stream on a local date: FNV-1a of `${date}|${openingId}`. */
export function openingSeed(date: string, openingId: string): number {
  checkDate(date)
  return fnv1a32(`${date}|${openingId}`)
}

/** Seed of the opponent-reply stream of attempt `attempt` (0 = first try). */
export function replySeed(date: string, openingId: string, attempt: number): number {
  checkDate(date)
  checkAttempt(attempt)
  return fnv1a32(`${date}|${openingId}|${attempt}`)
}

/** The opponent-reply PRNG of an attempt. */
export function replyRng(date: string, openingId: string, attempt: number): Rng {
  return mulberry32(replySeed(date, openingId, attempt))
}

/** Index drawn with probability proportional to `weights` (all >= 0, sum > 0). */
export function weightedPick(weights: readonly number[], rng: Rng): number {
  let total = 0
  for (const w of weights) {
    if (!(w >= 0) || !Number.isFinite(w)) throw new Error(`bad weight ${w}`)
    total += w
  }
  if (!(total > 0)) throw new Error('weights must sum to more than 0')
  let r = rng() * total
  let last = -1
  for (let i = 0; i < weights.length; i++) {
    if (weights[i] <= 0) continue
    last = i
    if (r < weights[i]) return i
    r -= weights[i]
  }
  return last // floating-point remainder: the last positive weight
}

// ---------------------------------------------------------------------------
// Opening selection
// ---------------------------------------------------------------------------

/** weight = 1 + (100 - strength)/50 + min(days since last seen, 14)/7. */
export function openingWeight(strength: number, daysSinceSeen: number): number {
  return 1 + (100 - strength) / 50 + Math.min(daysSinceSeen, DAYS_SEEN_CAP) / 7
}

/** Whole days from the latest `lastSeen` among `states` to `today` (>= 0); NEVER_SEEN_DAYS when there is none. */
export function daysSinceLastSeen(states: Readonly<Record<string, ItemState>>, today: string): number {
  checkDate(today)
  let last: string | null = null
  for (const s of Object.values(states)) if (last === null || daysBetween(last, s.lastSeen) > 0) last = s.lastSeen
  return last === null ? NEVER_SEEN_DAYS : Math.max(0, daysBetween(last, today))
}

/** The first two draws of an opening's stream: the shuffle draw u and the target length N. */
function openingDraws(date: string, openingId: string): { u: number; targetLength: number } {
  const rng = mulberry32(openingSeed(date, openingId))
  const u = rng()
  const span = MAX_TARGET_LENGTH - MIN_TARGET_LENGTH + 1
  return { u, targetLength: MIN_TARGET_LENGTH + Math.floor(rng() * span) }
}

/** Target length N (5..10 of your moves) of an opening on a date. */
export function targetLength(date: string, openingId: string): number {
  return openingDraws(date, openingId).targetLength
}

/**
 * Weighted shuffle of opening ids for a date (Efraimidis-Spirakis keys
 * ln(u)/weight from each opening's own stream; ties keep the input order).
 */
export function weightedShuffle(openings: readonly { id: string; weight: number }[], date: string): string[] {
  const keyed = openings.map((o, i) => {
    if (!(o.weight > 0) || !Number.isFinite(o.weight)) throw new Error(`opening ${o.id}: weight must be > 0, got ${o.weight}`)
    return { id: o.id, i, key: Math.log(openingDraws(date, o.id).u) / o.weight }
  })
  keyed.sort((a, b) => (b.key === a.key ? a.i - b.i : b.key > a.key ? 1 : -1))
  return keyed.map((k) => k.id)
}

// ---------------------------------------------------------------------------
// Tree helpers
// ---------------------------------------------------------------------------

function mainMove(n: TreeNode): TreeMove | undefined {
  return n.yours ? n.moves.find((m) => m.main) : undefined
}

interface ReachCache {
  /** Nodes on a cycle of followed (non-repeat) edges: their value depends on the path that reached them, never memoised. */
  cyclic: Set<string>
  memo: Map<string, number>
}

const reachCache = new WeakMap<LineTree, ReachCache>()

/** The edges maxYourMoves follows from a node: your main move, or every opponent reply; repeat edges end a path. */
function followedEdges(n: TreeNode): string[] {
  if (n.yours) {
    const main = mainMove(n)
    return main && !main.repeats ? [main.to] : []
  }
  return n.moves.filter((r) => !r.repeats).map((r) => r.to)
}

/**
 * Nodes that lie on a cycle of followed edges (a strongly connected component
 * of size > 1, or a self-loop), by Tarjan's algorithm (iterative).
 */
export function cyclicNodes(tree: LineTree): Set<string> {
  const index = new Map<string, number>()
  const low = new Map<string, number>()
  const onStack = new Set<string>()
  const stack: string[] = []
  const out = new Set<string>()
  let counter = 0
  const succ = (k: string): string[] => {
    const n = tree.nodes[k]
    return n ? followedEdges(n).filter((t) => tree.nodes[t] !== undefined) : []
  }
  for (const start of Object.keys(tree.nodes)) {
    if (index.has(start)) continue
    const work: { k: string; next: string[]; i: number }[] = []
    const open = (k: string): void => {
      index.set(k, counter)
      low.set(k, counter)
      counter++
      stack.push(k)
      onStack.add(k)
      work.push({ k, next: succ(k), i: 0 })
    }
    open(start)
    while (work.length > 0) {
      const top = work[work.length - 1]
      if (top.i < top.next.length) {
        const t = top.next[top.i++]
        if (!index.has(t)) open(t)
        else if (onStack.has(t)) low.set(top.k, Math.min(low.get(top.k) as number, index.get(t) as number))
        continue
      }
      work.pop()
      if (work.length > 0) {
        const parent = work[work.length - 1].k
        low.set(parent, Math.min(low.get(parent) as number, low.get(top.k) as number))
      }
      if (low.get(top.k) === index.get(top.k)) {
        const comp: string[] = []
        for (;;) {
          const x = stack.pop() as string
          onStack.delete(x)
          comp.push(x)
          if (x === top.k) break
        }
        if (comp.length > 1 || top.next.includes(top.k)) for (const x of comp) out.add(x)
      }
    }
  }
  return out
}

/**
 * Most of YOUR moves a path from `key` can still contain, when you play the
 * main move and the opponent may play any reply (repeat edges end a path; a
 * path never visits a position twice).
 *
 * Memoised per tree, but only for nodes NOT on a cycle of followed edges
 * (T-419): such a node cannot reach any node of the current path, so its
 * value does not depend on how it was reached. A node on a cycle (a
 * transposition without a `repeats` mark) is recomputed each time, because a
 * value computed while a node of its cycle was already on the path is too
 * small for a later call that starts elsewhere. The real trees mark their
 * cycles with `repeats`, so in practice nothing is recomputed.
 */
export function maxYourMoves(tree: LineTree, key: string): number {
  let cache = reachCache.get(tree)
  if (!cache) {
    cache = { cyclic: cyclicNodes(tree), memo: new Map() }
    reachCache.set(tree, cache)
  }
  const { cyclic, memo } = cache
  const busy = new Set<string>()
  const f = (k: string): number => {
    const cached = memo.get(k)
    if (cached !== undefined) return cached
    const n = tree.nodes[k]
    if (!n || busy.has(k)) return 0
    busy.add(k)
    let v = 0
    if (n.yours) {
      const main = mainMove(n)
      if (main) v = 1 + (main.repeats ? 0 : f(main.to))
    } else {
      for (const r of n.moves) v = Math.max(v, r.repeats ? 0 : f(r.to))
    }
    busy.delete(k)
    if (!cyclic.has(k)) memo.set(k, v)
    return v
  }
  return f(key)
}

/**
 * Replies of an opponent node that keep the path able to reach
 * MIN_PATH_YOUR_MOVES of your moves, given `yourMovesSoFar`, when any reply
 * can; otherwise those reaching the longest path available.
 */
export function eligibleReplies(tree: LineTree, node: TreeNode, yourMovesSoFar: number): TreeMove[] {
  if (node.yours) throw new Error(`not an opponent position: ${node.key}`)
  const reach = node.moves.map((r) => yourMovesSoFar + (r.repeats ? 0 : maxYourMoves(tree, r.to)))
  if (reach.length === 0) return []
  const need = Math.min(MIN_PATH_YOUR_MOVES, Math.max(...reach))
  return node.moves.filter((_, i) => reach[i] >= need)
}

/** Due-ness of an item on `today` (see header): due/new 1 else 0, plus (100 - strength)/100. */
export function itemDueness(state: ItemState | undefined, today: string): number {
  const due = state === undefined || daysBetween(state.nextDue, today) >= 0 ? 1 : 0
  return due + (100 - itemStrength(state, today)) / 100
}

/** Item keys of the first FIRST_ITEMS_DEPTH decision positions of a reply branch (see header). */
export function firstItems(tree: LineTree, reply: TreeMove, depth: number = FIRST_ITEMS_DEPTH): string[] {
  const isItem = (k: string): boolean => {
    const n = tree.nodes[k]
    return n !== undefined && n.yours && n.main !== null
  }
  const out: string[] = []
  const seen = new Set<string>()
  let level: string[] = !reply.repeats && isItem(reply.to) ? [reply.to] : []
  for (let d = 0; d < depth && level.length > 0; d++) {
    const next: string[] = []
    for (const k of level) {
      if (seen.has(k)) continue
      seen.add(k)
      out.push(k)
      const main = mainMove(tree.nodes[k])
      if (!main || main.repeats) continue
      const opp = tree.nodes[main.to]
      if (!opp || opp.yours) continue
      for (const r of opp.moves) if (!r.repeats && isItem(r.to)) next.push(r.to)
    }
    level = next
  }
  return out
}

/** timesLeft is capped at this value in the left-line bonus (M5 item 6). */
export const LEFT_BONUS_CAP = 5

/**
 * userLeft counts of ONE opening: tree position key (normalised FEN, the
 * position BEFORE the user's deviating move, T-503) -> number of imported
 * games in which the user left the repertoire there.
 */
export type LeftCounts = Readonly<Record<string, number>>

/** Left-line bonus: 1 + min(timesLeft, 5) / 5 (1.0 at 0, 1.2 at 1, 2.0 at 5 or more). */
export function leftBonus(timesLeft: number): number {
  if (!Number.isInteger(timesLeft) || timesLeft < 0) throw new Error(`timesLeft must be a non-negative integer: ${timesLeft}`)
  return 1 + Math.min(timesLeft, LEFT_BONUS_CAP) / LEFT_BONUS_CAP
}

/** timesLeft of a reply branch: the userLeft counts at its first items, summed (each item once). */
export function timesLeftInBranch(tree: LineTree, reply: TreeMove, left: LeftCounts): number {
  let n = 0
  for (const k of firstItems(tree, reply)) if (Object.hasOwn(left, k)) n += left[k]
  return n
}

/**
 * Branch weight of a reply: (1 + sum of the due-ness of its first items)
 * times the left-line bonus of the branch (1 when `left` is empty).
 */
export function branchWeight(
  tree: LineTree,
  reply: TreeMove,
  states: Readonly<Record<string, ItemState>>,
  today: string,
  left: LeftCounts = {},
): number {
  const base = 1 + firstItems(tree, reply).reduce((s, k) => s + itemDueness(states[k], today), 0)
  return base * leftBonus(timesLeftInBranch(tree, reply, left))
}

function replyWeight(r: TreeMove): number {
  if (r.weight === null) throw new Error(`reply ${r.san} has no weight`)
  return r.weight
}

/**
 * Opponent reply at opponent node `key` drawn by the reply weights (game
 * counts) among the eligible replies; null when the node has none.
 */
export function drawReply(tree: LineTree, key: string, yourMovesSoFar: number, rng: Rng): TreeMove | null {
  const n = tree.nodes[key]
  if (!n) throw new Error(`no node ${key}`)
  const eligible = eligibleReplies(tree, n, yourMovesSoFar)
  if (eligible.length === 0) return null
  return eligible[weightedPick(eligible.map(replyWeight), rng)]
}

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

function checkTargetLength(n: number): void {
  if (!Number.isInteger(n) || n < MIN_TARGET_LENGTH || n > MAX_TARGET_LENGTH) {
    throw new Error(`target length must be ${MIN_TARGET_LENGTH}..${MAX_TARGET_LENGTH}: ${n}`)
  }
}

/** Plan an opening's path by the weighted walk of section 2 (see header); `left` gives the left-line bonus. */
export function planPath(
  tree: LineTree,
  states: Readonly<Record<string, ItemState>>,
  today: string,
  target: number,
  rng: Rng,
  left: LeftCounts = {},
  pin: readonly string[] = [],
): SessionPlan {
  checkDate(today)
  checkTargetLength(target)
  const moves: string[] = []
  const itemKeys: string[] = []
  const visited = new Set<string>()
  let key = tree.rootKey
  // T-702: a pinned line (SAN plies from the tree root) is followed first, as far as the tree has it.
  const rootNode = tree.nodes[tree.rootKey]
  const pinPlies = rootNode && pin.length > rootNode.line.length ? pin.slice(rootNode.line.length) : []
  let pinIx = 0
  const pinOwn = rootNode?.yours ? Math.ceil(pinPlies.length / 2) : Math.floor(pinPlies.length / 2)
  // T-707: the plan's length is max(N, 8) (drillLength), or the pinned line's own length when longer (max 10).
  const planTarget = Math.min(MAX_TARGET_LENGTH, Math.max(drillLength(target), pinOwn))
  target = planTarget
  for (;;) {
    const n = tree.nodes[key]
    if (!n || visited.has(key) || itemKeys.length >= target) break
    visited.add(key)
    const pinned = pinIx < pinPlies.length ? n.moves.find((m) => m.san === pinPlies[pinIx]) : undefined
    if (pinned) {
      pinIx++
      moves.push(pinned.san)
      if (n.yours) itemKeys.push(n.key)
      if (pinned.repeats) break
      key = pinned.to
      continue
    }
    pinIx = pinPlies.length
    if (n.yours) {
      const main = mainMove(n)
      if (!main) break
      moves.push(main.san)
      itemKeys.push(n.key)
      if (main.repeats) break
      key = main.to
    } else {
      const eligible = eligibleReplies(tree, n, itemKeys.length)
      if (eligible.length === 0) break
      const w = eligible.map((r) => replyWeight(r) * branchWeight(tree, r, states, today, left))
      const r = eligible[weightedPick(w, rng)]
      moves.push(r.san)
      if (r.repeats) break
      key = r.to
    }
  }
  return { targetLength: target, moves, itemKeys }
}

/** Progress snapshot: openingId -> itemKey -> state (attempted items only). */
export type ProgressSnapshot = Readonly<Record<string, Readonly<Record<string, ItemState>>>>

/** Selection weight of each opening on `today`. */
export function openingWeights(trees: readonly LineTree[], progress: ProgressSnapshot, today: string): { id: string; weight: number }[] {
  return trees.map((t) => {
    const states = progress[t.opening.id] ?? {}
    return { id: t.opening.id, weight: openingWeight(openingStrength(t.items, states, today), daysSinceLastSeen(states, today)) }
  })
}

/** userLeft counts per opening id (see LeftCounts); an opening that is absent gets no bonus. */
export type LeftCountsByOpening = Readonly<Record<string, LeftCounts>>

/**
 * The day's session: openings chosen and ordered, each with its planned path
 * (not started). `left` only changes the reply weights of the planned paths
 * (left-line bonus); the opening choice and order do not use it.
 */
export function planSession(
  trees: readonly LineTree[],
  progress: ProgressSnapshot,
  date: string,
  left: LeftCountsByOpening = {},
  pinned: Readonly<Record<string, readonly string[]>> = {},
): DailySession {
  checkDate(date)
  if (trees.length === 0) throw new Error('a session needs at least one opening')
  const byId = new Map<string, LineTree>()
  for (const t of trees) {
    if (byId.has(t.opening.id)) throw new Error(`duplicate opening id ${t.opening.id}`)
    byId.set(t.opening.id, t)
  }
  const shuffled = weightedShuffle(openingWeights(trees, progress, date), date)
  // T-702: a pinned opening is never dropped; it takes the place of the lowest-ranked others.
  const pinnedIds = shuffled.filter((id) => Object.hasOwn(pinned, id))
  const size = Math.min(SESSION_SIZE, trees.length)
  const order = [...pinnedIds, ...shuffled.filter((id) => !pinnedIds.includes(id))].slice(0, Math.max(size, pinnedIds.length))
  const ranked = order.slice().sort((a, b) => shuffled.indexOf(a) - shuffled.indexOf(b))
  const plans: Record<string, SessionPlan> = {}
  for (const id of ranked) {
    const counts = Object.hasOwn(left, id) ? left[id] : {}
    const pin = Object.hasOwn(pinned, id) ? pinned[id] : []
    plans[id] = planPath(byId.get(id) as LineTree, progress[id] ?? {}, date, targetLength(date, id), replyRng(date, id, 0), counts, pin)
  }
  order.splice(0, order.length, ...ranked)
  return { date, openings: order, plans, attemptCounters: {}, completedOpenings: [], completed: false }
}

// ---------------------------------------------------------------------------
// Drill walker
// ---------------------------------------------------------------------------

export interface DrillWalkerOptions {
  tree: LineTree
  /** N: the drill ends after this many of your moves. */
  targetLength: number
  /** Opponent-reply PRNG (inject in tests; createDrillWalker seeds it by date, opening and attempt). */
  rng: Rng
  /** Planned plies to follow while the drill stays on them (the first try); omit to draw every reply. */
  plan?: readonly string[]
}

/**
 * Walks one drill through the line tree. Call `opponentReply()` when
 * `opponentToMove` is true and `playYourMove()` when `yourTurn` is true,
 * until `done`.
 */
export class DrillWalker {
  private readonly tree: LineTree
  private readonly target: number
  private readonly rng: Rng
  private readonly plan: readonly string[] | null
  private onPlan: boolean
  private ended = false
  private current: string
  private yours = 0
  private readonly played: string[] = []

  constructor(opts: DrillWalkerOptions) {
    checkTargetLength(opts.targetLength)
    this.tree = opts.tree
    this.target = opts.targetLength
    this.rng = opts.rng
    this.plan = opts.plan ?? null
    this.onPlan = this.plan !== null
    this.current = opts.tree.rootKey
  }

  /** Key of the current position. */
  get key(): string {
    return this.current
  }

  get node(): TreeNode | undefined {
    return this.tree.nodes[this.current]
  }

  /** Your moves played so far. */
  get yourMoves(): number {
    return this.yours
  }

  /** SAN plies played since the tree root. */
  get moves(): string[] {
    return [...this.played]
  }

  /** True when the drill is over: N of your moves played, the tree ends here, or a repeat edge was played. */
  get done(): boolean {
    const n = this.node
    if (this.ended || !n || this.yours >= this.target || n.moves.length === 0) return true
    return n.yours ? mainMove(n) === undefined : false
  }

  /**
   * True when the drill is over before MIN_PATH_YOUR_MOVES of your moves
   * because the tree ends here (a position outside the explorer snapshot, or
   * one without moves): the book data ends, not the target length. False
   * while the drill runs, when it reached its length, or after a repeat edge.
   */
  get endedShort(): boolean {
    // done, not by a repeat edge, and short of N (N >= 5): so the tree ended
    if (!(this.done && !this.ended && this.yours < this.target && this.yours < MIN_PATH_YOUR_MOVES)) return false
    // T-707: only where the BOOK data ends (a position outside the snapshot, or a snapshot position without
    // moves); an engine line that stops on a decided position, or an engine-only unusual line, is not a book end.
    const n = this.node
    return !n || n.end === 'not-in-snapshot' || (n.end === 'no-moves' && n.inSnapshot) || (n.yours && n.moves.length > 0)
  }

  get yourTurn(): boolean {
    return !this.done && (this.node as TreeNode).yours
  }

  get opponentToMove(): boolean {
    return !this.done && !(this.node as TreeNode).yours
  }

  /** The moves the tree follows at your current position (main first, then the other accepted moves). */
  expected(): TreeMove[] {
    return this.yourTurn ? [...(this.node as TreeNode).moves] : []
  }

  /** Plays and returns the opponent's reply (planned while on plan, else drawn); null when it is not the opponent's turn. */
  opponentReply(): TreeMove | null {
    if (!this.opponentToMove) return null
    const n = this.node as TreeNode
    let reply: TreeMove | null = null
    if (this.onPlan && this.plan !== null && this.played.length < this.plan.length) {
      const san = this.plan[this.played.length]
      reply = n.moves.find((m) => m.san === san) ?? null
    }
    if (reply === null) {
      this.onPlan = false
      reply = drawReply(this.tree, this.current, this.yours, this.rng)
    }
    if (reply === null) return null
    this.advance(reply)
    return reply
  }

  /**
   * Your move (SAN or UCI). When it is an edge the tree follows here (main or
   * another accepted move) the walk continues in that branch and the edge is
   * returned. Otherwise null is returned and nothing changes: the caller
   * judges the move (strength.ts judgeMove) and plays an expected move.
   */
  playYourMove(move: string): TreeMove | null {
    if (!this.yourTurn) return null
    const edge = (this.node as TreeNode).moves.find((m) => m.san === move || m.uci === move)
    if (!edge) return null
    if (this.onPlan && (this.plan === null || this.plan[this.played.length] !== edge.san)) this.onPlan = false
    this.yours++
    this.advance(edge)
    return edge
  }

  private advance(m: TreeMove): void {
    this.played.push(m.san)
    if (m.repeats) this.ended = true
    else this.current = m.to
  }
}

/**
 * The walker for attempt `attempt` (0 = first try, follows the session's plan;
 * n >= 1 = practise again, every reply drawn) of an opening of `session`.
 * The reply PRNG defaults to replyRng(session.date, openingId, attempt).
 */
export function createDrillWalker(
  tree: LineTree,
  session: DailySession,
  openingId: string,
  attempt: number,
  rng: Rng = replyRng(session.date, openingId, attempt),
): DrillWalker {
  checkAttempt(attempt)
  const plan = session.plans[openingId]
  if (!plan) throw new Error(`opening ${openingId} is not in the session of ${session.date}`)
  if (tree.opening.id !== openingId) throw new Error(`tree is ${tree.opening.id}, not ${openingId}`)
  // T-707: the drill never stops before MIN_PATH_YOUR_MOVES of your moves while the tree goes on (book lines).
  return new DrillWalker({ tree, targetLength: planDrillLength(tree, plan, attempt), rng, plan: attempt === 0 ? plan.moves : undefined })
}

/**
 * The number of your moves a drill of a stored plan runs to (the walker's
 * target and the drill counter's "of up to"): drillLength(N) for a book line
 * (T-707); an unusual-reply plan on its planned try (attempt 0) keeps its own
 * N, because its punishing line was built for the T-651 minimum of 5 and cut
 * at N (unusualDrill.ts planUnusualPath). Only when `tree` holds the grafted
 * reply (treeForPlan); on the plain tree the walker cannot follow it and plays
 * a book line. A practise-again try (attempt >= 1) draws book replies only
 * (the grafted reply has weight 0), so it is a book line again.
 */
export function planDrillLength(tree: LineTree, plan: Pick<SessionPlan, 'targetLength' | 'unusual'>, attempt: number): number {
  const u = plan.unusual
  const grafted = u ? (tree.nodes[u.from]?.moves.some((m) => m.san === u.san) ?? false) : false
  return grafted && attempt === 0 ? plan.targetLength : drillLength(plan.targetLength)
}
