/**
 * Real-game signal per tree node (T-701, M5b, D49 T-701 addendum).
 *
 * Pure data layer, no UI: from the imported game summaries matched by T-503
 * (match.ts), for every node of each opening tree:
 *   gamesReached, wins/draws/losses, scorePercent, followedCount, deviatedCount,
 *   the engine centipawn loss of your deviating moves (lazily, at most the
 *   DEVIATION_EVAL_LIMIT most recent deviations per node, cached by
 *   `positionKey|SAN` so a cached loss is never evaluated again),
 *   realHealth (own) and the reach-weighted health aggregated up the tree.
 *
 * The engine is injected (`EvaluateFn`): the app passes a Stockfish search at
 * the D44 budget (DEVIATION_ENGINE_BUDGET); unit tests pass a fake.
 *
 * Definitions (normative, D49 T-701 addendum):
 * - REACHED: a game reaches a tree node when the T-503 walk passes through its
 *   position key inside the tree (from the tree root, which is where the stem
 *   or its transposition lands, up to the last in-book position of the
 *   outcome). Transpositions count exactly as match.ts: nodes are looked up by
 *   position key, so every move order reaching a node counts for that node.
 *   A game counts at most once per node.
 * - FOLLOWED / DEVIATED only at YOUR nodes: followed = the walk continued from
 *   the node with your move (a followed edge, or a move into another node of
 *   the same tree, which match.ts keeps in book); deviated = the game's T-503
 *   outcome is userLeft at this node. A game that ends (or hits the ply limit,
 *   or the tree end) at the node is neither. Opponent nodes have gamesReached
 *   and score only.
 * - CENTIPAWN LOSS of a deviating move, your view: best = eval of the position
 *   before your move (side to move = you); after = minus the eval of the
 *   position after it (side to move = opponent); loss = max(0, best - after),
 *   rounded to whole cp. Each eval is first mapped by `cappedCp`: cp clamped
 *   to +-EVAL_CAP_CP, any mate for the side to move = +EVAL_CAP_CP, being
 *   mated (mate <= 0) = -EVAL_CAP_CP. A position after your move with no legal
 *   move is not searched: checkmate = -EVAL_CAP_CP for the opponent, any other
 *   game end (stalemate, draw by rule) = 0. So 0 <= loss <= 2 * EVAL_CAP_CP.
 * - realHealth = 0.5 * followed share + 0.5 * (100 - min(100, avg loss / 2)),
 *   followed share = 100 * followed / (followed + deviated); avg loss = mean
 *   of the cached losses of the node's (at most 3) most recent deviations (0
 *   when it has no deviation). Null when gamesReached < 3 ('not enough
 *   games'), when no game made a move at the node ('no decisions'), or when it
 *   has deviations but none has a cached loss yet ('engine pending').
 *   scorePercent is a stat only, never part of the health.
 * - AGGREGATE health of a node = weighted average of its own realHealth
 *   (weight = its gamesReached, when not null) and the aggregate health of
 *   each distinct child reached by a non-repeating edge (weight = the child's
 *   gamesReached, children with null health excluded); null when nothing
 *   qualifies. Opponent nodes have no own health, so theirs is the
 *   reach-weighted average of their children.
 */
import { Chess } from 'chess.js'
import type { Score } from '../engine/uci'
import { normaliseFen } from '../openings/book'
import type { GameSummary } from '../progress/types'
import type { ProgressStore } from '../progress/store'
import { REPERTOIRE_ENGINE_BUDGET } from '../repertoire/tree'
import type { LineTree } from '../repertoire/types'
import { checkStems, matchGames, readGame, type MatchOutcome } from './match'

/** realHealth needs at least this many games at the node. */
export const REAL_HEALTH_MIN_GAMES = 3
/** Only this many most recent deviations per node are evaluated (and averaged). */
export const DEVIATION_EVAL_LIMIT = 3
/** Evals are clamped to +-this many cp; a mate counts as exactly this. */
export const EVAL_CAP_CP = 1000
/** The search the app must run for EvaluateFn: the D44 top-3 budget (depth 16, 1.5M nodes, MultiPV 3, Clear Hash). */
export const DEVIATION_ENGINE_BUDGET = REPERTOIRE_ENGINE_BUDGET

/**
 * Engine eval of a position, side-to-move view (UCI convention), from a search
 * at DEVIATION_ENGINE_BUDGET (the best line's score). Null = no result (the
 * loss is then not stored and is tried again on a later run).
 */
