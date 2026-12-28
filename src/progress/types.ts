/**
 * Progress data (docs/milestones/M4-daily-lines.md sections 3, 4 and 8).
 *
 * Everything here is plain JSON-serialisable data kept in ONE versioned
 * document. Dates are LOCAL calendar dates `YYYY-MM-DD`; timestamps are epoch
 * milliseconds. Line items are keyed by their position key (FEN first four
 * fields, see src/repertoire/types.ts).
 */

/** Bump together with a new entry in migrate.ts MIGRATIONS. */
export const CURRENT_SCHEMA_VERSION = 3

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

/** Target length range of a drill, in YOUR moves (M4 section 2). */
export const MIN_TARGET_LENGTH = 5
export const MAX_TARGET_LENGTH = 10

/** The planned path of one opening of a daily session (src/repertoire/daily.ts planPath). */
export interface SessionPlan {
  /** Target length N in your moves, MIN_TARGET_LENGTH..MAX_TARGET_LENGTH. */
  targetLength: number
  /** SAN plies from the tree root along the planned path (opponent replies and your main moves). */
  moves: string[]
  /** Item keys of your decision positions on the path, in order (one per planned move of yours). */
  itemKeys: string[]
  /**
   * T-662 (D56): set when the planned line takes an engine-found unusual
   * opponent reply: the key of the opponent position and the reply's SAN
   * (identifies the tree's `unusual` branch). Optional, so older documents stay valid.
   */
  unusual?: { from: string; san: string }
}

/** How often Daily Lines plays an unusual opponent reply (T-662). */
export type UnusualSetting = 'off' | 'sometimes' | 'often'
export const UNUSUAL_SETTINGS: readonly UnusualSetting[] = ['off', 'sometimes', 'often']
export const DEFAULT_UNUSUAL_SETTING: UnusualSetting = 'sometimes'

/** User settings stored with the progress (T-662). The whole section is optional: absent = defaults. */
export interface ProgressSettings {
  unusualReplies: UnusualSetting
}

/** One judged move of yours in a drill (T-406; for the review screen and the overall rating). */
export interface DrillMoveRecord {
  /** Line item key (position key). */
  itemKey: string
  /** The move you played (SAN). */
  movePlayed: string
  /** The accepted moves of the item (SAN); the main move when none is accepted. */
  expected: string[]
  result: AttemptResult
  /** Item difficulty D of the rating formula (src/repertoire/strength.ts itemDifficulty). */
  difficulty: number
}

/** A finished drill of the session (T-406), in finishing order. */
export interface DrillRecord {
  openingId: string
  /** Attempt index (0 = first try, then practise again). */
  attempt: number
  /** SAN plies shown on the board from the initial position (start moves, replies, your accepted or expected moves). */
  line: string[]
  /** Your judged moves in order. */
  moves: DrillMoveRecord[]
  /** The opening rating before and after this drill (unrounded; equal when the drill had no judged move). */
  ratingBefore: number
  ratingAfter: number
  /** Epoch milliseconds of the drill's end. */
  finishedAt: number
}

/**
 * Your moves of an opening's drill of the day, saved after every move (T-602)
 * so a reload resumes the same position. The opponent's replies are not
 * stored: they follow the session plan and attempt 0's seeded stream, so
 * replaying your moves reproduces the board. Kept after the drill ends, so a
 * finished drill shows its result card again.
 */
export interface DrillProgress {
  moves: DrillProgressMove[]
}

export interface DrillProgressMove {
  /** The move you played (UCI). */
  uci: string
  /** The engine class the judge gave it (null = not evaluated). */
  engineClass: string | null
  /** True once this missed move was taken back and the correct move played (T-609). */
  takenBack?: boolean
}

