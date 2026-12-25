/**
 * Typed Stockfish API over a UCI worker.
 *
 * - The worker is injected (`WorkerFactory`) so unit tests use a fake; the
 *   browser factory wraps a real Web Worker (`fromWebWorker`).
 * - One search runs at a time. A new request supersedes any earlier one: the
 *   running search gets `stop`, its promise rejects with EngineCancelledError
 *   and its eventual `bestmove` is ignored. The next search is only sent after
 *   that `bestmove` arrives, so engine output is never attributed to the wrong
 *   position. `cancel()` does the same without starting a new search (use it
 *   on undo / new game).
 * - Failure handling (T-107): if the worker fails to load, crashes
 *   (`onError`), or does not answer in time (watchdog on the handshake, on
 *   `isready` after `ucinewgame`, and on every search: the time limit plus a
 *   grace that scales with it, see `searchWatchdogMs`), the engine is marked
 *   failed and every pending and later request rejects with
 *   EngineFailedError, so callers never wait forever. An Engine instance
 *   stays failed; recovery (T-202) creates a fresh Engine, and so a fresh
 *   worker, on the next request (GameSession in src/coach/session.ts).
 * - Analyses clear the engine's hash and search state first (`Clear Hash`),
 *   so a depth-limited analysis is reproducible (T-202).
 * - An invalid bot request (ELO outside the advertised range) is rejected
 *   without cancelling the running search.
 * - `newGame()` sends `ucinewgame` + `isready` once the engine is idle.
 * - Scores are returned from White's point of view.
 * - Bot strength uses Stockfish's own UCI_LimitStrength + UCI_Elo options. The
 *   accepted ELO range is read from the engine's `uci` response at runtime
 *   (`eloRange()`), not assumed.
 */
import { Chess } from 'chess.js'
import {
  parseBestMove,
  parseInfo,
  parseIdName,
  parseOptionDecl,
  parseSpinOption,
  sideToMove,
  toWhitePov,
  type InfoLine,
  type Score,
  type SpinOption,
} from './uci'

export type { Score }

/** Minimal line-oriented view of a UCI engine worker. */
export interface EngineWorker {
  /** Send one UCI command (no trailing newline needed). */
  send(command: string): void
  /** Register the handler for engine output; called once per line. */
  onLine(handler: (line: string) => void): void
  /**
   * Register the handler for a fatal worker error (script failed to load,
   * uncaught exception, crash). Optional for fakes that never fail.
   */
  onError?(handler: (message: string) => void): void
  terminate(): void
}

export type WorkerFactory = () => EngineWorker

/** The subset of a browser Worker that `fromWebWorker` uses. */
export type WorkerLike = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror' | 'onmessageerror'>

/** Adapt a browser Web Worker that posts UCI output as strings. */
export function fromWebWorker(worker: WorkerLike): EngineWorker {
  return {
    send: (command) => worker.postMessage(command),
    onLine: (handler) => {
      worker.onmessage = (e: MessageEvent) => {
        const data: unknown = e.data
        if (typeof data !== 'string') return
        for (const line of data.split(/\r?\n/)) if (line.trim()) handler(line)
      }
    },
    onError: (handler) => {
      worker.onerror = (e: ErrorEvent | Event) => {
        const msg = 'message' in e && typeof e.message === 'string' && e.message ? e.message : 'worker failed to load or crashed'
        handler(msg)
      }
      worker.onmessageerror = () => handler('worker sent a message that could not be read')
    },
    terminate: () => worker.terminate(),
  }
}

/**
 * Search limit for one `go` command.
 * - `{ movetimeMs }`: `go movetime N` (time-limited: results depend on speed).
 * - `{ depth, maxTimeMs? }`: `go depth D [movetime T]`. Stockfish stops at
 *   whichever limit comes first, so `maxTimeMs` is a wall-clock cap on a
 *   depth-limited search. If the cap stops the search before depth D, the
 *   Analysis carries `targetDepth` (see below) and `depth` is the depth that
 *   was actually used.
 * - `nodes` (T-222) adds a node limit: `go depth D nodes N [movetime T]`.
 *   Without `maxTimeMs` such a search is deterministic (same position, same
 *   result) because both limits count work, not time; used by the top-3
 *   lines search (TOP_LINES_BUDGET in src/coach/session.ts).
 */
export type Budget = { movetimeMs: number } | { depth: number; maxTimeMs?: number; nodes?: number }

