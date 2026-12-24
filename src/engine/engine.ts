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
 * - Scores are returned from White's point of view.
 * - Bot strength uses Stockfish's own UCI_LimitStrength + UCI_Elo options. The
 *   accepted ELO range is read from the engine's `uci` response at runtime
 *   (`eloRange()`), not assumed.
 */
import { Chess } from 'chess.js'
import {
  parseBestMove,
  parseInfo,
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
  terminate(): void
}

export type WorkerFactory = () => EngineWorker

/** Adapt a browser Web Worker that posts UCI output as strings. */
export function fromWebWorker(worker: Worker): EngineWorker {
  return {
    send: (command) => worker.postMessage(command),
    onLine: (handler) => {
      worker.onmessage = (e: MessageEvent) => {
        const data: unknown = e.data
        if (typeof data !== 'string') return
        for (const line of data.split(/\r?\n/)) if (line.trim()) handler(line)
      }
    },
    terminate: () => worker.terminate(),
  }
}

export type Budget = { movetimeMs: number } | { depth: number }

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
  resolve: (value: Analysis | BotMove) => void
  reject: (err: Error) => void
}

export const DEFAULT_ANALYSIS_BUDGET: Budget = { movetimeMs: 1000 }
export const DEFAULT_BOT_BUDGET: Budget = { movetimeMs: 1000 }

export class Engine {
  private readonly worker: EngineWorker
  private readonly options = new Map<string, SpinOption>()
  private readonly optionNames = new Set<string>()
  private readonly ready: Promise<void>
  private isReady = false
  private active: Job | null = null
  private next: Job | null = null
  private disposed = false
  private onUciOk: (() => void) | null = null
  private onReadyOk: (() => void) | null = null

  constructor(factory: WorkerFactory) {
    this.worker = factory()
    this.worker.onLine((line) => this.handleLine(line))
    this.ready = new Promise<void>((resolve) => {
      this.onUciOk = () => {
        this.onUciOk = null
        this.onReadyOk = () => {
          this.onReadyOk = null
          this.isReady = true
          resolve()
          this.pump()
        }
        this.worker.send('isready')
      }
    })
    this.worker.send('uci')
  }

  /** Resolves after the `uci`/`uciok` and `isready`/`readyok` handshake. */
  whenReady(): Promise<void> {
    return this.ready
  }

  /** A spin option as advertised by the engine's `uci` response. */
  spinOption(name: string): SpinOption | undefined {
    return this.options.get(name)
  }

  /** UCI_Elo range advertised by the engine, or null if it has no such option. */
  eloRange(): { min: number; max: number } | null {
    const o = this.options.get('UCI_Elo')
    return o ? { min: o.min, max: o.max } : null
  }

  analyse(fen: string, budget: Budget = DEFAULT_ANALYSIS_BUDGET): Promise<Analysis> {
    return this.submit({ kind: 'analyse', fen, budget }) as Promise<Analysis>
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

  dispose(): void {
    this.cancel()
    this.disposed = true
    this.worker.terminate()
  }

  private submit(
    spec: Pick<Job, 'kind' | 'fen' | 'budget' | 'elo'>,
  ): Promise<Analysis | BotMove> {
    if (this.disposed) return Promise.reject(new Error('engine disposed'))
    try {
      new Chess(spec.fen)
    } catch (e) {
      return Promise.reject(e instanceof Error ? e : new Error(String(e)))
    }
    this.cancel()
    return new Promise((resolve, reject) => {
      this.next = { ...spec, cancelled: false, infos: [], resolve, reject }
      this.pump()
    })
  }

  /** Start the queued job if the engine is idle and initialised. */
  private pump(): void {
    if (!this.isReady || this.active || !this.next || this.disposed) return
    const job = this.next
    this.next = null
    const limit = this.optionNames.has('UCI_LimitStrength')
    if (job.kind === 'bot') {
      const range = this.eloRange()
      if (!limit || !range) {
        job.reject(new Error('engine does not advertise UCI_LimitStrength/UCI_Elo'))
        return this.pump()
      }
      const elo = job.elo ?? NaN
      if (!Number.isInteger(elo) || elo < range.min || elo > range.max) {
        job.reject(new RangeError(`elo ${elo} outside engine range ${range.min}..${range.max}`))
        return this.pump()
      }
      this.worker.send('setoption name UCI_LimitStrength value true')
      this.worker.send(`setoption name UCI_Elo value ${elo}`)
    } else if (limit) {
      this.worker.send('setoption name UCI_LimitStrength value false')
    }
    this.active = job
    this.worker.send(`position fen ${job.fen}`)
    const b = job.budget
    this.worker.send('movetimeMs' in b ? `go movetime ${b.movetimeMs}` : `go depth ${b.depth}`)
  }

  private handleLine(line: string): void {
    const trimmed = line.trim()
    if (trimmed === 'uciok') return this.onUciOk?.()
    if (trimmed === 'readyok') return this.onReadyOk?.()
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
    job.resolve({
      fen: job.fen,
      score: toWhitePov(info.score, sideToMove(job.fen)),
      bestMove,
      pv: uciLineToSan(job.fen, info.pv),
      depth: info.depth ?? 0,
    })
  }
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
