/**
 * Leak finder ranking (T-703). Pure: ranks the M5 gaps by
 * timesFaced x (1 - how prepared you are), where "prepared" is the reply
 * coverage of the gap's opening (0 when unknown, so an unknown opening ranks
 * as fully unprepared). Gaps you never faced (games 0) are not leaks yet.
 */
import { compareGaps, type Gap } from './gaps'

export const LEAK_COUNT = 5

export interface Leak {
  gap: Gap
  /** games x (1 - coverage), 0..games. */
  weight: number
}

/** Coverage per opening id (null or missing = unknown = 0). */
export type CoverageByOpening = Readonly<Record<string, number | null | undefined>>

export function leakWeight(gap: Gap, coverage: CoverageByOpening): number {
  const c = gap.openingId ? (coverage[gap.openingId] ?? 0) : 0
  return gap.games * (1 - Math.min(1, Math.max(0, c)))
}

/** The top `count` leaks: weight desc, then the existing gap order (compareGaps). */
export function rankLeaks(gaps: readonly Gap[], coverage: CoverageByOpening, count: number = LEAK_COUNT): Leak[] {
  return gaps
    .filter((g) => g.games > 0)
    .map((gap) => ({ gap, weight: leakWeight(gap, coverage) }))
    .sort((a, b) => b.weight - a.weight || compareGaps(a.gap, b.gap))
    .slice(0, count)
}

/** True when `gap`'s line is the pinned focus line of its opening. */
export function isPinned(pins: Readonly<Record<string, readonly string[]>>, gap: Gap): boolean {
  return !!gap.openingId && pins[gap.openingId]?.join(' ') === gap.moves.join(' ')
}

/**
 * Pins (or unpins) the gap's line for the next daily session. One pin per
 * opening (T-602): pinning another leak of the same opening replaces the
 * first, whose card then shows the pin button again. No-op without an opening.
 */
export function setLeakPin(store: { setPinnedLine(openingId: string, line: readonly string[] | null): void }, gap: Gap, on: boolean): void {
  if (gap.openingId) store.setPinnedLine(gap.openingId, on ? gap.moves : null)
}

/** Whole-number coverage for the header, or null when unknown. */
export function coverageScore(overall: number | null): number | null {
  return overall === null ? null : Math.round(overall * 100)
}
