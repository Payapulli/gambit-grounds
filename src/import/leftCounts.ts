/**
 * userLeft counts for the Daily Lines left-line bonus (T-509, M5 item 6, D49
 * T-509 addendum).
 *
 * For every opening, how many imported games ended their repertoire walk with
 * the USER leaving the repertoire at a position (T-503 outcome `userLeft`,
 * keyed by its positionKey = the position BEFORE the deviating move, the same
 * normalised key as the tree nodes). Other outcomes do not count. A userLeft on
 * the stem (before the tree root) has a key that is not a tree item, so it never
 * reaches a branch and gives no bonus.
 */
import type { GameSummary } from '../progress/types'
import type { LeftCountsByOpening } from '../repertoire/daily'
import type { LineTree } from '../repertoire/types'
import { matchGames } from './match'

/** userLeft counts per opening id and position key; `{}` when there are no games. */
export function userLeftCounts(summaries: readonly GameSummary[], trees: readonly LineTree[]): LeftCountsByOpening {
  if (summaries.length === 0) return {}
  const out: Record<string, Record<string, number>> = {}
  for (const { outcome } of matchGames(summaries, trees).results) {
    if (outcome.kind !== 'userLeft') continue
    const counts = (out[outcome.openingId] ??= {})
    counts[outcome.positionKey] = (counts[outcome.positionKey] ?? 0) + 1
  }
  return out
}