export interface EngineMove {
  uci: string
  san: string
}

export interface Analysis {
  /** The position that was analysed (results always carry their FEN). */
  fen: string
  /**
   * From White's point of view, for the line starting with `bestMove`. null
   * when the engine reported no score for its final best move (e.g. a search
   * stopped mid-iteration switched to a move it never sent an info line for);
   * a score that belongs to another move is never returned. `{ mate: 0 }`
   * means the side to move is checkmated (UCI gives it no sign); resolve it
   * from the game status (see `resolveScore` in src/coach/classify.ts).
   */
  score: Score | null
  /** null when the side to move has no legal moves (`bestmove (none)`). */
  bestMove: EngineMove | null
  /**
   * Principal variation in SAN, starting from `fen`. When `bestMove` is set
   * and `score` is not null, `pv[0]` is `bestMove.san`.
   */
  pv: string[]
  /**
   * Search depth of the info line that `score` and `pv` come from (0 when
   * `score` is null). Because of the fallback in `pickInfo`, this can be
   * shallower than the deepest iteration the engine reached: callers (T-107)
   * should check it before trusting a classification.
   */
  depth: number
  /**
   * Present only when a depth-limited search (`{ depth, maxTimeMs }`) ended
   * before its requested depth, e.g. because the wall-clock cap stopped it:
   * the requested depth. `depth` is then the (shallower) depth reached.
   */
  targetDepth?: number
  /**
   * Only for an analysis requested with `multiPv` > 1 (T-212): the first
   * moves (SAN) of the engine's top lines, best first, from the deepest
   * iteration that reported every line (min(multiPv, legal moves) of them).
   * null when no iteration was complete or the engine has no MultiPV option.
   * The other fields always describe the best line (multipv 1).
   */
  topMoves?: string[] | null
  /**
   * Only for an analysis requested with `multiPv` > 1 (T-222): the engine's
   * top lines, best first, all from one completed iteration (see
   * `topLinesFrom`). null when no iteration was complete or the engine has
   * no MultiPV option.
   */
  topLines?: TopLines | null
}

/** One line of a MultiPV search (T-222). */
export interface EngineLine {
  /** The line's first move. */
  move: EngineMove
  /** Score as the engine reports it: from the side to move's point of view. */
  scoreStm: Score
  /** The same score from White's point of view. */
  score: Score
  /** The line in SAN from the analysed position (stops at the first illegal move). */
  pv: string[]
}

/** The top lines of one MultiPV iteration (T-222). */
export interface TopLines {
  /** Depth of the iteration every line comes from. */
  depth: number
  /** Best first (the engine's multipv order), distinct first moves. */
  lines: EngineLine[]
}

/** Extra settings for one analysis. */
export interface AnalyseOptions {
  /** Number of lines (UCI MultiPV); default 1. Used only for the plan tag's top-3 check. */
  multiPv?: number
}

export interface BotMove extends EngineMove {
  fen: string
}

export class EngineCancelledError extends Error {
  constructor() {
    super('engine request cancelled')
    this.name = 'EngineCancelledError'
  }
}

export function isCancelled(err: unknown): err is EngineCancelledError {
  return err instanceof EngineCancelledError
}

/**
 * The engine is unusable: the worker failed to load, crashed, or stopped
 * answering (watchdog). Every pending and later request rejects with it.
 */
export class EngineFailedError extends Error {
  constructor(reason: string) {
    super(`engine failed: ${reason}`)
    this.name = 'EngineFailedError'
  }
}

export function isEngineFailure(err: unknown): err is EngineFailedError {
  return err instanceof EngineFailedError
}

export interface EngineOptions {
  /** Max time for the uci/isready handshake (and isready after ucinewgame). */
  handshakeTimeoutMs?: number
  /**
   * Minimum extra time allowed after a time-limited search (`movetime N`, or
   * a depth search capped at `maxTimeMs` N) before giving up. The grace is
   * `max(watchdogGraceMs, watchdogGraceFactor * N)`, so it scales with the
   * requested limit (see `searchWatchdogMs`).
   */
  watchdogGraceMs?: number
  /** Grace per millisecond of requested search time (see `watchdogGraceMs`). */
  watchdogGraceFactor?: number
  /** Max time for a `go depth N` search with no time cap. */
  depthSearchTimeoutMs?: number
}