export type EvaluateFn = (fen: string) => Promise<Score | null>

/** Where deviation losses are kept, keyed by deviationCacheKey. */
export interface DeviationLossCache {
  get(key: string): number | undefined
  set(key: string, lossCp: number): void
}

export function deviationCacheKey(positionKey: string, san: string): string {
  return `${positionKey}|${san}`
}

/** The deviation-loss cache persisted in the progress store (document section `deviationLosses`). */
export function storeDeviationCache(store: ProgressStore): DeviationLossCache {
  return {
    get: (key) => store.getDeviationLosses()[key]?.lossCp,
    set: (key, lossCp) => store.setDeviationLoss(key, { lossCp }),
  }
}

/** One game where you left the repertoire at a node. */
export interface Deviation {
  url: string
  date: string
  /** Your move (SAN). */
  played: string
  /** Full FEN before your move. */
  fen: string
  positionKey: string
  cacheKey: string
}

export interface NodeGameStats {
  key: string
  /** Your move at this node. */
  yours: boolean
  gamesReached: number
  wins: number
  draws: number
  losses: number
  /** 100 * (wins + draws / 2) / gamesReached; null with no games. A stat only, not part of the health. */
  scorePercent: number | null
  /** Your nodes only (0 at opponent nodes). */
  followedCount: number
  deviatedCount: number
  /** Your deviations here, most recent first (date desc, then url desc in numeric order). */
  deviations: Deviation[]
}

/** Per opening id, per tree node key. Every node of every tree is present. */
export type GameStatsByOpening = Record<string, Record<string, NodeGameStats>>

function emptyStats(key: string, yours: boolean): NodeGameStats {
  return { key, yours, gamesReached: 0, wins: 0, draws: 0, losses: 0, scorePercent: null, followedCount: 0, deviatedCount: 0, deviations: [] }
}

/** Index of the last position (fens index) of the walk that is in book, or -1 when the outcome never entered the tree. */
function lastInBookIndex(outcome: MatchOutcome, stemLength: number): number {
  let last: number
  switch (outcome.kind) {
    case 'inBook':
      last = outcome.plies
      break
    case 'treeEnded':
      last = outcome.ply
      break
    case 'userLeft':
    case 'opponentLeft':
      last = outcome.ply - 1
      break
    default:
      return -1
  }
  return last >= stemLength ? last : -1
}

function byRecency(a: Deviation, b: Deviation): number {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1
  return b.url.localeCompare(a.url, 'en', { numeric: true })
}

/** Counts per node from the imported games (pure; no engine). */
export function collectNodeStats(summaries: readonly GameSummary[], trees: readonly LineTree[]): GameStatsByOpening {
  const out: GameStatsByOpening = {}
  for (const tree of trees) {
    const nodes: Record<string, NodeGameStats> = {}
    for (const n of Object.values(tree.nodes)) nodes[n.key] = emptyStats(n.key, n.yours)
    out[tree.opening.id] = nodes
  }
  if (summaries.length === 0) return out
  for (const { summary, outcome } of matchGames(summaries, trees).results) {
    if (outcome.openingId === null) continue
    const tree = trees.find((t) => t.opening.id === outcome.openingId)
    if (!tree) continue
    const stats = out[tree.opening.id]
    const last = lastInBookIndex(outcome, tree.opening.start.length)
    if (last < 0) continue
    const { fens } = readGame(summary.sanPlies)
    const reached = new Set<string>()
    const followed = new Set<string>()
    for (let i = tree.opening.start.length; i <= last; i++) {
      const key = normaliseFen(fens[i])
      if (!tree.nodes[key]) continue
      reached.add(key)
      if (i < last && tree.nodes[key].yours) followed.add(key)
    }
    const deviatedAt = outcome.kind === 'userLeft' && tree.nodes[outcome.positionKey] ? outcome.positionKey : null
    for (const key of reached) {
      const s = stats[key]
      s.gamesReached++
      if (summary.result === 'win') s.wins++
      else if (summary.result === 'draw') s.draws++
      else s.losses++
      if (!s.yours) continue
      if (key === deviatedAt && outcome.kind === 'userLeft') {
        s.deviatedCount++
        s.deviations.push({
          url: summary.url,
          date: summary.date,
          played: outcome.played,
          fen: outcome.fen,
          positionKey: key,
          cacheKey: deviationCacheKey(key, outcome.played),
        })
      } else if (followed.has(key)) s.followedCount++
    }
  }
  for (const nodes of Object.values(out)) {
    for (const s of Object.values(nodes)) {
      s.scorePercent = s.gamesReached === 0 ? null : (100 * (s.wins + s.draws / 2)) / s.gamesReached
      s.deviations.sort(byRecency)
    }
  }
  return out
}

