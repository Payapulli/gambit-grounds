/**
 * Game session: the game loop between the user, the bot and the coach (T-107).
 * Pure TypeScript (no React); the UI subscribes to changes and calls methods.
 *
 * What it does whenever there is work. The work runs in "lanes" (T-215):
 * with a separate bot engine (`createBotEngine`, which the app uses) there
 * are two lanes that run at the same time, each with its own engine (its own
 * Stockfish worker): the analysis lane does 1 and 3, the bot lane does 2, so
 * the bot reply never waits for feedback or advance analysis. Without
 * `createBotEngine` one lane does 1, 2, 3 in this order on one engine. Each
 * lane runs one task at a time.
 * 1. Feedback for every user move that has none yet: book lookup; for a move
 *    that stays in book the feedback comes from the book data alone,
 *    otherwise the positions before and after the move are analysed and
 *    passed to moveFeedback (src/coach/feedback.ts). Only for an off-plan
 *    move more than 30 cp below the best move (feedback.ts `needsTopMoves`)
 *    one more search runs: a MultiPV search of the position before the move,
 *    for the plan tag's top-3 safety rule (T-212, src/coach/plan.ts).
 * 2. If the game is at its latest position, not over, and it is the bot's
 *    turn: the bot moves. In a book position it plays a book move; otherwise
 *    the engine at the chosen ELO. (Test mode: a scripted list, see
 *    testMode.ts.)
 * 3. If it is the user's turn: analyse the current position in advance, so
 *    the feedback for the next user move only needs one more search.
 * 4. Top-3 engine lines (T-222, only with `topLines: true`, which the app
 *    passes): a MultiPV 3 search of the SHOWN position at TOP_LINES_BUDGET,
 *    cached by FEN, when a move may be played there (`canMoveAt`: in bot
 *    mode the user's turn, in manual mode either side) and the bot is not to
 *    move at the live end. It runs on the analysis lane, LAST: only when
 *    there is no feedback, (one-lane) bot move or advance analysis to do, so
 *    it never runs before them. When such work appears while a top-3 search
 *    is running (a user move, a bot reply, a view change to another
 *    position), the search is stopped at once (`preemptLines`, engine
 *    `cancel()` = UCI `stop`, measured about 20 ms in the browser) and the
 *    loop goes on with that work; the partial search is thrown away and a
 *    later request searches again from scratch (Clear Hash, node/depth
 *    budget: the same result). The bot lane is never used for it. A result
 *    is applied only if its epoch is still current and its position is still
 *    the one wanted (shown), so results of a discarded line or another
 *    position are ignored (D42/D43 epoch rule). See docs/DECISIONS.md D44.
 *
 * Staleness: every undo / resign / new game / branch bumps `epoch` and
 * cancels the engines (a jump only changes the view; work goes on). Every
 * await is followed by an epoch check, so a bot move, feedback or analysis
 * requested for an earlier state is never applied. Analyses are cached by FEN
 * (an analysis of a position does not go stale; the eval bar reads them by
 * the FEN of the shown position); a failed analysis is not cached, so a later
 * request analyses the position again. Feedback is cached under a key made of
 * everything it is computed from (ply, position before, previous move, move),
 * so a cached entry is never shown for a different move; entries for moves
 * that are no longer in the history are dropped.
 *
 * Branching (T-217, D42): while an earlier position is shown, a move by a
 * side the user may move there (`canMoveAt`) truncates every later move and
 * continues the game from there (like undo + move). It bumps the epoch, so a
 * bot reply, feedback or analysis of the discarded line that arrives later is
 * dropped; the view follows the new move to the live end.
 *
 * Engine failures (T-202): a worker crash, load failure or watchdog timeout
 * shows an engine error, drops the failed engine (of that lane) and retries
 * with a fresh one (ENGINE_RETRY_DELAYS_MS, then on the next user action).
 * The error is cleared as soon as an engine request of that lane succeeds,
 * or (T-215) when the lane has no engine work left, e.g. after an undo to a
 * position whose analyses and feedback are all cached: nothing is then
 * restarting, and the next request creates a fresh engine. New game is not
 * needed. `engineRecovery()` tells the UI whether a restart is under way or
 * the automatic retries are used up (the next user action retries).
 *
 * Undo (T-103 follow-up): takes back the user's last move and the bot's
 * reply to it, so it is the user's turn again. While an earlier position is
 * shown it still acts on the live end of the game, and the view goes to the
 * new end (D42). Resign resigns for the user's colour.
 *
 * Manual mode (T-218, D43): with bot replies switched off (`setBotReplies`)
 * the user plays both sides and the coach stays on: feedback is computed for
 * every move of either side, the live position is analysed in advance
 * whichever side is to move, branching works for either side, undo takes
 * back one ply and resign resigns for the side to move. The bot never moves.
 * Switching the bot off or on bumps the epoch (like undo), so a bot search
 * or delayed reply that is in flight when the bot is switched off is never
 * applied. Switching it on makes the bot move if it is the bot's colour's
 * turn at the live end, else it waits for the user. This is different from
 * `?testBot=off` (two players, no coach), which is unchanged.
 */
import { Game, type Color, type MoveInput, type MoveRecord, type PromotionPiece } from '../chess/game'
import { isCancelled, isEngineFailure, type Analysis, type AnalyseOptions, type BotMove, type Budget } from '../engine/engine'
import { clampElo, DEFAULT_BOT_ELO, FALLBACK_ELO_RANGE, resolveEloRange, type EloRange } from '../engine/strength'
import { viennaBook, type OpeningBook } from '../openings/book'
import { explorerBook, theoryNote, type ExplorerBook, type TheoryMove } from '../openings/explorer'
import { bookInfoFromReport, resolveScore, type BookInfo, type Eval } from './classify'
import { bookFeedback, moveFeedback, needsTopMoves, openingLabel, type FeedbackInput, type MoveFeedback } from './feedback'
import { OFF_PLAN_TOP_N } from './plan'
import { withPreferredBook } from '../repertoire/preferredNote'
import type { BotMode } from './testMode'
import { TOP_LINES_COUNT, topLinesResult, type TopLinesResult } from './topLines'

