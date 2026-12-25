/**
 * Progress data (docs/milestones/M4-daily-lines.md sections 3, 4 and 8).
 *
 * Everything here is plain JSON-serialisable data kept in ONE versioned
 * document. Dates are LOCAL calendar dates `YYYY-MM-DD`; timestamps are epoch
 * milliseconds. Line items are keyed by their position key (FEN first four
 * fields, see src/repertoire/types.ts).
 */

/** Bump together with a new entry in migrate.ts MIGRATIONS. */
export const CURRENT_SCHEMA_VERSION = 1

/** correct = accepted move; playable = fine but not your line; mistake = engine-classified error. */
export type AttemptResult = 'correct' | 'playable' | 'mistake'

export const ATTEMPT_RESULTS: readonly AttemptResult[] = ['correct', 'playable', 'mistake']

/** Leitner box range. */
export const MIN_BOX = 1
export const MAX_BOX = 5

/** Ratings are shown rounded and never below this (M4 section 4). */
export const MIN_RATING = 100
export const START_RATING = 1000

export interface Attempt {
  openingId: string
  /** Line item key (position key). */
  itemKey: string
  /** The move you played (SAN). */
  movePlayed: string
  /** The accepted moves of the line item (SAN). */
  expected: string[]
  result: AttemptResult
  /** Epoch milliseconds. */
  timestamp: number
}

/** Scheduling state of one line item; items never attempted have no state. */
export interface ItemState {
  /** Leitner box, MIN_BOX..MAX_BOX. */
  box: number
  /** Local date of the last attempt. */
  lastSeen: string
  /** Local date the item is next due. */
  nextDue: string
}

/** An Elo-style rating plus how many items have been attempted under it. */
export interface RatingState {
  /** >= MIN_RATING. */
  rating: number
  /** Attempted-item count (drives the K factor). */
  attempted: number
}

export interface Ratings {
  overall: RatingState
  /** Per opening id. */
  openings: Record<string, RatingState>
}

/** The persisted daily session; created at the first open of the local day. */
export interface DailySession {
  /** Local date the session belongs to. */
  date: string
  /** Chosen opening ids, in order. */
  openings: string[]
  /** Per opening id: the chosen path, as the item keys of your decision positions in order. */
  paths: Record<string, string[]>
  /** Number of drills started today (seeds the opponent PRNG, so "practise again" differs). */
  attemptCounter: number
  /** Opening ids whose drill is finished today. */
  completedOpenings: string[]
  /** True once every opening of the session is finished. */
  completed: boolean
}

export interface StreakState {
  current: number
  longest: number
  /** Local date of the last completed session, or null. */
  lastCompletedDate: string | null
}

/** The whole persisted document. */
export interface ProgressDocument {
  schemaVersion: number
  attempts: Attempt[]
  /** openingId -> itemKey -> state. */
  items: Record<string, Record<string, ItemState>>
  ratings: Ratings
  session: DailySession | null
  streak: StreakState
}

export function emptyDocument(): ProgressDocument {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    attempts: [],
    items: {},
    ratings: { overall: { rating: START_RATING, attempted: 0 }, openings: {} },
    session: null,
    streak: { current: 0, longest: 0, lastCompletedDate: null },
  }
}
