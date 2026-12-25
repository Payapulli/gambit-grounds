import type { Attempt, DailySession, ItemState, RatingState, Ratings, StreakState } from './types'

/** Outcome of importProgress: stored data is unchanged unless ok is true. */
export type ImportResult = { ok: true } | { ok: false; error: string }

/**
 * Where progress lives. Implementations: LocalStorageProgressStore (browser)
 * and InMemoryProgressStore (tests). All reads return copies; mutating a
 * returned value never changes the store.
 */
export interface ProgressStore {
  // attempts
  addAttempt(attempt: Attempt): void
  /** All attempts in insertion order, optionally for one opening. */
  getAttempts(openingId?: string): Attempt[]

  // per-item scheduling state
  getItemState(openingId: string, itemKey: string): ItemState | undefined
  getItemStates(openingId: string): Record<string, ItemState>
  setItemState(openingId: string, itemKey: string, state: ItemState): void

  // ratings
  getRatings(): Ratings
  setOpeningRating(openingId: string, state: RatingState): void
  setOverallRating(state: RatingState): void

  // daily session
  getSession(): DailySession | null
  setSession(session: DailySession | null): void

  // streak
  getStreak(): StreakState
  setStreak(streak: StreakState): void

  /** The whole document as JSON text. */
  exportProgress(): string
  /** Validates then replaces everything; on bad input returns a readable error and changes nothing. */
  importProgress(json: string): ImportResult
  /**
   * Deletes ALL progress, but only when `confirm` is exactly `true` (no
   * default). Returns whether anything was cleared.
   */
  clearProgress(confirm: boolean): boolean
}