/** The engine operations the session needs (src/engine/engine.ts `Engine`). */
export interface CoachEngine {
  /** `options.multiPv` is only used for the plan tag's top-3 check (fakes may ignore it). */
  analyse(fen: string, budget?: Budget, options?: AnalyseOptions): Promise<Analysis>
  botMove(fen: string, elo: number, budget?: Budget): Promise<BotMove>
  cancel(): void
  /** Cancel only this request, if it is still running or queued (optional: fakes may omit it; T-222). */
  cancelRequest?(request: Promise<unknown>): boolean
  newGame(): void
  dispose(): void
  /** Resolves after the UCI handshake (optional: fakes may omit it). */
  whenReady?(): Promise<void>
  /** UCI_Elo range reported by the engine's handshake, or null (optional). */
  eloRange?(): EloRange | null
  /** The engine's `id name` from the handshake, or null (optional; T-302). */
  engineName?(): string | null
}

/**
 * Search limit for every analysis used for move classification (T-202): the
 * one setting, documented in docs/ARCHITECTURE.md ("Analysis limit").
 * Depth-limited (`go depth 18`), so a label does not depend on machine speed
 * or load, with a wall-clock cap (`movetime 1500`) so the UI stays
 * responsive; if the cap stops a search early the Analysis carries
 * `targetDepth` and its shallower `depth` (src/engine/engine.ts).
 */
export const ANALYSIS_BUDGET: Budget = { depth: 18, maxTimeMs: 1500 }
/** The bot's move search (strength-limited; not used for labels). */
export const BOT_BUDGET: Budget = { movetimeMs: 700 }
/**
 * Top-3 engine lines (T-222, docs/DECISIONS.md D44): MultiPV 3 (TOP_LINES_COUNT)
 * to depth 16, capped at 1.5 million nodes, no time limit, with Clear Hash
 * before the search (as every analysis, D20). Both limits count work, not
 * time, so the same position gives the same lines on any machine and load.
 * Measured in Chromium: depth 16 took 0.24 to 1.0 s (at most about 1.0
 * million nodes) on 12 opening/middlegame positions; the node cap bounds a
 * slow position at about 1.5 s. Not used for labels.
 */
export const TOP_LINES_BUDGET: Budget = { depth: 16, nodes: 1_500_000 }
/**
 * Pause before a book reply in the app (T-215, D21): the same as the bot's
 * search time (BOT_BUDGET), so replies take about as long in book as out of
 * book. The session default is 0 (no pause); the app passes this value.
 */
export const BOOK_REPLY_DELAY_MS = 700

/**
 * After an engine failure (worker crash, load failure, watchdog timeout) the
 * session retries with a fresh engine after these delays (ms), one per
 * attempt. After the last one it waits for the next user action (move, undo,
 * view change, new game), which retries at once.
 */
export const ENGINE_RETRY_DELAYS_MS: readonly number[] = [500, 1000, 2000, 4000]

export type FeedbackState =
  | { state: 'pending' }
  | { state: 'ready'; feedback: MoveFeedback }
  | { state: 'error'; message: string }

export type BotStatus =
  | { kind: 'off' }
  | { kind: 'manual' }
  | { kind: 'your-move' }
  | { kind: 'thinking' }
  | { kind: 'viewing' }
  | { kind: 'game-over' }
  | { kind: 'script-finished' }
  | { kind: 'error'; message: string }

/**
 * Pick a theory move weighted by games played; `r` is in [0, 1). Deterministic
 * for a given `r`, so a seeded rng gives a reproducible reply. Moves are
 * ordered most played first.
 */
export function pickTheoryMove(moves: readonly TheoryMove[], r: number): string {
  const total = moves.reduce((s, m) => s + m.games, 0)
  let x = Math.min(Math.max(r, 0), 0.999999999) * total
  for (const m of moves) {
    if (x < m.games) return m.san
    x -= m.games
  }
  return moves[0].san
}

export type BookStatus = { kind: 'start' } | { kind: 'book'; name: string } | { kind: 'none' }

export interface SessionOptions {
  /** Engine for analyses (and, without `createBotEngine`, for bot moves too). */
  createEngine: () => CoachEngine
  /**
   * Separate engine for bot moves (T-215). When given, bot moves run on their
   * own engine at the same time as feedback and advance analysis, so the bot
   * reply never waits for an analysis. The app passes it; without it one
   * engine does everything in turn.
   */
  createBotEngine?: () => CoachEngine
  mode?: BotMode
  book?: OpeningBook
  /** Explorer snapshot used for theory frequencies and deeper bot book replies (default: the bundled one). */
  explorer?: ExplorerBook
  /** Random source for choosing among book moves (0 <= x < 1). */
  rng?: () => number
  sleep?: (ms: number) => Promise<void>
  analysisBudget?: Budget
  botBudget?: Budget
  elo?: number
  /** Delays before automatic retries after an engine failure (default ENGINE_RETRY_DELAYS_MS). */
  retryDelaysMs?: readonly number[]
  /** Pause before the bot plays a book move (default 0; the app uses BOOK_REPLY_DELAY_MS). */
  bookReplyDelayMs?: number
  /** Whether the bot replies (default true). False starts in manual mode (T-218). */
  botReplies?: boolean
  /** Run top-3 engine line searches (T-222; default false, the app passes true). */
  topLines?: boolean
  /** Analysis switch (T-302; default true): with false no top-3 search is started. */
  analysisOn?: boolean
  /** Budget of the top-3 search (default TOP_LINES_BUDGET). */
  topLinesBudget?: Budget
}

