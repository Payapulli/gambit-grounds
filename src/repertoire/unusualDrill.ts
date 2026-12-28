/**
 * Unusual opponent replies in Daily Lines (T-662, D56).
 *
 * T-661 stored engine-found unusual replies as `LineTree.unusual` branches,
 * kept apart from the tree. This module lets the daily planner and the drill
 * use one of them:
 *
 * - SETTING: Off / Sometimes (default) / Often = an opening's daily line takes
 *   an unusual reply with probability 0 / 1/3 / 1/2. The draw is deterministic:
 *   mulberry32(fnv1a32(`${date}|${openingId}|unusual`)) draw 1 against the
 *   rate, draw 2 picks the branch. The branch is chosen among those that
 *   reach at least MIN_PATH_YOUR_MOVES of your moves (T-651 rule) when any
 *   does, else among the longest.
 * - GRAFT: `graftUnusual` returns a COPY of the line tree in which the opponent
 *   node of the branch has one more reply (weight 0, so the weighted draws
 *   never pick it by chance; only the plan does) and the punishing line is
 *   added as engine-only nodes and line items. The item keys are the
 *   positions of the punishing line, so they are their own keys (a position
 *   already in the tree makes the graft refuse, never overwrite). The drill
 *   controller, scoring, scheduling and ratings then treat these items like
 *   any other (item reach weight w = 0: the rarest items, hardest difficulty).
 *   A playable move other than the engine's best at a step ends the line there
 *   (the recorded data has no continuation after it).
 * - PLAN: `planUnusualPath` builds the session plan (SAN plies and item keys)
 *   from the root along the main path to the branch, the reply and the
 *   punishing line, cut at the target length.
 */
import { Chess } from 'chess.js'
import type { DailySession, SessionPlan, UnusualSetting } from '../progress/types'
import { fnv1a32, mulberry32, targetLength } from './daily'
import { UNUSUAL_TARGET_TOTAL_MOVES } from './unusual'

/**
 * Branch choice threshold: the T-651 minimum of 5 the punishing lines are
 * built for (unusual.ts UNUSUAL_TARGET_TOTAL_MOVES). T-707 raised the daily
 * minimum to 8 for the book tree only; the unusual branches are unchanged.
 */
const MIN_PATH_YOUR_MOVES = UNUSUAL_TARGET_TOTAL_MOVES
import type { LineItem, LineTree, TreeMove, TreeNode, UnusualBranch } from './types'

/** Share of an opening's daily lines that take an unusual reply, per setting. */
export const UNUSUAL_RATE: Readonly<Record<UnusualSetting, number>> = { off: 0, sometimes: 1 / 3, often: 1 / 2 }

const keyOf = (fen: string): string => fen.split(' ').slice(0, 4).join(' ')

/** The two draws of an opening's unusual stream on a date: whether, and which branch. */
export function unusualDraws(date: string, openingId: string): { whether: number; which: number } {
  const rng = mulberry32(fnv1a32(`${date}|${openingId}|unusual`))
  return { whether: rng(), which: rng() }
}

/** Your moves a branch reaches from the root: those before it plus its punishing steps. */
export function branchYourMoves(b: UnusualBranch): number {
  return b.yourMovesBefore + b.steps.length
}

/** The branch an opening's line takes on `date` under `setting`, or null (no unusual reply today). */
export function chooseUnusualBranch(tree: LineTree, date: string, setting: UnusualSetting): UnusualBranch | null {
  const rate = UNUSUAL_RATE[setting]
  const all = tree.unusual ?? []
  if (!(rate > 0) || all.length === 0) return null
  const { whether, which } = unusualDraws(date, tree.opening.id)
  if (whether >= rate) return null
  const enough = all.filter((b) => branchYourMoves(b) >= MIN_PATH_YOUR_MOVES)
  const longest = Math.max(...all.map(branchYourMoves))
  const pool = enough.length > 0 ? enough : all.filter((b) => branchYourMoves(b) === longest)
  return pool[Math.min(pool.length - 1, Math.floor(which * pool.length))]
}

/** The branch a stored plan refers to, or null (e.g. the tree changed). */
export function branchOfPlan(tree: LineTree, plan: Pick<SessionPlan, 'unusual'>): UnusualBranch | null {
  const u = plan.unusual
  if (!u) return null
  return tree.unusual?.find((b) => b.from === u.from && b.san === u.san) ?? null
}

function uciOf(m: { from: string; to: string; promotion?: string }): string {
  return `${m.from}${m.to}${m.promotion ?? ''}`
}

/**
 * A copy of `tree` with the branch grafted in (see the header); null when it
 * cannot be grafted faithfully (its opponent node is missing, the reply is
 * already a tree move, a position of the punishing line is already a node,
 * or the recorded replies do not lead from step to step).
 */
