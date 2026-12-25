/**
 * Daily streak (T-409, D47 addendum). A streak is the number of consecutive
 * LOCAL calendar dates on each of which a daily session was completed. It
 * counts today when today's session is done, otherwise it counts up to
 * yesterday (so it is not lost before you have had the chance to play today);
 * a gap of a whole day without a completed session resets it to 0.
 * Several completions on one date count once. Dates are local
 * (strength.ts `localDateString`), so midnight is the device's midnight.
 */
import type { StreakState } from '../progress/types'
import { daysBetween, localDateString } from './strength'

/** The streak after a session was completed on local date `date`. Same-day repeats change nothing. */
export function recordCompletion(streak: StreakState, date: string): StreakState {
  const last = streak.lastCompletedDate
  let current: number
  if (last === null) current = 1
  else {
    const gap = daysBetween(last, date)
    if (gap <= 0) return streak // same day again (or an older date): nothing to add
    current = gap === 1 ? streak.current + 1 : 1
  }
  return { current, longest: Math.max(streak.longest, current), lastCompletedDate: date }
}

/** The streak to show on `today`: the stored run when it ends today or yesterday, else 0. */
export function displayStreak(streak: StreakState, today: string): number {
  const last = streak.lastCompletedDate
  if (last === null) return 0
  const gap = daysBetween(last, today)
  return gap >= 0 && gap <= 1 ? streak.current : 0
}

/** Same as displayStreak with "today" taken from a clock reading. */
export const displayStreakAt = (streak: StreakState, now: Date): number => displayStreak(streak, localDateString(now))