const DEFAULT_ENGINE_OPTIONS: Required<EngineOptions> = {
  handshakeTimeoutMs: 20_000,
  watchdogGraceMs: 2_000,
  watchdogGraceFactor: 1,
  depthSearchTimeoutMs: 60_000,
}

/** The `go` command for a budget. */
export function goCommand(b: Budget): string {
  if ('movetimeMs' in b) return `go movetime ${b.movetimeMs}`
  const nodes = b.nodes === undefined ? '' : ` nodes ${b.nodes}`
  return b.maxTimeMs === undefined ? `go depth ${b.depth}${nodes}` : `go depth ${b.depth}${nodes} movetime ${b.maxTimeMs}`
}

/**
 * How long to wait for `bestmove` before the engine is declared failed: the
 * requested time limit plus a grace that scales with it,
 * `limit + max(watchdogGraceMs, watchdogGraceFactor * limit)`. A depth
 * search without a time cap gets `depthSearchTimeoutMs`.
 */
export function searchWatchdogMs(b: Budget, options: EngineOptions = {}): number {
  const o = { ...DEFAULT_ENGINE_OPTIONS, ...options }
  const limit = 'movetimeMs' in b ? b.movetimeMs : b.maxTimeMs
  if (limit === undefined) return o.depthSearchTimeoutMs
  return limit + Math.max(o.watchdogGraceMs, o.watchdogGraceFactor * limit)
}

/** Split a UCI move (e2e4, e7e8q) into chess.js move input. */
function uciParts(uci: string): { from: string; to: string; promotion?: string } {
  const out: { from: string; to: string; promotion?: string } = {
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
  }
  if (uci.length > 4) out.promotion = uci[4]
  return out
}

/**
 * Convert a sequence of UCI moves from `fen` to SAN. Stops at the first move
 * that is not legal (the remainder is dropped rather than guessed).
 */
export function uciLineToSan(fen: string, moves: readonly string[]): string[] {
  const chess = new Chess(fen)
  const out: string[] = []
  for (const m of moves) {
    try {
      out.push(chess.move(uciParts(m)).san)
    } catch {
      break
    }
  }
  return out
}

interface Job {
  kind: 'analyse' | 'bot'
  fen: string
  budget: Budget
  elo?: number
  cancelled: boolean
  /** Scored multipv-1 info lines of this search, in arrival order. */
  infos: InfoLine[]
  /** Requested MultiPV (1 for every search except a top-moves analysis). */
  multiPv: number
  /** With multiPv > 1: every info line with a PV, all multipv indices, in arrival order. */
  lines: InfoLine[]
  resolve: (value: Analysis | BotMove) => void
  reject: (err: Error) => void
}

export const DEFAULT_ANALYSIS_BUDGET: Budget = { movetimeMs: 1000 }
export const DEFAULT_BOT_BUDGET: Budget = { movetimeMs: 1000 }

export class Engine {
  private readonly worker: EngineWorker
  private readonly options = new Map<string, SpinOption>()
  private readonly optionNames = new Set<string>()
  private name: string | null = null
  private readonly ready: Promise<void>
  private isReady = false
  private active: Job | null = null
  private next: Job | null = null
  private disposed = false
  private onUciOk: (() => void) | null = null
  private onReadyOk: (() => void) | null = null
  private rejectReady: ((err: Error) => void) | null = null
  private readonly opts: Required<EngineOptions>
  /** Set once the worker failed; every request then rejects with it. */
  private failure: EngineFailedError | null = null
  private watchdog: ReturnType<typeof setTimeout> | null = null
  /** `ucinewgame` requested; sent when the engine is next idle. */
  private newGamePending = false
  /** Waiting for the `readyok` that follows `ucinewgame`. */
  private awaitingReadyOk = false
  /** The MultiPV value last sent (the engine default is 1). */
  private multiPvSent = 1
  /** Request promise -> its job, for `cancelRequest` (T-222). */
  private readonly jobs = new WeakMap<Promise<unknown>, Job>()