export function graftUnusual(tree: LineTree, branch: UnusualBranch): LineTree | null {
  const from = tree.nodes[branch.from]
  if (!from || from.yours || from.moves.some((m) => m.san === branch.san)) return null
  const colour = tree.opening.colour
  const opp = colour === 'white' ? 'black' : 'white'
  const fresh: Record<string, TreeNode> = {}
  const items: LineItem[] = []
  const add = (n: TreeNode): boolean => {
    if (n.key in tree.nodes || n.key in fresh) return false
    fresh[n.key] = n
    return true
  }
  const base = () => ({
    inSnapshot: false as const,
    total: 0,
    name: null,
    eco: null,
    candidates: [] as TreeNode['candidates'],
    engineDisagrees: false,
    w: 0,
  })
  try {
    for (let i = 0; i < branch.steps.length; i++) {
      const step = branch.steps[i]
      if (keyOf(step.fen) !== step.key) return null
      const edges: TreeMove[] = []
      let afterMain: { key: string; fen: string } | null = null
      for (const san of step.accepted) {
        const c = new Chess(step.fen)
        const m = c.move(san)
        const to = keyOf(c.fen())
        const isMain = san === step.main
        if (isMain) afterMain = { key: to, fen: c.fen() }
        edges.push({ san: m.san, uci: uciOf(m), games: 0, share: 0, weight: null, accepted: true, main: isMain, to, repeats: false })
        // A playable move other than the best ends the line: its position is a node without moves (or an existing node).
        if (!isMain && !(to in tree.nodes)) {
          add({ ...base(), key: to, fen: c.fen(), line: [...step.line, m.san], sideToMove: opp, yours: false, end: 'no-moves', moves: [], main: null })
        }
      }
      if (!afterMain || edges.length === 0 || edges[0].san !== step.main) return null
      if (
        !add({
          ...base(),
          key: step.key,
          fen: step.fen,
          line: step.line,
          sideToMove: colour,
          yours: true,
          end: null,
          moves: edges,
          main: step.main,
        })
      ) {
        return null
      }
      items.push({
        key: step.key,
        fen: step.fen,
        line: step.line,
        moveNumber: step.moveNumber,
        main: step.main,
        accepted: [...step.accepted],
        engineDisagrees: false,
        w: 0,
        name: null,
        eco: null,
      })
      const next = branch.steps[i + 1]
      let reply: TreeMove[] = []
      if (step.reply && next) {
        const c = new Chess(afterMain.fen)
        const m = c.move(step.reply.san)
        if (keyOf(c.fen()) !== next.key) return null
        reply = [{ san: m.san, uci: uciOf(m), games: 0, share: 0, weight: 1, accepted: null, main: false, to: next.key, repeats: false }]
      }
      if (
        !add({
          ...base(),
          key: afterMain.key,
          fen: afterMain.fen,
          line: [...step.line, step.main],
          sideToMove: opp,
          yours: false,
          end: reply.length > 0 ? null : 'no-moves',
          moves: reply,
          main: null,
        })
      ) {
        return null
      }
    }
  } catch {
    return null // an illegal recorded move: never graft a guess
  }
  const first = branch.steps[0]
  if (!first || first.key !== branch.to) return null
  const reply: TreeMove = { san: branch.san, uci: branch.uci, games: 0, share: 0, weight: 0, accepted: null, main: false, to: branch.to, repeats: false }
  return {
    ...tree,
    nodes: { ...tree.nodes, ...fresh, [from.key]: { ...from, moves: [...from.moves, reply] } },
    items: [...tree.items, ...items],
  }
}

/**
 * The session plan of an unusual line: the main path from the root to the
 * branch, the unusual reply and the punishing line, cut at `target` of your
 * moves. Null when the main path does not lead to the branch (never invent a path).
 */
export function planUnusualPath(tree: LineTree, branch: UnusualBranch, target: number): SessionPlan | null {
  const moves: string[] = []
  const itemKeys: string[] = []
  const prefix = tree.opening.start.length
  const path = branch.line.slice(prefix)
  let key = tree.rootKey
  for (const san of path) {
    const n = tree.nodes[key]
    const edge = n?.moves.find((m) => m.san === san)
    if (!n || !edge || edge.repeats) return null
    if (n.yours) itemKeys.push(n.key)
    moves.push(san)
    key = edge.to
  }
  if (key !== branch.from || itemKeys.length !== branch.yourMovesBefore || itemKeys.length >= target) return null
  moves.push(branch.san)
  for (const step of branch.steps) {
    if (itemKeys.length >= target) break
    itemKeys.push(step.key)
    moves.push(step.main)
    if (step.reply && itemKeys.length < target) moves.push(step.reply.san)
  }
  return { targetLength: target, moves, itemKeys, unusual: { from: branch.from, san: branch.san } }
}

/** The day's unusual plan of an opening (and its grafted tree), or null when it plays a normal line. */
export function planUnusual(
  tree: LineTree,
  date: string,
  setting: UnusualSetting,
): { plan: SessionPlan; tree: LineTree; branch: UnusualBranch } | null {
  const branch = chooseUnusualBranch(tree, date, setting)
  if (!branch) return null
  const plan = planUnusualPath(tree, branch, targetLength(date, tree.opening.id))
  const grafted = plan ? graftUnusual(tree, branch) : null
  return plan && grafted ? { plan, tree: grafted, branch } : null
}

/**
 * A freshly planned session with the unusual replies of `setting` applied: an
 * opening that draws one gets that plan instead of its normal path (same
 * target length). Everything else about the session is unchanged.
 */
export function applyUnusual(
  session: DailySession,
  trees: readonly LineTree[],
  setting: UnusualSetting,
  /** Opening ids whose plan must stay as planned (a pinned line, T-702). */
  keep: ReadonlySet<string> = new Set(),
): DailySession {
  if (setting === 'off') return session
  const plans = { ...session.plans }
  for (const id of session.openings) {
    if (keep.has(id)) continue
    const tree = trees.find((t) => t.opening.id === id)
    const u = tree ? planUnusual(tree, session.date, setting) : null
    if (u) plans[id] = u.plan
  }
  return { ...session, plans }
}

/** The tree a stored plan is drilled on: grafted when the plan takes an unusual reply, else `tree` itself. */
export function treeForPlan(tree: LineTree, plan: Pick<SessionPlan, 'unusual'>): { tree: LineTree; branch: UnusualBranch | null } {
  const branch = branchOfPlan(tree, plan)
  if (!branch) return { tree, branch: null }
  const grafted = graftUnusual(tree, branch)
  return grafted ? { tree: grafted, branch } : { tree, branch: null }
}
