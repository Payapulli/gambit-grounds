/**
 * Game session: the game loop between the user, the bot and the coach (T-107).
 * Pure TypeScript (no React); the UI subscribes to changes and calls methods.
 *
 * What it does, in order, whenever there is work (one task at a time):
 * 1. Feedback for every user move that has none yet: book lookup; for a move
 *    that stays in book the feedback comes from the book data alone,
 *    otherwise the positions before and after the move are analysed and
 *    passed to moveFeedback (src/coach/feedback.ts).
 * 2. If the game is at its latest position, not over, and it is the bot's
 *    turn: the bot moves. In a book position it plays a book move; otherwise
 *    the engine at the chosen ELO. (Test mode: a scripted list, see
 *    testMode.ts.)
 * 3. If it is the user's turn: analyse the current position in advance, so
 *    the feedback for the next user move only needs one more search.
 *
 * Staleness: every undo / jump / resign / new game bumps `epoch` and cancels
 * the engine. Every await is followed by an epoch check, so a bot move or
 * feedback computed for an earlier state is never applied. Analyses are
 * cached by FEN (an analysis of a position does not go stale).
 *
 * Undo (T-103 follow-up): takes back the user's last move and the bot's
 * reply to it, so it is the user's turn again. Resign resigns for the
 * user's colour.
 */
import { Game, type Color, type MoveInput, type MoveRecord, type PromotionPiece } from '../chess/game'
import { isCancelled, isEngineFailure, type Analysis, type BotMove, type Budget } from '../engine/engine'
import { clampElo, DEFAULT_BOT_ELO } from '../engine/strength'
import { viennaBook, type OpeningBook } from '../openings/book'
import { bookInfoFromReport, type BookInfo } from './classify'
import { bookFeedback, moveFeedback, openingLabel, type MoveFeedback } from './feedback'
import type { BotMode } from './testMode'

/** The engine operations the session needs (src/engine/engine.ts `Engine`). */
export interface CoachEngine {
  analyse(fen: string, budget?: Budget): Promise<Analysis>
  botMove(fen: string, elo: number, budget?: Budget): Promise<BotMove>
  cancel(): void
  newGame(): void
  dispose(): void
}

/**
 * Search budgets. Feedback needs at most two analyses (one usually done in
 * advance), the bot reply one more search: well inside the 2 s feedback /
 * 3 s bot reply targets measured in T-104.
 */
export const ANALYSIS_BUDGET: Budget = { movetimeMs: 700 }
export const BOT_BUDGET: Budget = { movetimeMs: 700 }

export type FeedbackState =
  | { state: 'pending' }
  | { state: 'ready'; feedback: MoveFeedback }
  | { state: 'error'; message: string }

export type BotStatus =
  | { kind: 'off' }
  | { kind: 'your-move' }
  | { kind: 'thinking' }
  | { kind: 'viewing' }
  | { kind: 'game-over' }
  | { kind: 'script-finished' }
  | { kind: 'error'; message: string }

export type BookStatus = { kind: 'start' } | { kind: 'book'; name: string } | { kind: 'none' }

export interface SessionOptions {
  createEngine: () => CoachEngine
  mode?: BotMode
  book?: OpeningBook
  /** Random source for choosing among book moves (0 <= x < 1). */
  rng?: () => number
  sleep?: (ms: number) => Promise<void>
  analysisBudget?: Budget
  botBudget?: Budget
  elo?: number
}

/** Thrown inside the loop when the state changed during an await. */
class StaleError extends Error {
  constructor() {
    super('stale')
  }
}