/** The deviations of a node that are evaluated and averaged: the DEVIATION_EVAL_LIMIT most recent. */
export function recentDeviations(stats: NodeGameStats): Deviation[] {
  return stats.deviations.slice(0, DEVIATION_EVAL_LIMIT)
}

/** An eval in cp for the side to move, clamped to +-EVAL_CAP_CP; mate for the side to move = +cap, mated = -cap. */
export function cappedCp(score: Score): number {
  if ('mate' in score) return score.mate > 0 ? EVAL_CAP_CP : -EVAL_CAP_CP
  return Math.max(-EVAL_CAP_CP, Math.min(EVAL_CAP_CP, score.cp))
}

/**
 * Centipawn loss of your move: `before` = eval of the position before it (you
 * to move), `afterOpponent` = eval of the position after it (opponent to
 * move). max(0, cappedCp(before) + cappedCp(afterOpponent)), rounded.
 */
export function moveLossCp(before: Score, afterOpponent: Score): number {
  return Math.max(0, Math.round(cappedCp(before) + cappedCp(afterOpponent)))
}

/**
 * Evaluates, one search at a time, the uncached losses of the most recent
 * deviations of every node and stores them in `cache`. Cached keys are never
 * evaluated again. Within one run the eval of a "before" position is shared.
 * Returns the cache keys newly stored.
 */
export async function evaluateDeviationLosses(stats: GameStatsByOpening, cache: DeviationLossCache, evaluate: EvaluateFn): Promise<string[]> {
  const todo = new Map<string, Deviation>()
  for (const nodes of Object.values(stats)) {
    for (const s of Object.values(nodes)) {
      for (const d of recentDeviations(s)) {
        if (cache.get(d.cacheKey) === undefined && !todo.has(d.cacheKey)) todo.set(d.cacheKey, d)
      }
    }
  }
  const beforeEvals = new Map<string, Score | null>()
  const stored: string[] = []
  for (const [key, d] of todo) {
    const c = new Chess(d.fen)
    try {
      c.move(d.played)
    } catch {
      continue // cannot happen for a matched game; never guess a loss
    }
    let afterOpponent: Score | null
    if (c.isCheckmate()) afterOpponent = { mate: 0 }
    else if (c.isGameOver()) afterOpponent = { cp: 0 }
    else afterOpponent = await evaluate(c.fen())
    if (afterOpponent === null) continue
    if (!beforeEvals.has(d.positionKey)) beforeEvals.set(d.positionKey, await evaluate(d.fen))
    const before = beforeEvals.get(d.positionKey) ?? null
    if (before === null) continue
    cache.set(key, moveLossCp(before, afterOpponent))
    stored.push(key)
  }
  return stored
}

export type OwnHealthReason = 'not enough games' | 'no decisions' | 'engine pending' | 'opponent move'

/** What realHealth reads from a node. */
export interface HealthInput {
  yours: boolean
  gamesReached: number
  followedCount: number
  deviatedCount: number
  /** Mean cached loss of the most recent deviations; null when none is cached (or none exists). */
  avgDeviationLossCp: number | null
}

/** Why realHealth is null for this node, or null when it has a value. */
export function ownHealthReason(n: HealthInput): OwnHealthReason | null {
  if (!n.yours) return 'opponent move'
  if (n.gamesReached < REAL_HEALTH_MIN_GAMES) return 'not enough games'
  if (n.followedCount + n.deviatedCount === 0) return 'no decisions'
  if (n.deviatedCount > 0 && n.avgDeviationLossCp === null) return 'engine pending'
  return null
}

/** Own health of a node, 0..100, or null (see ownHealthReason). Score percent is not part of it. */
export function realHealth(n: HealthInput): number | null {
  if (ownHealthReason(n) !== null) return null
  const followedShare = (100 * n.followedCount) / (n.followedCount + n.deviatedCount)
  const loss = n.deviatedCount === 0 ? 0 : (n.avgDeviationLossCp as number)
  return 0.5 * followedShare + 0.5 * (100 - Math.min(100, loss / 2))
}