/** Top-3 lines status of a position (T-222). */
export type TopLinesState = 'ready' | 'searching' | 'none'

/** Thrown inside the loop when the state changed during an await. */
class StaleError extends Error {
  constructor() {
    super('stale')
  }
}

/**
 * Feedback cache key (T-217): everything the feedback of a move is computed
 * from (its ply, the position before it, the previous move and the move
 * itself), so an entry can never describe a different move of another line.
 */
function moveKey(ply: number, m: MoveRecord, previous: MoveRecord | undefined): string {
  return `${ply}|${m.before}|${previous?.lan ?? '-'}|${m.lan}`
}

/** Feedback key of the move at `ply` (1-based) in `moves`. */
function keyAt(moves: readonly MoveRecord[], ply: number): string {
  return moveKey(ply, moves[ply - 1], ply >= 2 ? moves[ply - 2] : undefined)
}

function uciToInput(uci: string): MoveInput {
  const input: MoveInput = { from: uci.slice(0, 2), to: uci.slice(2, 4) }
  if (uci.length > 4) input.promotion = uci[4] as PromotionPiece
  return input
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

type Task = (epoch: number) => Promise<boolean>

/**
 * One worker loop with its own engine (T-215). `main` does everything (one
 * engine); `analysis` + `bot` split the work over two engines.
 */
interface Lane {
  readonly id: 'main' | 'analysis' | 'bot'
  readonly create: () => CoachEngine
  engine: CoachEngine | null
  /** Epoch of the running loop, or -1 when the lane is idle. */
  runningEpoch: number
  /** Automatic retries since the lane's last successful engine request. */
  retries: number
  /** A recoverable engine failure of this lane, shown until it is over. */
  error: string | null
  /** Loops of this lane currently waiting for a retry delay. */
  retryWaits: number
  /**
   * The top-3 search this lane is running (T-222), else null. A token per
   * search: only that search's own task clears it, invalidate() drops it, and
   * pre-emption acts only on a token of the current epoch, so a search of an
   * old epoch can never cancel or un-mark the new epoch's work.
   */
  lines: LinesSearch | null
}

/** One running top-3 search (T-222). */
interface LinesSearch {
  readonly fen: string
  readonly epoch: number
  readonly engine: CoachEngine
  /** The engine request, used to cancel exactly this search. */
  request: Promise<Analysis> | null
}

/** How a recoverable engine error is being dealt with (for the UI). */
export type EngineRecovery = 'restarting' | 'needs-action'

export class GameSession {
  readonly mode: BotMode
  private gameRef = new Game()
  private color: Color = 'w'
  private eloValue: number
  /** Slider range: the recorded fallback until an engine reports its UCI_Elo range (T-203). */
  private eloRangeValue: EloRange = FALLBACK_ELO_RANGE
  private readonly book: OpeningBook
  private readonly explorer: ExplorerBook
  private readonly rng: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly analysisBudget: Budget
  private readonly botBudget: Budget
  private readonly retryDelaysMs: readonly number[]
  private readonly bookReplyDelayMs: number
  /** Lanes: [main] or [analysis, bot]. lanes[0] runs the analyses. */
  private readonly lanes: Lane[]
  private feedback = new Map<string, MoveFeedback>()
  /** Analyses by FEN. Only results are cached; a failed (null) analysis is not. */
  private analyses = new Map<string, Analysis>()
  /** Engine top moves by FEN (plan tag safety rule, T-212). Only complete results are cached. */
  private topMovesCache = new Map<string, readonly string[]>()
  /** Positions whose advance analysis failed: not analysed in advance again (feedback still retries them). */
  private advanceFailed = new Set<string>()
  private readonly topLinesOn: boolean
  private readonly topLinesBudget: Budget
  /** Top-3 lines by FEN (T-222). Only complete results are cached. */
  private topLinesCache = new Map<string, TopLinesResult>()
  /** Positions whose top-3 search gave no complete result: not searched again until New game. */
  private linesFailed = new Set<string>()
  private epoch = 0
  /** An error the session does not recover from by itself (New game clears it). */
  private fatal: string | null = null
  private scriptFinished = false
  /** Bot replies on (T-218); off = manual mode when there is a coach. */
  private botOn: boolean
  private analysisSwitch: boolean
  private engineNameValue: string | null = null
  private started = false
  private version = 0
  private listeners = new Set<() => void>()

  constructor(options: SessionOptions) {
    this.mode = options.mode ?? { kind: 'engine' }
    this.book = options.book ?? viennaBook
    this.explorer = options.explorer ?? explorerBook
    this.rng = options.rng ?? Math.random
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    this.analysisBudget = options.analysisBudget ?? ANALYSIS_BUDGET
    this.botBudget = options.botBudget ?? BOT_BUDGET
    this.eloValue = clampElo(options.elo ?? DEFAULT_BOT_ELO)
    this.retryDelaysMs = options.retryDelaysMs ?? ENGINE_RETRY_DELAYS_MS
    this.bookReplyDelayMs = Math.max(0, options.bookReplyDelayMs ?? 0)
    this.botOn = options.botReplies ?? true
    this.analysisSwitch = options.analysisOn ?? true
    this.topLinesOn = options.topLines ?? false
    this.topLinesBudget = options.topLinesBudget ?? TOP_LINES_BUDGET
    const lane = (id: Lane['id'], create: () => CoachEngine): Lane => ({
      id,
      create,
      engine: null,
      runningEpoch: -1,
      retries: 0,
      error: null,
      retryWaits: 0,
      lines: null,
    })
    const bot = options.createBotEngine
    this.lanes = bot ? [lane('analysis', options.createEngine), lane('bot', bot)] : [lane('main', options.createEngine)]
  }

  /** The error to show: a fatal one, else the first lane's engine failure. */
  private get error(): string | null {
    return this.fatal ?? this.lanes.find((l) => l.error !== null)?.error ?? null
  }

  /** The lane that runs analyses (feedback, advance analysis). */
  private get analysisLane(): Lane {
    return this.lanes[0]
  }

  // ---- observation ---------------------------------------------------------

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Increments on every change (for useSyncExternalStore). */
  getVersion(): number {
    return this.version
  }

  get game(): Game {
    return this.gameRef
  }

  /** The user's colour (in `off` mode: the colour chosen in New game). */
  get userColor(): Color {
    return this.color
  }

  get elo(): number {
    return this.eloValue
  }

  /** Bot strength range for the slider: from the engine's handshake once known, else the recorded fallback. */
  get eloRange(): EloRange {
    return this.eloRangeValue
  }

  /** True when there is a bot and coach (not `?testBot=off`). */
  get coaching(): boolean {
    return this.mode.kind !== 'off'
  }

  /** The bot-replies setting (T-218); it only has an effect when there is a coach. */
  get botReplies(): boolean {
    return this.botOn
  }

  /** The Analysis switch (T-302): whether top-3 lines are searched and shown. */
  get analysisOn(): boolean {
    return this.analysisSwitch
  }

  /** Name of the engine from its UCI `id name` response, once known (T-302). */
  get engineName(): string | null {
    return this.engineNameValue
  }

  /**
   * Turn the top-3 lines on or off (T-302). Off: a running top-3 search is
   * stopped and none is started. Feedback, advance analysis and the bot are
   * untouched (no epoch change).
   */
  setAnalysisOn(on: boolean): void {
    if (on === this.analysisSwitch) return
    this.analysisSwitch = on
    this.preemptLines()
    this.changed()
  }

  /** Manual mode (T-218): coach on, bot replies off; the user moves both sides. */
  get manual(): boolean {
    return this.coaching && !this.botOn
  }

  private isUserColor(c: Color): boolean {
    return this.mode.kind === 'off' || this.manual || c === this.color
  }

  private atLatest(): boolean {
    return this.gameRef.ply === this.gameRef.length
  }

  /** The user may move at the live end of the game (the latest position is shown and it is a user side's turn). */
  canUserMove(): boolean {
    return this.atLatest() && this.canMoveAt(this.gameRef.length)
  }

  /**
   * Whether moves at an earlier (not the latest) position are allowed: with
   * the coach on (T-217), with the bot on or in manual mode (T-218). Two-player
   * test mode (`?testBot=off`) keeps earlier positions read-only.
   */
  private canBranch(): boolean {
    return this.coaching
  }

  /**
   * The one rule for "may a move be played at position `ply`" (0 = start,
   * up to the history length), for the live end and earlier positions alike
   * (T-217, D42). The side to move at `ply` must be a side the user plays
   * (with the bot on: the user's colour; `isUserColor` covers modes where the
   * user plays both sides) and the game must not be over there. At an earlier
   * position it also needs `canBranch()`; such a move truncates every later
   * move. A bot-to-move earlier position stays read-only.
   */
  canMoveAt(ply: number): boolean {
    const g = this.gameRef
    if (!Number.isInteger(ply) || ply < 0 || ply > g.length) return false
    if (ply < g.length && !this.canBranch()) return false
    // The position at `ply`: the shown one, the live end, or (earlier in the
    // history) a position play went on from, so not a finished one.
    const at = ply === g.ply ? g : ply === g.length ? g.latest() : null
    if (at) return !at.status().over && this.isUserColor(at.turn())
    return this.isUserColor(g.moves()[ply].color)
  }

  canUndo(): boolean {
    const g = this.gameRef
    if (this.mode.kind === 'off') return g.ply > 0 || g.status().over
    if (this.manual) return g.length > 0 || g.latest().status().over
    if (g.moves().some((m) => m.color === this.color)) return true
    const st = g.status()
    return this.atLatest() && st.over && st.reason === 'resignation'
  }

  canResign(): boolean {
    return this.atLatest() && !this.gameRef.status().over
  }

  botStatus(): BotStatus {
    if (this.mode.kind === 'off') return { kind: 'off' }
    if (this.error) return { kind: 'error', message: this.error }
    if (!this.atLatest()) return { kind: 'viewing' }
    if (this.gameRef.status().over) return { kind: 'game-over' }
    if (this.manual) return { kind: 'manual' }
    if (this.gameRef.turn() === this.color) return { kind: 'your-move' }
    if (this.scriptFinished) return { kind: 'script-finished' }
    return { kind: 'thinking' }
  }

  /** True while an engine failure is shown that the session recovers from by restarting the engine. */
  engineRecovering(): boolean {
    return this.fatal === null && this.lanes.some((l) => l.error !== null)
  }

  /**
   * For the engine error message (T-215): `restarting` while a failed lane
   * waits for its retry delay or has a request in flight; `needs-action` when
   * its automatic retries are used up and the next user action (move, undo,
   * view change, new game) retries; null when no recoverable engine error is
   * shown.
   */
  engineRecovery(): EngineRecovery | null {
    if (this.fatal !== null) return null
    const failed = this.lanes.filter((l) => l.error !== null)
    if (failed.length === 0) return null
    return failed.some((l) => l.retryWaits > 0 || l.runningEpoch === this.epoch) ? 'restarting' : 'needs-action'
  }

  /** Feedback for the move at `ply` (1-based); null if it is not a user move or there is no coach. */
  feedbackFor(ply: number): FeedbackState | null {
    if (!this.coaching) return null
    const moves = this.gameRef.moves()
    const m = moves[ply - 1]
    if (!m || !this.isUserColor(m.color)) return null
    const fb = this.feedback.get(keyAt(moves, ply))
    if (fb) return { state: 'ready', feedback: fb }
    // Only a failure of the engine that computes feedback (or a fatal error) affects it.
    const error = this.fatal ?? this.analysisLane.error
    if (error) return { state: 'error', message: error }
    return { state: 'pending' }
  }

  /**
   * Evaluation of the position `fen` (White's view) for the eval bar (T-216).
   * Reads only the analyses cache that feedback and advance analysis already
   * fill (no engine call); null when no result exists for that position.
   */
  evalFor(fen: string): Eval | null {
    const a = this.analyses.get(fen)
    return a ? resolveScore(fen, a.score) : null
  }

  /**
   * Top-3 engine lines of `fen` (T-222): the cached result, or null when none
   * exists yet. Reads the cache only (no engine call).
   */
  topLinesFor(fen: string): TopLinesResult | null {
    return this.topLinesCache.get(fen) ?? null
  }

  /**
   * Whether the top-3 lines of the shown position may be displayed now (T-224):
   * a move may be played there and the bot is not to move or thinking. In bot
   * mode nothing shows on the bot's turn.
   */
  topLinesVisible(): boolean {
    return this.linesTarget() !== null
  }

  /** Whether the top-3 lines of `fen` are cached, being searched, or neither. */
  topLinesState(fen: string): TopLinesState {
    if (this.topLinesCache.has(fen)) return 'ready'
    return this.lanes.some((l) => l.lines !== null && l.lines.epoch === this.epoch && l.lines.fen === fen) ? 'searching' : 'none'
  }

  /** The latest user move at or before the shown position (the one the panel describes). */
  feedbackPly(): number | null {
    if (!this.coaching) return null
    const moves = this.gameRef.moves()
    for (let p = this.gameRef.ply; p >= 1; p--) if (this.isUserColor(moves[p - 1].color)) return p
    return null
  }

  /** Book status of the shown position. */
  bookStatus(): BookStatus {
    if (this.gameRef.ply === 0) return { kind: 'start' }
    const r = this.book.lookup(this.gameRef.fen())
    return r.inBook ? { kind: 'book', name: openingLabel(r.name) } : { kind: 'none' }
  }

  // ---- lifecycle -----------------------------------------------------------

  /** Begin working (creates the engine lazily). Call stop() to release it. */
  start(): void {
    this.started = true
    this.kick()
  }

  /** Cancel all work and dispose the engine; start() resumes with a new engine. */
  stop(): void {
    this.started = false
    this.invalidate()
    for (const lane of this.lanes) {
      lane.engine?.dispose()
      lane.engine = null
    }
  }

  // ---- user actions --------------------------------------------------------

  /**
   * Play the user's move at the shown position. Returns the move, or null if
   * no move may be played there (`canMoveAt`) or it is illegal (then nothing
   * changes). At an earlier position the move branches (T-217): every later
   * move is discarded, all work of the old line becomes stale, and the view
   * moves to the new live end.
   */
  userMove(input: MoveInput | string): MoveRecord | null {
    const g = this.gameRef
    if (!this.canMoveAt(g.ply)) return null
    const branching = g.ply < g.length
    const rec = g.move(input) // truncates the later moves; an illegal move changes nothing
    if (!rec) return null
    if (branching) {
      // Drop the old line: results requested for it are ignored from here on.
      this.invalidate()
      this.scriptFinished = false
      this.pruneFeedback()
    }
    if (this.coaching) {
      // A book move needs no engine: show its feedback at once.
      const info = this.bookInfo(rec)
      if (info.status === 'in-book') {
        const moves = g.moves()
        const previous = moves.length >= 2 ? moves[moves.length - 2] : undefined
        this.feedback.set(keyAt(moves, g.ply), bookFeedback(rec.san, info, { fenBefore: rec.before, move: rec.san, previous }))
      }
    }
    this.changed()
    return rec
  }

  /** Take back the user's last move and the bot's reply (one ply in `off` and manual mode). */
  undo(): void {
    if (!this.canUndo()) return
    this.invalidate()
    const g = this.gameRef
    if (this.mode.kind === 'off') {
      g.undo()
    } else if (this.manual) {
      // Manual mode (T-218): one ply (or a resignation) at the live end.
      if (!this.atLatest()) g.jumpTo(g.length)
      g.undo()
      this.scriptFinished = false
    } else {
      if (!this.atLatest()) g.jumpTo(g.length)
      const st = g.status()
      if (st.over && st.reason === 'resignation') {
        g.undo() // takes back the resignation only
      } else {
        let removedUser = false
        while (g.length > 0) {
          const last = g.moves()[g.length - 1]
          g.undo()
          if (last.color === this.color) removedUser = true
          if (removedUser && g.turn() === this.color) break
        }
      }
      this.scriptFinished = false
    }
    this.pruneFeedback()
    this.changed()
  }

  /**
   * Change only the viewed position. The game state and any work in progress
   * (bot reply, analysis) are untouched: results arriving later are applied
   * to the end of the history and the view stays where it is.
   */
  jumpTo(ply: number): void {
    const g = this.gameRef
    if (ply < 0 || ply > g.length || ply === g.ply) return
    g.jumpTo(ply)
    this.changed()
  }

  /** Step the view by `delta` half-moves, clamped to the played game. */
  stepView(delta: number): void {
    const g = this.gameRef
    this.jumpTo(Math.max(0, Math.min(g.length, g.ply + delta)))
  }

  resign(): void {
    if (!this.canResign()) return
    this.invalidate()
    // Manual mode (T-218): the side to move resigns.
    this.gameRef.resign(this.manual ? this.gameRef.turn() : this.color)
    this.changed()
  }

  /**
   * Switch bot replies on or off (T-218). Bumps the epoch and cancels the
   * engines, so a bot move that is being searched or delayed is never
   * applied once the bot is off; feedback and analysis start again for the
   * new mode. Switched on, the bot moves if it is its colour's turn at the
   * live end, else it waits for the user's move.
   */
  setBotReplies(on: boolean): void {
    if (on === this.botOn) return
    this.botOn = on
    this.invalidate()
    this.scriptFinished = false
    this.changed()
  }

  newGame(color: Color): void {
    this.resetGame(color)
    this.changed()
  }

  /** newGame without notifying or kicking: the caller must call changed() once the position is final. */
  private resetGame(color: Color): void {
    this.invalidate()
    this.gameRef = new Game()
    this.color = color
    this.feedback.clear()
    this.analyses.clear()
    this.topMovesCache.clear()
    this.advanceFailed.clear()
    this.topLinesCache.clear()
    this.linesFailed.clear()
    this.scriptFinished = false
    const hadError = this.error !== null
    this.fatal = null
    for (const lane of this.lanes) {
      lane.retries = 0
      if (hadError) {
        // Start over with fresh engines after a failure.
        lane.error = null
        lane.engine?.dispose()
        lane.engine = null
      } else {
        lane.engine?.newGame() // ucinewgame
      }
    }
  }

  /**
   * Start a new game with `sans` (SAN) already played (T-506, Explorer deep
   * link). The whole line is checked on a scratch game first with the chess
   * rules code; if any move is illegal nothing changes and false is returned.
   * Otherwise it behaves like newGame(color) followed by those moves, with the
   * view at the last move. The coach and feedback tools work for the next move. The bot reply setting is unchanged:
   * if it is the bot's turn after the line, a reply follows as usual.
   */
  loadLine(color: Color, sans: readonly string[]): boolean {
    const probe = new Game()
    for (const san of sans) if (!probe.move(san)) return false
    // Reset, play the line, then notify/kick once: kicking before the moves are in would start work (and a bot reply) for the start position.
    this.resetGame(color)
    for (const san of sans) this.gameRef.move(san)
    this.changed()
    return true
  }

  setElo(elo: number): void {
    const v = clampElo(elo, this.eloRangeValue)
    if (v === this.eloValue) return
    this.eloValue = v
    this.notify()
  }

  // ---- internals -----------------------------------------------------------

  private notify(): void {
    this.version++
    for (const l of [...this.listeners]) l()
  }

  private changed(): void {
    this.notify()
    this.kick()
  }

  private invalidate(): void {
    this.epoch++
    // A running top-3 search belongs to the old epoch: it is cancelled below
    // with everything else and must not be pre-empted again (T-222).
    for (const lane of this.lanes) lane.lines = null
    // An incomplete top-3 result is retried after an epoch change.
    this.linesFailed.clear()
    for (const lane of this.lanes) lane.engine?.cancel()
  }

  private getEngine(lane: Lane): CoachEngine {
    if (!lane.engine) {
      const engine = lane.create()
      lane.engine = engine
      // Take the slider range from the engine's own handshake (T-203).
      engine.whenReady?.().then(
        () => {
          this.adoptEloRange(engine)
          this.adoptEngineName(engine)
        },
        () => {}, // a failed engine is handled by the request that uses it
      )
    }
    return lane.engine
  }

  private adoptEngineName(engine: CoachEngine): void {
    const name = engine.engineName?.() ?? null
    if (name === null || name === this.engineNameValue) return
    this.engineNameValue = name
    this.notify()
  }

  private adoptEloRange(engine: CoachEngine): void {
    if (!engine.eloRange) return
    const reported = engine.eloRange()
    if (!reported) return
    const range = resolveEloRange(reported)
    if (range.min === this.eloRangeValue.min && range.max === this.eloRangeValue.max) return
    this.eloRangeValue = range
    this.eloValue = clampElo(this.eloValue, range)
    this.notify()
  }

  private pruneFeedback(): void {
    const moves = this.gameRef.moves()
    const keep = new Set(moves.map((_, i) => keyAt(moves, i + 1)))
    for (const k of [...this.feedback.keys()]) if (!keep.has(k)) this.feedback.delete(k)
  }

  /** Start a loop for every lane that has none for the current epoch. */
  private kick(): void {
    if (!this.started || this.mode.kind === 'off') return
    for (const lane of this.lanes) {
      if (lane.runningEpoch === this.epoch) continue
      const epoch = this.epoch
      lane.runningEpoch = epoch
      void this.loop(lane, epoch)
    }
    this.preemptLines()
  }

  /**
   * Stop a running top-3 search (T-222) when it is no longer the work to do:
   * feedback, a one-lane bot move or advance analysis is now waiting, or the
   * position it searches is no longer the one wanted. The search's task sees
   * the cancellation and the lane's loop goes on with the next task.
   */
  private preemptLines(): void {
    const lane = this.analysisLane
    const search = lane.lines
    // Only a search of the current epoch: an older one was already cancelled
    // by invalidate(), and cancelling now could hit the new epoch's request.
    if (search === null || search.epoch !== this.epoch || search.request === null) return
    const other = this.feedbackTask(lane) ?? (lane.id === 'main' ? this.botTask(lane) : null) ?? this.advanceTask(lane)
    if (other === null && this.linesTarget() === search.fen) return
    lane.lines = null
    // Cancel exactly this request (a queued feedback, advance or bot request
    // is never touched); an engine without that API is cancelled as a whole,
    // which is safe here because the lane's only request is this search.
    if (search.engine.cancelRequest) search.engine.cancelRequest(search.request)
    else search.engine.cancel()
  }

  private async loop(lane: Lane, epoch: number): Promise<void> {
    try {
      for (;;) {
        try {
          for (;;) {
            if (epoch !== this.epoch || this.fatal !== null) return
            const task = this.nextTask(lane)
            if (!task) {
              this.laneIdle(lane)
              return
            }
            if (!(await task(epoch))) return
          }
        } catch (e) {
          if (epoch !== this.epoch || e instanceof StaleError || isCancelled(e)) return
          if (!isEngineFailure(e)) {
            this.fatal = errorText(e)
            this.notify()
            return
          }
          // Engine failure (T-202): drop the lane's failed engine; its next
          // request creates a fresh one (a new worker). The error stays shown
          // until a request of the lane succeeds or the lane has no engine
          // work left (T-215). Retry automatically after a delay; once the
          // delays are used up, the next user action retries.
          lane.error = errorText(e)
          lane.engine?.dispose()
          lane.engine = null
          const delay = this.retryDelaysMs[lane.retries]
          if (delay === undefined) {
            // Mark the lane idle before notifying, so engineRecovery() reports 'needs-action'.
            if (lane.runningEpoch === epoch) lane.runningEpoch = -1
            this.notify()
            return
          }
          lane.retries++
          lane.retryWaits++
          this.notify()
          try {
            await this.sleep(delay)
          } finally {
            lane.retryWaits--
          }
          if (!this.started) return
        }
      }
    } finally {
      if (lane.runningEpoch === epoch) lane.runningEpoch = -1
    }
  }

  /** An engine request of `lane` succeeded: its recoverable engine error is over. */
  private engineOk(lane: Lane): void {
    lane.retries = 0
    if (lane.error !== null) {
      lane.error = null
      this.notify()
    }
  }

  /**
   * The lane has no engine work left (T-215): no request of it is pending, so
   * a "restarting the engine" message would be stale. Clear the lane's
   * error; its next request creates a fresh engine (and shows the error again
   * if that one fails too).
   */
  private laneIdle(lane: Lane): void {
    if (lane.error === null) return
    lane.error = null
    lane.retries = 0
    this.notify()
  }

  private nextTask(lane: Lane): Task | null {
    if (lane.id === 'bot') return this.botTask(lane)
    const feedback = this.feedbackTask(lane)
    if (feedback) return feedback
    if (lane.id === 'main') {
      const bot = this.botTask(lane)
      if (bot) return bot
    }
    return this.advanceTask(lane) ?? this.linesTask(lane)
  }

  /**
   * The position whose top-3 lines are wanted now (T-222), or null: the
   * shown position, when a move may be played there (`canMoveAt`: a user
   * side to move, game not over) and the bot is not to move at the live end
   * (in bot mode nothing is searched for the bot's turn or while it thinks).
   */
  private linesTarget(): string | null {
    if (!this.topLinesOn || !this.analysisSwitch || !this.coaching) return null
    const g = this.gameRef
    if (!this.canMoveAt(g.ply)) return null
    if (this.botOn && !this.scriptFinished) {
      const live = this.atLatest() ? g : g.latest()
      if (!live.status().over && live.turn() !== this.color) return null
    }
    return g.fen()
  }

  /** The top-3 search of the wanted position, when it is not cached yet. */
  private linesTask(lane: Lane): Task | null {
    const fen = this.linesTarget()
    if (fen === null || this.topLinesCache.has(fen) || this.linesFailed.has(fen)) return null
    return (epoch) => this.computeTopLines(epoch, lane, fen)
  }

  private async computeTopLines(epoch: number, lane: Lane, fen: string): Promise<boolean> {
    const engine = this.getEngine(lane)
    const search: LinesSearch = { fen, epoch, engine, request: null }
    lane.lines = search
    let a: Analysis
    try {
      search.request = engine.analyse(fen, this.topLinesBudget, { multiPv: TOP_LINES_COUNT })
      this.notify()
      a = await search.request
    } catch (e) {
      // Undo / branch / new game / bot toggle: stale, whatever the error.
      if (epoch !== this.epoch) throw new StaleError()
      // Pre-empted by other work or a view change (preemptLines): go on.
      if (isCancelled(e)) return true
      if (isEngineFailure(e)) throw e
      this.engineOk(lane) // the engine answered (e.g. "engine sent no score")
      this.linesFailed.add(fen)
      return true
    } finally {
      if (lane.lines === search) lane.lines = null
      this.notify()
    }
    if (epoch !== this.epoch) throw new StaleError()
    this.engineOk(lane)
    // A result for a position that is no longer the wanted one is ignored; it
    // is searched again if that position is shown again.
    if (this.linesTarget() !== fen) return true
    const result = topLinesResult(fen, a)
    if (result) this.topLinesCache.set(fen, result)
    else this.linesFailed.add(fen)
    this.notify()
    return true
  }

  /** Feedback for the first user move that has none yet. */
  private feedbackTask(lane: Lane): Task | null {
    const moves = this.gameRef.moves()
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i]
      if (this.isUserColor(m.color) && !this.feedback.has(keyAt(moves, i + 1))) {
        const previous = i > 0 ? moves[i - 1] : undefined
        return (epoch) => this.computeFeedback(epoch, lane, i + 1, m, previous)
      }
    }
    return null
  }

  /** The bot's move, when it is the bot's turn in the live position. */
  private botTask(lane: Lane): Task | null {
    if (!this.botOn) return null // manual mode (T-218): the bot never moves
    const live = this.gameRef.latest() // work follows the live position, not the viewed one
    if (live.status().over || live.turn() === this.color || this.scriptFinished) return null
    return (epoch) => this.playBot(epoch, lane)
  }

  /** Analysis in advance of the live position, when it is a user side's turn (either side in manual mode). */
  private advanceTask(lane: Lane): Task | null {
    const live = this.gameRef.latest()
    if (live.status().over || !this.isUserColor(live.turn())) return null
    const fen = live.fen()
    if (this.analyses.has(fen) || this.advanceFailed.has(fen)) return null
    return (epoch) =>
      this.analysis(epoch, lane, fen).then((a) => {
        // Not cached when it failed; do not retry it in a loop here. The
        // feedback for the next move asks for it again.
        if (a === null) this.advanceFailed.add(fen)
        return true
      })
  }

  private async guarded<T>(epoch: number, p: Promise<T>): Promise<T> {
    const v = await p
    if (epoch !== this.epoch) throw new StaleError()
    return v
  }

  /**
   * Cached analysis of `fen`; null when the engine gave no result (not
   * fatal). A null result is not cached (T-202): a later request for the
   * same position analyses it again.
   */
  private async analysis(epoch: number, lane: Lane, fen: string): Promise<Analysis | null> {
    const cached = this.analyses.get(fen)
    if (cached) return cached
    let a: Analysis
    try {
      a = await this.guarded(epoch, this.getEngine(lane).analyse(fen, this.analysisBudget))
    } catch (e) {
      if (e instanceof StaleError || isCancelled(e) || isEngineFailure(e)) throw e
      // A rejection that arrives after an undo / branch / bot toggle is stale
      // too: it must not clear an engine error or mark the position as failed.
      if (epoch !== this.epoch) throw new StaleError()
      this.engineOk(lane) // the engine answered (e.g. "engine sent no score")
      return null // the move is shown as not evaluated
    }
    this.engineOk(lane)
    this.analyses.set(fen, a)
    this.advanceFailed.delete(fen)
    this.notify() // the eval bar reads the cache (T-216)
    return a
  }

  /**
   * The engine's top OFF_PLAN_TOP_N moves in `fen` (a MultiPV search with the
   * analysis budget), cached by FEN like `analysis`; null when the engine gave
   * no complete set of lines (the plan tag then uses soft wording).
   */
  private async topMoves(epoch: number, lane: Lane, fen: string): Promise<readonly string[] | null> {
    const cached = this.topMovesCache.get(fen)
    if (cached) return cached
    let a: Analysis
    try {
      a = await this.guarded(epoch, this.getEngine(lane).analyse(fen, this.analysisBudget, { multiPv: OFF_PLAN_TOP_N }))
    } catch (e) {
      if (e instanceof StaleError || isCancelled(e) || isEngineFailure(e)) throw e
      if (epoch !== this.epoch) throw new StaleError()
      this.engineOk(lane)
      return null
    }
    this.engineOk(lane)
    const top = a.topMoves ?? null
    if (top) this.topMovesCache.set(fen, top)
    return top
  }

  private bookInfo(m: MoveRecord): BookInfo {
    const report = this.book.reportMove(m.before, { from: m.from, to: m.to, promotion: m.promotion as PromotionPiece | undefined })
    const base = bookInfoFromReport(report) ?? { status: 'no-book-data' as const, name: null, bookMoves: [] }
    // A move on an owner-preferred repertoire line shows as book (T-606); nothing else changes.
    const info = report.status === 'illegal' ? base : withPreferredBook(base, m.before, m.san)
    // Theory frequency from the explorer snapshot (T-206); never changes the status or label.
    return { ...info, theory: theoryNote(m.before, m.san, this.explorer) }
  }

  private async computeFeedback(epoch: number, lane: Lane, ply: number, m: MoveRecord, previous?: MoveRecord): Promise<boolean> {
    const info = this.bookInfo(m)
    let fb: MoveFeedback
    if (info.status === 'in-book') {
      fb = bookFeedback(m.san, info, { fenBefore: m.before, move: m.san, previous })
    } else {
      const before = await this.analysis(epoch, lane, m.before)
      const after = await this.analysis(epoch, lane, m.after)
      const input: FeedbackInput = { fenBefore: m.before, playedSan: m.san, move: m.san, book: info, before, after, previous }
      // Plan tag safety rule (T-212): the engine's top moves are needed only
      // for an off-plan move that is more than 30 cp below the best move.
      if (needsTopMoves(input)) input.topMoves = await this.topMoves(epoch, lane, m.before)
      fb = moveFeedback(input)
    }
    if (epoch !== this.epoch) throw new StaleError()
    this.feedback.set(moveKey(ply, m, previous), fb)
    this.notify()
    return true
  }

  private async playBot(epoch: number, lane: Lane): Promise<boolean> {
    const g = this.gameRef
    const live = g.latest()
    const fen = live.fen()
    const botColor = live.turn()
    const liveLength = live.length
    let move: MoveInput | string
    if (this.mode.kind === 'script') {
      const index = g.moves().filter((m) => m.color === botColor).length
      if (index >= this.mode.moves.length) {
        this.scriptFinished = true
        this.notify()
        return false
      }
      if (this.mode.delayMs > 0) await this.guarded(epoch, this.sleep(this.mode.delayMs))
      move = this.mode.moves[index]
    } else {
      const theory = this.explorer.lookup(fen)
      const inBook = this.book.lookup(fen)
      if (theory.inTree && theory.moves.length > 0) {
        // Deeper theory (T-206): a move chosen from the snapshot, weighted by games played.
        move = pickTheoryMove(theory.moves, this.rng())
        if (this.bookReplyDelayMs > 0) await this.guarded(epoch, this.sleep(this.bookReplyDelayMs))
      } else if (inBook.inBook && inBook.bookMoves.length > 0) {
        const i = Math.min(inBook.bookMoves.length - 1, Math.floor(this.rng() * inBook.bookMoves.length))
        move = inBook.bookMoves[i]
        // Pacing (D21): an undo / new game during the pause drops the reply.
        if (this.bookReplyDelayMs > 0) await this.guarded(epoch, this.sleep(this.bookReplyDelayMs))
      } else {
        const bm = await this.guarded(epoch, this.getEngine(lane).botMove(fen, this.eloValue, this.botBudget))
        this.engineOk(lane)
        move = uciToInput(bm.uci)
      }
    }
    // Belt and braces: the position must be exactly the one the move was chosen for.
    // The bot must still be on (T-218); switching it off also bumps the epoch.
    if (epoch !== this.epoch || !this.botOn || g !== this.gameRef || g.length !== liveLength || g.latest().fen() !== fen) {
      throw new StaleError()
    }
    const rec = g.appendMove(move)
    if (!rec) {
      this.fatal = `bot move ${typeof move === 'string' ? move : `${move.from}${move.to}`} is not legal in this position`
      this.notify()
      return false
    }
    this.notify()
    this.kick() // with two lanes, the analysis lane now has advance analysis to do
    return true
  }
}