function moveKey(ply: number, m: MoveRecord): string {
  return `${ply}|${m.before}|${m.lan}`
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

export class GameSession {
  readonly mode: BotMode
  private gameRef = new Game()
  private color: Color = 'w'
  private eloValue: number
  private readonly book: OpeningBook
  private readonly createEngine: () => CoachEngine
  private readonly rng: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly analysisBudget: Budget
  private readonly botBudget: Budget
  private engine: CoachEngine | null = null
  private feedback = new Map<string, MoveFeedback>()
  private analyses = new Map<string, Analysis | null>()
  private epoch = 0
  private runningEpoch = -1
  private error: string | null = null
  private scriptFinished = false
  private started = false
  private version = 0
  private listeners = new Set<() => void>()

  constructor(options: SessionOptions) {
    this.mode = options.mode ?? { kind: 'engine' }
    this.createEngine = options.createEngine
    this.book = options.book ?? viennaBook
    this.rng = options.rng ?? Math.random
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    this.analysisBudget = options.analysisBudget ?? ANALYSIS_BUDGET
    this.botBudget = options.botBudget ?? BOT_BUDGET
    this.eloValue = clampElo(options.elo ?? DEFAULT_BOT_ELO)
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

  /** True when there is a bot and coach (not `?testBot=off`). */
  get coaching(): boolean {
    return this.mode.kind !== 'off'
  }

  private isUserColor(c: Color): boolean {
    return this.mode.kind === 'off' || c === this.color
  }

  private atLatest(): boolean {
    return this.gameRef.ply === this.gameRef.length
  }

  canUserMove(): boolean {
    return this.atLatest() && !this.gameRef.status().over && this.isUserColor(this.gameRef.turn())
  }

  canUndo(): boolean {
    const g = this.gameRef
    if (this.mode.kind === 'off') return g.ply > 0 || g.status().over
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
    if (this.gameRef.turn() === this.color) return { kind: 'your-move' }
    if (this.scriptFinished) return { kind: 'script-finished' }
    return { kind: 'thinking' }
  }

  /** Feedback for the move at `ply` (1-based); null if it is not a user move or there is no coach. */
  feedbackFor(ply: number): FeedbackState | null {
    if (!this.coaching) return null
    const m = this.gameRef.moves()[ply - 1]
    if (!m || !this.isUserColor(m.color)) return null
    const fb = this.feedback.get(moveKey(ply, m))
    if (fb) return { state: 'ready', feedback: fb }
    if (this.error) return { state: 'error', message: this.error }
    return { state: 'pending' }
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
    this.engine?.dispose()
    this.engine = null
  }

  // ---- user actions --------------------------------------------------------

  /** Play the user's move. Returns the move, or null if it is not the user's turn or illegal. */
  userMove(input: MoveInput | string): MoveRecord | null {
    if (!this.canUserMove()) return null
    const rec = this.gameRef.move(input)
    if (!rec) return null
    if (this.coaching) {
      // A book move needs no engine: show its feedback at once.
      const info = this.bookInfo(rec)
      if (info.status === 'in-book') this.feedback.set(moveKey(this.gameRef.ply, rec), bookFeedback(rec.san, info))
    }
    this.changed()
    return rec
  }

  /** Take back the user's last move and the bot's reply (one ply in `off` mode). */
  undo(): void {
    if (!this.canUndo()) return
    this.invalidate()
    const g = this.gameRef
    if (this.mode.kind === 'off') {
      g.undo()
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
    this.gameRef.resign(this.color)
    this.changed()
  }

  newGame(color: Color): void {
    this.invalidate()
    this.gameRef = new Game()
    this.color = color
    this.feedback.clear()
    this.analyses.clear()
    this.scriptFinished = false
    if (this.error) {
      // Start over with a fresh engine after a failure.
      this.error = null
      this.engine?.dispose()
      this.engine = null
    } else {
      this.engine?.newGame() // ucinewgame
    }
    this.changed()
  }

  setElo(elo: number): void {
    const v = clampElo(elo)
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
    this.engine?.cancel()
  }

  private getEngine(): CoachEngine {
    if (!this.engine) this.engine = this.createEngine()
    return this.engine
  }

  private pruneFeedback(): void {
    const keep = new Set(this.gameRef.moves().map((m, i) => moveKey(i + 1, m)))
    for (const k of [...this.feedback.keys()]) if (!keep.has(k)) this.feedback.delete(k)
  }

  private kick(): void {
    if (!this.started || this.mode.kind === 'off') return
    if (this.runningEpoch === this.epoch) return
    const epoch = this.epoch
    this.runningEpoch = epoch
    void this.loop(epoch)
  }

  private async loop(epoch: number): Promise<void> {
    try {
      for (;;) {
        if (epoch !== this.epoch || this.error) return
        const task = this.nextTask()
        if (!task) return
        if (!(await task(epoch))) return
      }
    } catch (e) {
      if (epoch !== this.epoch || e instanceof StaleError || isCancelled(e)) return
      this.error = errorText(e)
      this.notify()
    } finally {
      if (this.runningEpoch === epoch) this.runningEpoch = -1
    }
  }

  private nextTask(): Task | null {
    const g = this.gameRef
    const moves = g.moves()
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i]
      if (this.isUserColor(m.color) && !this.feedback.has(moveKey(i + 1, m))) {
        return (epoch) => this.computeFeedback(epoch, i + 1, m)
      }
    }
    const live = g.latest() // work follows the live position, not the viewed one
    if (live.status().over) return null
    if (live.turn() !== this.color) return this.scriptFinished ? null : (epoch) => this.playBot(epoch)
    const fen = live.fen()
    if (!this.analyses.has(fen)) return (epoch) => this.analysis(epoch, fen).then(() => true)
    return null
  }

  private async guarded<T>(epoch: number, p: Promise<T>): Promise<T> {
    const v = await p
    if (epoch !== this.epoch) throw new StaleError()
    return v
  }

  /** Cached analysis of `fen`; null when the engine gave no result (not fatal). */
  private async analysis(epoch: number, fen: string): Promise<Analysis | null> {
    if (this.analyses.has(fen)) return this.analyses.get(fen) ?? null
    let a: Analysis | null
    try {
      a = await this.guarded(epoch, this.getEngine().analyse(fen, this.analysisBudget))
    } catch (e) {
      if (e instanceof StaleError || isCancelled(e) || isEngineFailure(e)) throw e
      a = null // e.g. "engine sent no score": the move is shown as not evaluated
    }
    this.analyses.set(fen, a)
    return a
  }

  private bookInfo(m: MoveRecord): BookInfo {
    const report = this.book.reportMove(m.before, { from: m.from, to: m.to, promotion: m.promotion as PromotionPiece | undefined })
    return bookInfoFromReport(report) ?? { status: 'no-book-data', name: null, bookMoves: [] }
  }

  private async computeFeedback(epoch: number, ply: number, m: MoveRecord): Promise<boolean> {
    const info = this.bookInfo(m)
    let fb: MoveFeedback
    if (info.status === 'in-book') {
      fb = bookFeedback(m.san, info)
    } else {
      const before = await this.analysis(epoch, m.before)
      const after = await this.analysis(epoch, m.after)
      fb = moveFeedback({ fenBefore: m.before, playedSan: m.san, move: m.san, book: info, before, after })
    }
    if (epoch !== this.epoch) throw new StaleError()
    this.feedback.set(moveKey(ply, m), fb)
    this.notify()
    return true
  }

  private async playBot(epoch: number): Promise<boolean> {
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
      const inBook = this.book.lookup(fen)
      if (inBook.inBook && inBook.bookMoves.length > 0) {
        const i = Math.min(inBook.bookMoves.length - 1, Math.floor(this.rng() * inBook.bookMoves.length))
        move = inBook.bookMoves[i]
      } else {
        const bm = await this.guarded(epoch, this.getEngine().botMove(fen, this.eloValue, this.botBudget))
        move = uciToInput(bm.uci)
      }
    }
    // Belt and braces: the position must be exactly the one the move was chosen for.
    if (epoch !== this.epoch || g !== this.gameRef || g.length !== liveLength || g.latest().fen() !== fen) {
      throw new StaleError()
    }
    const rec = g.appendMove(move)
    if (!rec) {
      this.error = `bot move ${typeof move === 'string' ? move : `${move.from}${move.to}`} is not legal in this position`
      this.notify()
      return false
    }
    this.notify()
    return true
  }
}
