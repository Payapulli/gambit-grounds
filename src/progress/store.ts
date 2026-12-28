import type { Attempt, DailySession, DeviationLoss, GameSummary, ImportedGames, ItemState, ProgressSettings, RatingState, Ratings, StreakState } from './types'

/** Outcome of importProgress: stored data is unchanged unless ok is true. */
export type ImportResult = { ok: true } | { ok: false; error: string }

/** Saved progress that could not be read (invalid JSON, wrong shape, newer version). */
export interface CorruptionInfo {
  /** Readable reason. */
  reason: string
  /** The exact saved text, also kept in storage under `backupKey` (when storage allowed it). */
  raw: string
  backupKey: string
}

export interface StoreHealth {
  /** Non-null when the saved data was unreadable at load: the app runs on an empty in-memory document and writes nothing until Reset or Import. */
  corruption: CorruptionInfo | null
  /** True while the latest write to storage failed (e.g. storage full); the in-memory session continues. */
  writeFailed: boolean
}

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

  // settings (T-662; optional section of the document, defaults when absent)
  getSettings(): ProgressSettings
  setSettings(settings: ProgressSettings): void

  // imported games (schema v3)
  getImportedGames(): ImportedGames
  /**
   * Adds the summaries whose url is not stored yet (also deduplicated within the batch) and records
   * `username` and `lastImport` (ISO). Throws, changing nothing, when a summary is malformed.
   */
  mergeImportedGames(username: string, batch: GameSummary[], lastImport: string): { added: number; duplicate: number }
  /** Removes the imported games section and the deviation-loss cache derived from it; repertoire progress is untouched. */
  clearImportedGames(): void

  // deviation-loss cache (T-701; optional section, empty when absent)
  /** Cached engine losses of your deviating moves, keyed `positionKey|SAN`. */
  getDeviationLosses(): Record<string, DeviationLoss>
  /** Stores one loss (throws, changing nothing, on a malformed key or value). */
  setDeviationLoss(key: string, loss: DeviationLoss): void

  // pinned focus lines (T-702; optional section, empty when absent)
  /** Openings with a line pinned for the next daily session: openingId -> SAN plies from the initial position. */
  getPinnedLines(): Record<string, string[]>
  /** Pins `line` for the opening (replacing any pin), or removes the pin when `line` is null. Throws on a malformed line. */
  setPinnedLine(openingId: string, line: readonly string[] | null): void

  getHealth(): StoreHealth
  subscribeHealth(listener: () => void): () => void
  /** The unreadable saved text when getHealth().corruption is set, else null. */
  getCorruptRaw(): string | null
  /** Runs `fn` with all its changes persisted in one write; restores memory and writes nothing if `fn` throws. */
  transaction<T>(fn: () => T): T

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