/** The persisted daily session; created at the first open of the local day (schema v2). */
export interface DailySession {
  /** Local date the session belongs to. */
  date: string
  /** Chosen opening ids, in order. */
  openings: string[]
  /** Per opening id: the planned path (the first try of the day follows it). */
  plans: Record<string, SessionPlan>
  /**
   * Per opening id: number of drills of that opening started on this session
   * (0 or absent = not started). Since T-602 it only marks "started" (1): the
   * day's drill is always attempt 0, so the replies never change.
   */
  attemptCounters: Record<string, number>
  /** Opening ids whose drill is finished. */
  completedOpenings: string[]
  /** True once every opening of the session is finished. */
  completed: boolean
  /** Finished drills of this session (T-406; optional, absent before the first drill ends). */
  drills?: DrillRecord[]
  /** The overall rating before and after its one update at session completion (T-406; absent until then). */
  overallChange?: { before: number; after: number }
  /**
   * Per opening id: your judged moves of the day's drill (T-602; optional, so
   * older documents stay valid without a schema bump).
   */
  drillProgress?: Record<string, DrillProgress>
}

export interface StreakState {
  current: number
  longest: number
  /** Local date of the last completed session, or null. */
  lastCompletedDate: string | null
}

export const GAME_RESULTS = ['win', 'draw', 'loss'] as const
export const TIME_CLASSES = ['bullet', 'blitz', 'rapid', 'daily'] as const
export type GameResult = (typeof GAME_RESULTS)[number]
export type TimeClass = (typeof TIME_CLASSES)[number]

/** Max plies kept per imported game. */
export const MAX_SAN_PLIES = 24
/** Every stored game url starts with this (public Chess.com game links). */
export const GAME_URL_PREFIX = 'https://www.chess.com/'

/** Derived per-game summary (schema v3, D49): no PGN and no opponent name. */
export interface GameSummary {
  /** Public game url, the dedupe key. */
  url: string
  userColor: 'white' | 'black'
  result: GameResult
  timeClass: TimeClass
  /** ISO day YYYY-MM-DD. */
  date: string
  opponentRating: number | null
  /** First plies in SAN, at most MAX_SAN_PLIES. */
  sanPlies: string[]
}

/** Imported Chess.com games (schema v3). Empty state: username '', lastImport '' and no games. */
export interface ImportedGames {
  username: string
  /** ISO timestamp of the last import, '' before any import. */
  lastImport: string
  games: GameSummary[]
}

export function emptyImportedGames(): ImportedGames {
  return { username: '', lastImport: '', games: [] }
}

/** Largest stored deviation loss: best +cap minus after -cap (src/import/realSignal.ts EVAL_CAP_CP = 1000). */
export const MAX_DEVIATION_LOSS_CP = 2000

/**
 * T-701 (D49 T-701 addendum): engine centipawn loss of one deviating move of
 * yours, cached under `positionKey|SAN` so it is never evaluated again.
 */
export interface DeviationLoss {
  /** Whole centipawns, 0..MAX_DEVIATION_LOSS_CP. */
  lossCp: number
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
  importedGames: ImportedGames
  /** T-662: optional (no schema bump; older documents have none and use the defaults). */
  settings?: ProgressSettings
  /**
   * T-701: deviation-loss cache keyed `positionKey|SAN`. Optional (no schema
   * bump, as `settings`): absent = empty; an older app drops it on load, which
   * only means the losses are evaluated again.
   */
  deviationLosses?: Record<string, DeviationLoss>
  /**
   * T-702: the focus line pinned per opening for the next daily session
   * (openingId -> SAN plies from the initial position). Optional, no schema
   * bump; consumed when a session that takes it is planned.
   */
  pinnedLines?: Record<string, string[]>
}

/** Max plies of a pinned line. */
export const MAX_PINNED_PLIES = 80

export function emptyDocument(): ProgressDocument {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    attempts: [],
    items: {},
    ratings: { overall: { rating: START_RATING, attempted: 0 }, openings: {} },
    session: null,
    streak: { current: 0, longest: 0, lastCompletedDate: null },
    importedGames: emptyImportedGames(),
  }
}