/**
 * Health aggregated up one tree: own health (weight gamesReached) plus the
 * aggregate of each distinct child over non-repeating edges (weight = the
 * child's gamesReached), nulls excluded. Children are visited depth first; an
 * edge back into a node still being computed is skipped (cycle guard).
 */
export function aggregateHealth(tree: LineTree, own: Readonly<Record<string, { gamesReached: number; ownHealth: number | null }>>): Record<string, number | null> {
  const memo: Record<string, number | null> = {}
  const onStack = new Set<string>()
  const visit = (key: string): number | null => {
    if (key in memo) return memo[key]
    onStack.add(key)
    let sum = 0
    let weight = 0
    const self = own[key]
    if (self && self.ownHealth !== null && self.gamesReached > 0) {
      sum += self.ownHealth * self.gamesReached
      weight += self.gamesReached
    }
    const seen = new Set<string>()
    for (const m of tree.nodes[key]?.moves ?? []) {
      if (m.repeats || seen.has(m.to) || onStack.has(m.to) || !tree.nodes[m.to]) continue
      seen.add(m.to)
      const h = visit(m.to)
      const w = own[m.to]?.gamesReached ?? 0
      if (h === null || w <= 0) continue
      sum += h * w
      weight += w
    }
    onStack.delete(key)
    memo[key] = weight > 0 ? sum / weight : null
    return memo[key]
  }
  for (const key of Object.keys(tree.nodes)) visit(key)
  return memo
}

/** Everything T-702/T-703 need for one node. */
export interface NodeSignal extends NodeGameStats {
  /** Cached losses of the most recent deviations (at most DEVIATION_EVAL_LIMIT), most recent first; null = not evaluated yet. */
  recentLossesCp: (number | null)[]
  avgDeviationLossCp: number | null
  /** realHealth of the node itself. */
  ownHealth: number | null
  ownHealthReason: OwnHealthReason | null
  /** Aggregated health (the colour): own and children, reach-weighted. */
  health: number | null
}

export type SignalByOpening = Record<string, Record<string, NodeSignal>>

/** Combines the counts with the cached losses (no engine) and aggregates the health up each tree. */
export function realGameSignal(summaries: readonly GameSummary[], trees: readonly LineTree[], cache: DeviationLossCache): SignalByOpening {
  const stats = collectNodeStats(summaries, trees)
  const out: SignalByOpening = {}
  for (const tree of trees) {
    const nodes: Record<string, NodeSignal> = {}
    for (const s of Object.values(stats[tree.opening.id])) {
      const recentLossesCp = recentDeviations(s).map((d) => cache.get(d.cacheKey) ?? null)
      const known = recentLossesCp.filter((x): x is number => x !== null)
      const avgDeviationLossCp = known.length === 0 ? null : known.reduce((a, b) => a + b, 0) / known.length
      const input: HealthInput = { ...s, avgDeviationLossCp }
      nodes[s.key] = { ...s, recentLossesCp, avgDeviationLossCp, ownHealth: realHealth(input), ownHealthReason: ownHealthReason(input), health: null }
    }
    const agg = aggregateHealth(tree, nodes)
    for (const n of Object.values(nodes)) n.health = agg[n.key] ?? null
    out[tree.opening.id] = nodes
  }
  return out
}

/** App entry point: evaluate the missing losses (cached in the store), then compute the signal. */
export async function computeRealGameSignal(store: ProgressStore, trees: readonly LineTree[], evaluate: EvaluateFn): Promise<SignalByOpening> {
  const games = store.getImportedGames().games
  // Matching needs the full tree set (checkStems); with a partial one there is no signal rather than a throw.
  try {
    checkStems(trees)
  } catch {
    return {}
  }
  const base = storeDeviationCache(store)
  const pending = new Map<string, number>()
  const cache: DeviationLossCache = {
    get: (key) => pending.get(key) ?? base.get(key),
    set: (key, lossCp) => void pending.set(key, lossCp),
  }
  await evaluateDeviationLosses(collectNodeStats(games, trees), cache, evaluate)
  // one store write for the whole batch
  if (pending.size > 0) store.transaction(() => pending.forEach((lossCp, key) => base.set(key, lossCp)))
  return realGameSignal(games, trees, cache)
}