  constructor(factory: WorkerFactory, options: EngineOptions = {}) {
    this.opts = { ...DEFAULT_ENGINE_OPTIONS, ...options }
    this.ready = new Promise<void>((resolve, reject) => {
      this.rejectReady = reject
      this.onUciOk = () => {
        this.onUciOk = null
        this.onReadyOk = () => {
          this.onReadyOk = null
          this.rejectReady = null
          this.isReady = true
          this.disarm()
          resolve()
          this.pump()
        }
        this.worker.send('isready')
      }
    })
    // whenReady() callers still see the rejection; this only stops an
    // "unhandled rejection" when nobody awaits readiness.
    this.ready.catch(() => {})
    let worker: EngineWorker
    let startError: string | null = null
    try {
      worker = factory()
    } catch (e) {
      startError = e instanceof Error ? e.message : String(e)
      worker = { send: () => {}, onLine: () => {}, terminate: () => {} }
    }
    this.worker = worker
    this.worker.onLine((line) => this.handleLine(line))
    this.worker.onError?.((message) => this.fail(message))
    if (startError !== null) {
      this.fail(startError)
      return
    }
    this.arm(this.opts.handshakeTimeoutMs, 'no uciok/readyok from the engine')
    this.worker.send('uci')
  }

  /**
   * Resolves after the `uci`/`uciok` and `isready`/`readyok` handshake;
   * rejects with EngineFailedError if the worker fails first.
   */
  whenReady(): Promise<void> {
    return this.ready
  }

  /** The failure that made the engine unusable, or null. */
  failed(): EngineFailedError | null {
    return this.failure
  }

  /** A spin option as advertised by the engine's `uci` response. */
  spinOption(name: string): SpinOption | undefined {
    return this.options.get(name)
  }

  /** The engine's name from its `uci` response (`id name`), or null until it is known (T-302). */
  engineName(): string | null {
    return this.name
  }

  /** UCI_Elo range advertised by the engine, or null if it has no such option. */
  eloRange(): { min: number; max: number } | null {
    const o = this.options.get('UCI_Elo')
    return o ? { min: o.min, max: o.max } : null
  }

  analyse(fen: string, budget: Budget = DEFAULT_ANALYSIS_BUDGET, options: AnalyseOptions = {}): Promise<Analysis> {
    const multiPv = Math.max(1, Math.floor(options.multiPv ?? 1))
    return this.submit({ kind: 'analyse', fen, budget, multiPv }) as Promise<Analysis>
  }

  /**
   * Strength-limited move. `elo` must be an integer inside `eloRange()`;
   * otherwise the promise rejects (no silent clamping).
   */
  botMove(fen: string, elo: number, budget: Budget = DEFAULT_BOT_BUDGET): Promise<BotMove> {
    return this.submit({ kind: 'bot', fen, budget, elo }) as Promise<BotMove>
  }

  /** Cancel the running and any queued request (e.g. on undo or new game). */
  cancel(): void {
    if (this.next) {
      this.next.reject(new EngineCancelledError())
      this.next = null
    }
    const a = this.active
    if (a && !a.cancelled) {
      a.cancelled = true
      this.worker.send('stop')
      a.reject(new EngineCancelledError())
    }
  }

  /**
   * Cancel one request (T-222): the promise returned by `analyse` or
   * `botMove`. A queued request is rejected; the running one is stopped
   * (`stop`, its `bestmove` is ignored) and rejected with
   * EngineCancelledError. Any other request is left alone. Returns false
   * when that request is already finished or unknown.
   */
  cancelRequest(request: Promise<unknown>): boolean {
    const job = this.jobs.get(request)
    if (!job) return false
    if (this.next === job) {
      this.next = null
      job.reject(new EngineCancelledError())
      return true
    }
    if (this.active === job && !job.cancelled) {
      job.cancelled = true
      this.worker.send('stop')
      job.reject(new EngineCancelledError())
      return true
    }
    return false
  }

  /**
   * Start a new game: cancel any request and send `ucinewgame` (followed by
   * `isready`, as the UCI protocol asks) once the engine is idle. Requests
   * made afterwards are sent only after the engine's `readyok`.
   */
  newGame(): void {
    if (this.disposed || this.failure) return
    this.cancel()
    this.newGamePending = true
    this.pump()
  }

  dispose(): void {
    this.cancel()
    this.disposed = true
    this.disarm()
    this.worker.terminate()
  }

  /** Mark the engine as failed: reject everything pending and stop the worker. */
  private fail(reason: string): void {
    if (this.failure || this.disposed) return
    const err = new EngineFailedError(reason)
    this.failure = err
    this.disarm()
    this.rejectReady?.(err)
    this.rejectReady = null
    const jobs = [this.active, this.next]
    this.active = null
    this.next = null
    for (const j of jobs) j?.reject(err)
    try {
      this.worker.terminate()
    } catch {
      // the worker is already gone
    }
  }

