/**
 * Today's daily session through a ProgressStore (M4 section 2, D47 T-405
 * addendum). The clock is injectable; "today" is the LOCAL date of the clock
 * (strength.ts `localDateString`).
 *
 * - The session is planned and persisted at the first open of the local day;
 *   later opens that day return the STORED session, even when progress changed.
 * - A new local date gets a new session, EXCEPT a session that was started
 *   (some drill begun) but not finished and whose date is the day before
 *   today: it keeps its stored date until finished (midnight during a
 *   session). An unstarted session of an earlier date, or an unfinished one
 *   two or more days old, is replaced by today's.
 * - A new session's paths use the left-line bonus (T-509) from the userLeft
 *   counts of the imported games stored at planning time (storedLeftCounts).
 */
import { userLeftCounts } from '../import/leftCounts'
import { checkStems } from '../import/match'
import type { ProgressStore } from '../progress/store'
import type { DailySession, ItemState } from '../progress/types'
import { planSession, type LeftCountsByOpening, type ProgressSnapshot } from './daily'
import { daysBetween, localDateString } from './strength'
import { applyUnusual } from './unusualDrill'
import type { LineTree } from './types'

/** Returns "now"; inject a fixed one in tests. */
export type Clock = () => Date

export const systemClock: Clock = () => new Date()

/** Item states of every opening of `trees`, read from the store. */
export function progressSnapshot(store: ProgressStore, trees: readonly LineTree[]): ProgressSnapshot {
  const out: Record<string, Record<string, ItemState>> = {}
  for (const t of trees) out[t.opening.id] = store.getItemStates(t.opening.id)
  return out
}

/**
 * userLeft counts of the stored imported games for the left-line bonus
 * (T-509). `{}` (no bonus) when no games are stored, or when `trees` is not the
 * full set of matched openings (matching needs the Vienna, Caro-Kann and King's
 * Indian trees; checkStems), so the daily session never fails because of it.
 */
export function storedLeftCounts(store: ProgressStore, trees: readonly LineTree[]): LeftCountsByOpening {
  const games = store.getImportedGames().games
  if (games.length === 0) return {}
  try {
    checkStems(trees)
  } catch {
    return {}
  }
  return userLeftCounts(games, trees)
}

/** True when any drill of the session has been started. */
export function sessionStarted(s: DailySession): boolean {
  return Object.values(s.attemptCounters).some((n) => n > 0)
}

/** The session to use now: the stored one when it still applies (see header), else a new persisted one. */
export function getOrCreateDailySession(
  store: ProgressStore,
  trees: readonly LineTree[],
  clock: Clock = systemClock,
): DailySession {
  const today = localDateString(clock())
  const stored = store.getSession()
  if (stored) {
    if (stored.date === today) return stored
    if (!stored.completed && sessionStarted(stored) && daysBetween(stored.date, today) === 1) return stored
  }
  const pins = store.getPinnedLines()
  const known = new Set(trees.map((t) => t.opening.id))
  const usable = Object.fromEntries(Object.entries(pins).filter(([id]) => known.has(id)))
  const fresh = applyUnusual(
    planSession(trees, progressSnapshot(store, trees), today, storedLeftCounts(store, trees), usable),
    trees,
    store.getSettings().unusualReplies,
    new Set(Object.keys(usable)),
  )
  store.transaction(() => {
    store.setSession(fresh)
    for (const id of Object.keys(usable)) store.setPinnedLine(id, null)
  })
  return fresh
}

function storedSession(store: ProgressStore, openingId: string): DailySession {
  const s = store.getSession()
  if (!s) throw new Error('no daily session stored')
  if (!s.openings.includes(openingId)) throw new Error(`opening ${openingId} is not in the session of ${s.date}`)
  return s
}

/**
 * Starts (marks as started) the day's drill of `openingId`. The attempt index
 * is ALWAYS 0 (T-602, D50): the line and the opponent's replies of the day
 * are the session plan's and never re-rolled, so a reload or restart repeats
 * them. The counter only records "started" (1) and is not incremented again.
 */
export function startDrill(store: ProgressStore, openingId: string): number {
  const s = storedSession(store, openingId)
  if ((s.attemptCounters[openingId] ?? 0) < 1) {
    s.attemptCounters[openingId] = 1
    store.setSession(s)
  }
  return 0
}

/** Saves your judged moves of the opening's drill (T-602), replacing the stored list. */
export function saveDrillProgress(store: ProgressStore, openingId: string, moves: { uci: string; engineClass: string | null; takenBack?: boolean }[]): void {
  const s = storedSession(store, openingId)
  s.drillProgress = { ...(s.drillProgress ?? {}), [openingId]: { moves: moves.map((m) => ({ ...m })) } }
  store.setSession(s)
}

/** Marks the opening's drill finished; the session is completed when every opening is. */
export function finishDrill(store: ProgressStore, openingId: string): DailySession {
  const s = storedSession(store, openingId)
  if (!s.completedOpenings.includes(openingId)) s.completedOpenings.push(openingId)
  s.completed = s.openings.every((id) => s.completedOpenings.includes(id))
  store.setSession(s)
  return s
}