  private arm(ms: number, reason: string): void {
    this.disarm()
    this.watchdog = setTimeout(() => {
      this.watchdog = null
      this.fail(`${reason} within ${ms} ms`)
    }, ms)
  }

  private disarm(): void {
    if (this.watchdog !== null) clearTimeout(this.watchdog)
    this.watchdog = null
  }

  /** Why `elo` cannot be used for a bot move, or null if it can. */
  private eloError(elo: number | undefined): Error | null {
    const range = this.eloRange()
    if (!this.optionNames.has('UCI_LimitStrength') || !range) {
      return new Error('engine does not advertise UCI_LimitStrength/UCI_Elo')
    }
    const e = elo ?? NaN
    if (!Number.isInteger(e) || e < range.min || e > range.max) {
      return new RangeError(`elo ${e} outside engine range ${range.min}..${range.max}`)
    }
    return null
  }

  private submit(
    spec: Pick<Job, 'kind' | 'fen' | 'budget' | 'elo'> & { multiPv?: number },
  ): Promise<Analysis | BotMove> {
    if (this.disposed) return Promise.reject(new Error('engine disposed'))
    if (this.failure) return Promise.reject(this.failure)
    try {
      new Chess(spec.fen)
    } catch (e) {
      return Promise.reject(e instanceof Error ? e : new Error(String(e)))
    }
    // An invalid bot request is rejected before it can cancel the running
    // search. (Before the handshake the range is unknown; such a request is
    // validated when it starts, and nothing is running yet anyway.)
    if (spec.kind === 'bot' && this.isReady) {
      const err = this.eloError(spec.elo)
      if (err) return Promise.reject(err)
    }
    this.cancel()
    const made: { job?: Job } = {}
    const promise = new Promise<Analysis | BotMove>((resolve, reject) => {
      made.job = { ...spec, multiPv: spec.multiPv ?? 1, cancelled: false, infos: [], lines: [], resolve, reject }
    })
    const job = made.job as Job // the executor runs synchronously
    this.jobs.set(promise, job)
    this.next = job
    this.pump()
    return promise
  }

  /** Start the queued job if the engine is idle and initialised. */
  private pump(): void {
    if (!this.isReady || this.active || this.disposed || this.failure || this.awaitingReadyOk) return
    if (this.newGamePending) {
      this.newGamePending = false
      this.awaitingReadyOk = true
      this.worker.send('ucinewgame')
      this.worker.send('isready')
      this.arm(this.opts.handshakeTimeoutMs, 'no readyok after ucinewgame')
      return
    }
    if (!this.next) return
    const job = this.next
    this.next = null
    const limit = this.optionNames.has('UCI_LimitStrength')
    if (job.kind === 'bot') {
      const err = this.eloError(job.elo)
      if (err) {
        job.reject(err)
        return this.pump()
      }
      this.worker.send('setoption name UCI_LimitStrength value true')
      this.worker.send(`setoption name UCI_Elo value ${job.elo}`)
    } else {
      if (limit) this.worker.send('setoption name UCI_LimitStrength value false')
      // Determinism (T-202): clear the hash table and search histories before
      // every analysis, so a depth-limited result depends only on the
      // position, not on earlier searches (bot moves, other positions). In
      // Stockfish sf_19 the `Clear Hash` button calls `search_clear()`
      // (engine.cpp), which clears the transposition table and the threads'
      // search state. Sent only when the engine advertises the option.
      if (this.optionNames.has('Clear Hash')) this.worker.send('setoption name Clear Hash')
    }
    // MultiPV (T-212): only a top-moves analysis asks for more than one line;
    // the option is set back to 1 for the next other search. Nothing is sent
    // while it is already at the wanted value, so ordinary searches send the
    // same commands as before.
    const wantPv = job.kind === 'analyse' ? job.multiPv : 1
    if (wantPv !== this.multiPvSent && this.optionNames.has('MultiPV')) {
      this.worker.send(`setoption name MultiPV value ${wantPv}`)
      this.multiPvSent = wantPv
    }
    this.active = job
    this.worker.send(`position fen ${job.fen}`)
    const b = job.budget
    this.worker.send(goCommand(b))
    // Watchdog: a search that never reports `bestmove` fails the engine
    // instead of leaving the caller waiting forever. The grace scales with
    // the requested limit (searchWatchdogMs).
    this.arm(searchWatchdogMs(b, this.opts), 'no bestmove')
  }

  private handleLine(line: string): void {
    if (this.failure || this.disposed) return
    const trimmed = line.trim()
    if (trimmed === 'uciok') return this.onUciOk?.()
    if (trimmed === 'readyok') {
      if (this.onReadyOk) return this.onReadyOk()
      if (this.awaitingReadyOk) {
        this.awaitingReadyOk = false
        this.disarm()
        this.pump()
      }
      return
    }
    const idName = parseIdName(trimmed)
    if (idName !== null) {
      this.name = idName
      return
    }
    const decl = parseOptionDecl(trimmed)
    if (decl) {
      this.optionNames.add(decl.name)
      const spin = parseSpinOption(trimmed)
      if (spin) this.options.set(spin.name, spin)
      return
    }
    const info = parseInfo(trimmed)
    if (info) {
      const a = this.active
      if (!a || a.cancelled) return
      if (a.multiPv > 1 && info.score !== undefined && info.pv.length > 0) a.lines.push(info)
      if (info.multipv !== undefined && info.multipv !== 1) return
      if (info.score === undefined) return
      a.infos.push(info)
      return
    }
    const bm = parseBestMove(trimmed)
    if (bm) {
      // Each `go` yields exactly one `bestmove`; it belongs to the active job.
      const job = this.active
      this.active = null
      if (job) this.disarm()
      if (job && !job.cancelled) this.finish(job, bm.bestmove)
      this.pump()
    }
  }

  private finish(job: Job, bestUci: string | null): void {
    let bestMove: EngineMove | null = null
    if (bestUci) {
      const [san] = uciLineToSan(job.fen, [bestUci])
      if (san === undefined) {
        job.reject(new Error(`engine returned illegal move ${bestUci} for ${job.fen}`))
        return
      }
      bestMove = { uci: bestUci, san }
    }
    if (job.kind === 'bot') {
      if (!bestMove) job.reject(new Error(`no legal move in ${job.fen}`))
      else job.resolve({ ...bestMove, fen: job.fen })
      return
    }
    if (job.infos.length === 0) {
      job.reject(new Error(`engine sent no score for ${job.fen}`))
      return
    }
    const info = pickInfo(job.infos, bestUci)
    if (!info?.score) {
      // No reported line starts with the final best move: do not attach a
      // score or PV that belongs to a different move.
      job.resolve({
        fen: job.fen,
        score: null,
        bestMove,
        pv: bestMove ? [bestMove.san] : [],
        depth: 0,
      })
      return
    }
    const result: Analysis = {
      fen: job.fen,
      score: toWhitePov(info.score, sideToMove(job.fen)),
      bestMove,
      pv: uciLineToSan(job.fen, info.pv),
      depth: info.depth ?? 0,
    }
    // A depth-limited search whose result is shallower than requested (the
    // wall-clock cap stopped it, or pickInfo fell back to an earlier line):
    // record the requested depth. `depth` above is the depth actually used,
    // so the shallower-search rule in src/coach/feedback.ts applies to it.
    const b = job.budget
    if (bestMove && 'depth' in b && result.depth < b.depth) result.targetDepth = b.depth
    if (job.multiPv > 1) {
      const hasMultiPv = this.optionNames.has('MultiPV')
      result.topMoves = hasMultiPv ? topMovesFrom(job.lines, job.fen, job.multiPv) : null
      result.topLines = hasMultiPv ? topLinesFrom(job.lines, job.fen, job.multiPv, stoppedEarly(job)) : null
    }
    job.resolve(result)
  }
}

/**
 * The first moves (SAN) of the top lines of a MultiPV search, best first,
 * from the deepest depth at which every line 1..min(multiPv, legal moves)
 * was reported (the last report per line at that depth). null when no depth
 * is complete.
 */
export function topMovesFrom(lines: readonly InfoLine[], fen: string, multiPv: number): string[] | null {
  const want = Math.min(multiPv, new Chess(fen).moves().length)
  if (want === 0) return null
  const depths = [...new Set(lines.map((l) => l.depth ?? 0))].sort((a, b) => b - a)
  for (const d of depths) {
    const byIndex = new Map<number, InfoLine>()
    for (const l of lines) if ((l.depth ?? 0) === d) byIndex.set(l.multipv ?? 1, l)
    const sans: string[] = []
    for (let k = 1; k <= want; k++) {
      const l = byIndex.get(k)
      const san = l ? uciLineToSan(fen, l.pv.slice(0, 1))[0] : undefined
      if (san === undefined) break
      sans.push(san)
    }
    if (sans.length === want) return sans
  }
  return null
}

/**
 * Whether a depth-limited MultiPV search ended before its depth (T-222): the
 * deepest reported depth is below the requested one, or the node limit was
 * reached (Stockfish stops once its node count reaches the limit, so the
 * last reported count is at least the limit).
 */
function stoppedEarly(job: Job): boolean {
  const b = job.budget
  if (!('depth' in b)) return true
  let depth = 0
  let nodes = 0
  for (const l of job.lines) {
    depth = Math.max(depth, l.depth ?? 0)
    nodes = Math.max(nodes, l.nodes ?? 0)
  }
  return depth < b.depth || (b.nodes !== undefined && nodes >= b.nodes)
}

/**
 * The top lines of a MultiPV search (T-222), all from one completed
 * iteration: the deepest depth D at which every line 1..min(multiPv, legal
 * moves) has an exact score and a legal first move, using only info lines
 * that arrived before any line of a greater depth. (When a node limit stops
 * Stockfish inside an iteration it prints all lines once more, the ones not
 * yet searched with the previous depth and score; those late lines are
 * skipped, so lines of different iterations are never mixed.) For each line
 * the last exact report of that iteration is used. Lines whose first moves
 * repeat make the iteration unusable. null when no iteration is complete.
 *
 * `interrupted`: the search was stopped by a limit other than its depth
 * (e.g. the node limit). The deepest iteration is then dropped as a whole:
 * Stockfish's final report for a stopped iteration can give lines that were
 * only partly searched the current depth, so it is not a complete iteration.
 */
export function topLinesFrom(lines: readonly InfoLine[], fen: string, multiPv: number, interrupted = false): TopLines | null {
  const want = Math.min(multiPv, new Chess(fen).moves().length)
  if (want === 0) return null
  const stm = sideToMove(fen)
  // Per depth: the last exact line per multipv index, in-iteration lines only.
  const byDepth = new Map<number, Map<number, InfoLine>>()
  let maxDepth = 0
  for (const l of lines) {
    const d = l.depth ?? 0
    if (d < maxDepth) continue // a late report of an earlier iteration
    maxDepth = d
    if (l.bound !== 'exact' || l.score === undefined || l.pv.length === 0) continue
    let m = byDepth.get(d)
    if (!m) byDepth.set(d, (m = new Map()))
    m.set(l.multipv ?? 1, l)
  }
  if (interrupted) byDepth.delete(maxDepth)
  const depths = [...byDepth.keys()].sort((a, b) => b - a)
  for (const d of depths) {
    const byIndex = byDepth.get(d)!
    const out: EngineLine[] = []
    const seen = new Set<string>()
    for (let k = 1; k <= want; k++) {
      const l = byIndex.get(k)
      if (!l || l.score === undefined) break
      const pv = uciLineToSan(fen, l.pv)
      if (pv.length === 0 || seen.has(l.pv[0])) break
      seen.add(l.pv[0])
      out.push({ move: { uci: l.pv[0], san: pv[0] }, scoreStm: l.score, score: toWhitePov(l.score, stm), pv })
    }
    if (out.length === want) return { depth: d, lines: out }
  }
  return null
}

/**
 * Choose the info line whose score and PV describe `bestUci`.
 *
 * Preference: the last exact (non-bound) line, then the last bound line. When
 * there is a best move, only lines whose PV starts with it qualify, so a
 * search stopped during a partial iteration (where `bestmove` can differ from
 * the PV head of the last info line) falls back to the last line that does
 * describe the best move. Returns undefined when no line qualifies.
 *
 * The fallback can pick a shallow exact line (e.g. depth 5 when the engine
 * reached depth 14 with a different PV head): the returned line's depth is
 * reported as `Analysis.depth`, and callers should check it.
 */
export function pickInfo(infos: readonly InfoLine[], bestUci: string | null): InfoLine | undefined {
  const matches = bestUci === null ? infos : infos.filter((i) => i.pv[0] === bestUci)
  const scored = matches.filter((i) => i.score !== undefined)
  for (let i = scored.length - 1; i >= 0; i--) if (scored[i].bound === 'exact') return scored[i]
  return scored[scored.length - 1]
}
