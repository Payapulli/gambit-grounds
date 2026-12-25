import { Chess } from 'chess.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  Engine,
  EngineCancelledError,
  EngineFailedError,
  fromWebWorker,
  goCommand,
  pickInfo,
  searchWatchdogMs,
  uciLineToSan,
  type EngineWorker,
} from './engine'
import { moveFeedback } from '../coach/feedback'
import { ANALYSIS_BUDGET } from '../coach/session'
import { engineWorkerUrl } from './browser'
import { parseInfo, type InfoLine } from './uci'

/*
 * Fake UCI worker: records commands and lets the test emit engine output.
 * No real engine runs in unit tests. The option ranges and scores emitted
 * below are TEST DATA only; they are not Stockfish's real UCI_Elo range or
 * evaluations (those are checked against the real engine in e2e).
 */
class FakeWorker implements EngineWorker {
  sent: string[] = []
  terminated = false
  private handler: ((line: string) => void) | null = null
  send(command: string): void {
    this.sent.push(command)
  }
  onLine(handler: (line: string) => void): void {
    this.handler = handler
  }
  terminate(): void {
    this.terminated = true
  }
  emit(...lines: string[]): void {
    for (const l of lines) this.handler?.(l)
  }
  /** Commands sent since the last call. */
  drain(): string[] {
    const out = this.sent
    this.sent = []
    return out
  }
}

const TEST_ELO_OPTION = 'option name UCI_Elo type spin default 1500 min 1000 max 2000'

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
// Position after 1.f3 e5 2.g4 Qh4# (White is checkmated, White to move).
const MATED = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3'

async function readyEngine(withLimit = true): Promise<{ engine: Engine; w: FakeWorker }> {
  const w = new FakeWorker()
  const engine = new Engine(() => w)
  expect(w.drain()).toEqual(['uci'])
  w.emit('id name FakeFish', 'option name Hash type spin default 16 min 1 max 1024')
  if (withLimit) w.emit('option name UCI_LimitStrength type check default false', TEST_ELO_OPTION)
  w.emit('uciok')
  expect(w.drain()).toEqual(['isready'])
  w.emit('readyok')
  await engine.whenReady()
  return { engine, w }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('uciLineToSan', () => {
  it('converts UCI moves to SAN, including promotion', () => {
    expect(uciLineToSan(AFTER_E4, ['e7e5', 'g1f3', 'b8c6'])).toEqual(['e5', 'Nf3', 'Nc6'])
    expect(uciLineToSan('8/4P3/8/8/8/8/k7/4K3 w - - 0 1', ['e7e8q'])).toEqual(['e8=Q'])
  })

  it('stops at the first illegal move', () => {
    expect(uciLineToSan(START, ['e2e4', 'e2e4', 'd7d5'])).toEqual(['e4'])
  })
})

describe('pickInfo', () => {
  const lines = (...ls: string[]): InfoLine[] => ls.map((l) => parseInfo(l) as InfoLine)
  it('returns the last exact line whose pv starts with the best move', () => {
    const infos = lines(
      'info depth 5 score cp 10 pv e2e4',
      'info depth 6 score cp 12 pv e2e4',
      'info depth 7 score cp 50 pv d2d4',
    )
    expect(pickInfo(infos, 'e2e4')?.depth).toBe(6)
    expect(pickInfo(infos, 'd2d4')?.depth).toBe(7)
  })
  it('prefers an older exact line over a newer bound line for the same move', () => {
    const infos = lines('info depth 5 score cp 10 pv e2e4', 'info depth 6 score cp 40 lowerbound pv e2e4')
    expect(pickInfo(infos, 'e2e4')?.depth).toBe(5)
  })
  it('returns undefined when no line describes the best move', () => {
    expect(pickInfo(lines('info depth 5 score cp 10 pv e2e4'), 'g1f3')).toBeUndefined()
  })
  it('with no best move (checkmate/stalemate) accepts any line', () => {
    expect(pickInfo(lines('info depth 0 score mate 0'), null)?.score).toEqual({ mate: 0 })
  })
})

describe('Engine handshake', () => {
  it('waits for uciok and readyok, and exposes the advertised UCI_Elo range', async () => {
    const { engine } = await readyEngine()
    expect(engine.eloRange()).toEqual({ min: 1000, max: 2000 })
    expect(engine.spinOption('Hash')?.max).toBe(1024)
  })

  it('does not send a search before the engine is ready', async () => {
    const w = new FakeWorker()
    const engine = new Engine(() => w)
    void engine.analyse(START).catch(() => {})
    expect(w.drain()).toEqual(['uci'])
    w.emit('uciok')
    expect(w.drain()).toEqual(['isready'])
    w.emit('readyok')
    expect(w.drain()).toEqual(['position fen ' + START, 'go movetime 1000'])
  })
})

describe('Engine.analyse', () => {
  let engine: Engine
  let w: FakeWorker
  beforeEach(async () => {
    ;({ engine, w } = await readyEngine())
  })

  it('sends position and go, and returns score, best move, SAN pv and depth', async () => {
    const p = engine.analyse(START, { depth: 12 })
    expect(w.drain()).toEqual([
      'setoption name UCI_LimitStrength value false',
      'position fen ' + START,
      'go depth 12',
    ])
    w.emit(
      'info depth 11 multipv 1 score cp 25 nodes 1 nps 1 time 1 pv d2d4 d7d5',
      'info depth 12 multipv 1 score cp 30 nodes 2 nps 1 time 2 pv e2e4 e7e5 g1f3',
      'bestmove e2e4 ponder e7e5',
    )
    await expect(p).resolves.toEqual({
      fen: START,
      score: { cp: 30 },
      bestMove: { uci: 'e2e4', san: 'e4' },
      pv: ['e4', 'e5', 'Nf3'],
      depth: 12,
    })
  })

  it('normalises scores to White when Black is to move', async () => {
    const p = engine.analyse(AFTER_E4)
    w.emit('info depth 8 multipv 1 score cp 40 pv e7e5', 'bestmove e7e5')
    await expect(p).resolves.toMatchObject({ score: { cp: -40 }, pv: ['e5'] })
    const q = engine.analyse(AFTER_E4)
    w.emit('info depth 8 multipv 1 score mate -2 pv e7e5', 'bestmove e7e5')
    await expect(q).resolves.toMatchObject({ score: { mate: 2 } })
  })

  it('prefers the last exact score over later lowerbound/upperbound lines', async () => {
    const p = engine.analyse(START)
    w.emit(
      'info depth 10 multipv 1 score cp 20 pv e2e4',
      'info depth 11 multipv 1 score cp 60 lowerbound pv d2d4',
      'info depth 11 multipv 1 score cp 5 upperbound pv c2c4',
      'bestmove e2e4',
    )
    await expect(p).resolves.toMatchObject({ score: { cp: 20 }, depth: 10, pv: ['e4'] })
  })

  it('falls back to a bound line when no exact score was sent', async () => {
    const p = engine.analyse(START)
    w.emit('info depth 4 multipv 1 score cp 15 lowerbound pv g1f3', 'bestmove g1f3')
    await expect(p).resolves.toMatchObject({ score: { cp: 15 }, depth: 4 })
  })

  it('ignores multipv lines other than the first', async () => {
    const p = engine.analyse(START)
    w.emit(
      'info depth 6 multipv 1 score cp 10 pv e2e4',
      'info depth 6 multipv 2 score cp -90 pv a2a3',
      'bestmove e2e4',
    )
    await expect(p).resolves.toMatchObject({ score: { cp: 10 } })
  })

  it('handles bestmove (none) in a checkmated position', async () => {
    expect(new Chess(MATED).isCheckmate()).toBe(true)
    const p = engine.analyse(MATED)
    w.emit('info depth 0 score mate 0', 'bestmove (none)')
    await expect(p).resolves.toEqual({ fen: MATED, score: { mate: 0 }, bestMove: null, pv: [], depth: 0 })
  })

  // T-104 review follow-up: score and pv must describe bestMove. Fake
  // transcripts of a search stopped during a partial iteration.
  it('stopped partial iteration: falls back to the last complete line whose pv starts with bestmove', async () => {
    const p = engine.analyse(START)
    w.emit(
      'info depth 12 multipv 1 score cp 30 pv e2e4 e7e5',
      'info depth 13 multipv 1 score cp 35 pv e2e4 c7c5 g1f3',
      'info depth 14 multipv 1 score cp 80 pv d2d4 d7d5',
      'bestmove e2e4 ponder c7c5',
    )
    const a = await p
    expect(a).toEqual({
      fen: START,
      score: { cp: 35 },
      bestMove: { uci: 'e2e4', san: 'e4' },
      pv: ['e4', 'c5', 'Nf3'],
      depth: 13,
    })
    expect(a.pv[0]).toBe(a.bestMove?.san)
  })

  it('stopped partial iteration: uses a bound line for bestmove when it is the only line for that move', async () => {
    const p = engine.analyse(START)
    w.emit(
      'info depth 10 multipv 1 score cp 20 pv e2e4',
      'info depth 11 multipv 1 score cp 45 lowerbound pv d2d4 d7d5',
      'bestmove d2d4',
    )
    await expect(p).resolves.toMatchObject({ score: { cp: 45 }, pv: ['d4', 'd5'], depth: 11 })
  })

  it('stopped partial iteration: score is null (unknown) and depth 0 when no line starts with bestmove', async () => {
    const p = engine.analyse(START)
    w.emit('info depth 9 multipv 1 score cp 25 pv e2e4 e7e5', 'bestmove g1f3')
    await expect(p).resolves.toEqual({
      fen: START,
      score: null,
      bestMove: { uci: 'g1f3', san: 'Nf3' },
      pv: ['Nf3'],
      depth: 0,
    })
  })

  it('stopped partial iteration: depth reports the (shallower) fallback line, not the deepest iteration', async () => {
    const p = engine.analyse(START)
    w.emit(
      'info depth 5 multipv 1 score cp 20 pv e2e4 e7e5',
      'info depth 14 multipv 1 score cp 45 pv d2d4 d7d5',
      'bestmove e2e4',
    )
    await expect(p).resolves.toMatchObject({ score: { cp: 20 }, pv: ['e4', 'e5'], depth: 5 })
  })

  it('rejects an illegal best move instead of guessing', async () => {
    const p = engine.analyse(START)
    w.emit('info depth 1 score cp 0 pv e2e5', 'bestmove e2e5')
    await expect(p).rejects.toThrow(/illegal move e2e5/)
  })

  it('rejects an invalid FEN without sending anything', async () => {
    await expect(engine.analyse('not a fen')).rejects.toThrow()
    expect(w.drain()).toEqual([])
  })
})

describe('Engine cancellation and stale results', () => {
  let engine: Engine
  let w: FakeWorker
  beforeEach(async () => {
    ;({ engine, w } = await readyEngine())
  })

  it('cancel() sends stop, rejects the request and ignores its bestmove', async () => {
    const p = engine.analyse(START)
    w.drain()
    engine.cancel()
    expect(w.drain()).toEqual(['stop'])
    await expect(p).rejects.toBeInstanceOf(EngineCancelledError)
    w.emit('info depth 3 score cp 99 pv e2e4', 'bestmove e2e4')
    await flush()
    expect(w.drain()).toEqual([])
  })

  it('a newer request waits for the stopped search to finish and never sees its output', async () => {
    const old = engine.analyse(START)
    w.drain()
    const fresh = engine.analyse(AFTER_E4)
    // Old search is stopped; the new one is not sent until its bestmove.
    expect(w.drain()).toEqual(['stop'])
    await expect(old).rejects.toBeInstanceOf(EngineCancelledError)
    // Late output from the stopped search (for START) must not reach `fresh`.
    w.emit('info depth 15 multipv 1 score cp 777 pv d2d4', 'bestmove d2d4')
    expect(w.drain()).toEqual([
      'setoption name UCI_LimitStrength value false',
      'position fen ' + AFTER_E4,
      'go movetime 1000',
    ])
    w.emit('info depth 9 multipv 1 score cp 20 pv c7c5', 'bestmove c7c5')
    await expect(fresh).resolves.toEqual({
      fen: AFTER_E4,
      score: { cp: -20 },
      bestMove: { uci: 'c7c5', san: 'c5' },
      pv: ['c5'],
      depth: 9,
    })
  })

  it('a queued request superseded before it starts is cancelled and never sent', async () => {
    const a = engine.analyse(START)
    const b = engine.analyse(AFTER_E4)
    const c = engine.botMove(START, 1500)
    await expect(a).rejects.toBeInstanceOf(EngineCancelledError)
    await expect(b).rejects.toBeInstanceOf(EngineCancelledError)
    w.drain()
    w.emit('bestmove e2e4') // the stopped search for `a`
    expect(w.drain()).toEqual([
      'setoption name UCI_LimitStrength value true',
      'setoption name UCI_Elo value 1500',
      'position fen ' + START,
      'go movetime 1000',
    ])
    w.emit('bestmove g1f3')
    await expect(c).resolves.toEqual({ fen: START, uci: 'g1f3', san: 'Nf3' })
  })

  it('cancel() while a newer request waits for a stopping search: both reject, late output starts nothing', async () => {
    const old = engine.analyse(START)
    w.drain()
    const queued = engine.botMove(AFTER_E4, 1500)
    expect(w.drain()).toEqual(['stop'])
    engine.cancel() // e.g. undo / new game before the stopped search reports back
    await expect(old).rejects.toBeInstanceOf(EngineCancelledError)
    await expect(queued).rejects.toBeInstanceOf(EngineCancelledError)
    expect(w.drain()).toEqual([]) // stop was already sent once
    w.emit('info depth 12 multipv 1 score cp 50 pv e2e4', 'bestmove e2e4')
    await flush()
    expect(w.drain()).toEqual([])
    // The engine is usable again and the late line never leaked into it.
    const next = engine.analyse(AFTER_E4)
    expect(w.drain()).toEqual([
      'setoption name UCI_LimitStrength value false',
      'position fen ' + AFTER_E4,
      'go movetime 1000',
    ])
    w.emit('info depth 7 multipv 1 score cp 10 pv e7e5', 'bestmove e7e5')
    await expect(next).resolves.toMatchObject({ fen: AFTER_E4, score: { cp: -10 }, bestMove: { san: 'e5' } })
  })

  it('cancel() with nothing running sends nothing', () => {
    engine.cancel()
    expect(w.drain()).toEqual([])
  })

  it('dispose() terminates the worker and rejects new requests', async () => {
    engine.dispose()
    expect(w.terminated).toBe(true)
    await expect(engine.analyse(START)).rejects.toThrow(/disposed/)
  })
})

describe('Engine.botMove', () => {
  it('sets UCI_LimitStrength and UCI_Elo, then returns the move in UCI and SAN', async () => {
    const { engine, w } = await readyEngine()
    const p = engine.botMove(AFTER_E4, 1200, { movetimeMs: 500 })
    expect(w.drain()).toEqual([
      'setoption name UCI_LimitStrength value true',
      'setoption name UCI_Elo value 1200',
      'position fen ' + AFTER_E4,
      'go movetime 500',
    ])
    w.emit('info depth 5 score cp 10 pv e7e5', 'bestmove e7e5 ponder g1f3')
    await expect(p).resolves.toEqual({ fen: AFTER_E4, uci: 'e7e5', san: 'e5' })
  })

  it('rejects ELO outside the range advertised by the engine, without searching', async () => {
    const { engine, w } = await readyEngine()
    await expect(engine.botMove(START, 999)).rejects.toBeInstanceOf(RangeError)
    await expect(engine.botMove(START, 2001)).rejects.toBeInstanceOf(RangeError)
    await expect(engine.botMove(START, 1500.5)).rejects.toBeInstanceOf(RangeError)
    expect(w.drain()).toEqual([])
    // Boundaries are accepted.
    const p = engine.botMove(START, 1000)
    expect(w.drain()).toContain('setoption name UCI_Elo value 1000')
    w.emit('bestmove e2e4')
    await expect(p).resolves.toMatchObject({ uci: 'e2e4' })
  })

  it('rejects when the engine does not advertise UCI_Elo', async () => {
    const { engine } = await readyEngine(false)
    expect(engine.eloRange()).toBeNull()
    await expect(engine.botMove(START, 1500)).rejects.toThrow(/UCI_Elo/)
  })

  it('rejects when there is no legal move', async () => {
    const { engine, w } = await readyEngine()
    const p = engine.botMove(MATED, 1500)
    w.emit('info depth 0 score mate 0', 'bestmove (none)')
    await expect(p).rejects.toThrow(/no legal move/)
  })

  // T-104 review follow-up: an invalid bot request must not cancel a running analysis.
  it('an out-of-range botMove does not cancel a running analysis', async () => {
    const { engine, w } = await readyEngine()
    const a = engine.analyse(START)
    w.drain()
    await expect(engine.botMove(AFTER_E4, 999)).rejects.toBeInstanceOf(RangeError)
    await expect(engine.botMove(AFTER_E4, 1500.5)).rejects.toBeInstanceOf(RangeError)
    expect(w.drain()).toEqual([]) // no `stop`
    w.emit('info depth 9 multipv 1 score cp 20 pv e2e4', 'bestmove e2e4')
    await expect(a).resolves.toMatchObject({ fen: START, score: { cp: 20 } })
  })
})

/** Fake worker that can also report a fatal error (load failure / crash). */
class FailingWorker extends FakeWorker {
  private errorHandler: ((message: string) => void) | null = null
  onError(handler: (message: string) => void): void {
    this.errorHandler = handler
  }
  crash(message = 'boom'): void {
    this.errorHandler?.(message)
  }
}

async function readyFailingEngine(): Promise<{ engine: Engine; w: FailingWorker }> {
  const w = new FailingWorker()
  const engine = new Engine(() => w, { handshakeTimeoutMs: 1000, watchdogGraceMs: 500, depthSearchTimeoutMs: 2000 })
  w.emit('option name UCI_LimitStrength type check default false', TEST_ELO_OPTION, 'uciok')
  w.emit('readyok')
  await engine.whenReady()
  w.drain()
  return { engine, w }
}

describe('Engine failure handling (worker onerror + watchdog)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('a worker load failure rejects whenReady and every pending and later request', async () => {
    const w = new FailingWorker()
    const engine = new Engine(() => w)
    const p = engine.analyse(START)
    w.crash('Failed to load worker script')
    await expect(engine.whenReady()).rejects.toBeInstanceOf(EngineFailedError)
    await expect(p).rejects.toBeInstanceOf(EngineFailedError)
    await expect(p).rejects.toThrow(/Failed to load worker script/)
    await expect(engine.botMove(START, 1500)).rejects.toBeInstanceOf(EngineFailedError)
    expect(engine.failed()).toBeInstanceOf(EngineFailedError)
    expect(w.terminated).toBe(true)
  })

  it('a factory that throws (e.g. bad worker URL) fails the engine instead of throwing', async () => {
    const engine = new Engine(() => {
      throw new Error('bad url')
    })
    await expect(engine.whenReady()).rejects.toThrow(/bad url/)
    await expect(engine.analyse(START)).rejects.toBeInstanceOf(EngineFailedError)
  })

  it('a crash during a search rejects the running and the queued request', async () => {
    const { engine, w } = await readyFailingEngine()
    const running = engine.analyse(START)
    const queued = engine.botMove(AFTER_E4, 1500)
    await expect(running).rejects.toBeInstanceOf(EngineCancelledError)
    w.crash('RuntimeError: unreachable')
    await expect(queued).rejects.toBeInstanceOf(EngineFailedError)
    // Late output after the crash is ignored and starts nothing.
    w.drain()
    w.emit('bestmove e2e4')
    expect(w.drain()).toEqual([])
  })

  it('watchdog: no uciok/readyok within the handshake timeout fails the engine', async () => {
    vi.useFakeTimers()
    const w = new FailingWorker()
    const engine = new Engine(() => w, { handshakeTimeoutMs: 1000 })
    const p = engine.analyse(START)
    p.catch(() => {})
    vi.advanceTimersByTime(999)
    expect(engine.failed()).toBeNull()
    vi.advanceTimersByTime(1)
    await expect(p).rejects.toBeInstanceOf(EngineFailedError)
    await expect(p).rejects.toThrow(/uciok/)
  })

  it('watchdog: a search with no bestmove within movetime + grace fails the engine', async () => {
    const { engine, w } = await readyFailingEngine()
    vi.useFakeTimers()
    const p = engine.analyse(START, { movetimeMs: 300 })
    p.catch(() => {})
    expect(w.drain()).toContain('go movetime 300')
    vi.advanceTimersByTime(799)
    expect(engine.failed()).toBeNull()
    vi.advanceTimersByTime(1)
    await expect(p).rejects.toBeInstanceOf(EngineFailedError)
    await expect(p).rejects.toThrow(/no bestmove/)
    expect(w.terminated).toBe(true)
  })

  it('watchdog: a stopped search that never sends bestmove fails the queued request', async () => {
    const { engine, w } = await readyFailingEngine()
    vi.useFakeTimers()
    const old = engine.analyse(START, { movetimeMs: 300 })
    old.catch(() => {})
    const next = engine.analyse(AFTER_E4)
    next.catch(() => {})
    expect(w.drain()).toContain('stop')
    vi.advanceTimersByTime(800)
    await expect(next).rejects.toBeInstanceOf(EngineFailedError)
  })

  it('watchdog is disarmed by bestmove: a finished search never fails later', async () => {
    const { engine, w } = await readyFailingEngine()
    vi.useFakeTimers()
    const p = engine.analyse(START, { movetimeMs: 300 })
    w.emit('info depth 5 multipv 1 score cp 10 pv e2e4', 'bestmove e2e4')
    await expect(p).resolves.toMatchObject({ score: { cp: 10 } })
    vi.advanceTimersByTime(10_000)
    expect(engine.failed()).toBeNull()
  })

  it('fromWebWorker forwards worker onerror and onmessageerror to the error handler', () => {
    const fake = {
      postMessage: vi.fn(),
      terminate: vi.fn(),
      onmessage: null,
      onerror: null,
      onmessageerror: null,
    } as unknown as Parameters<typeof fromWebWorker>[0]
    const adapted = fromWebWorker(fake)
    const errors: string[] = []
    adapted.onError?.((m) => errors.push(m))
    fake.onerror?.call(fake as unknown as Worker, { message: 'script 404' } as ErrorEvent)
    fake.onerror?.call(fake as unknown as Worker, new Event('error') as ErrorEvent)
    fake.onmessageerror?.call(fake as unknown as Worker, new MessageEvent('messageerror'))
    expect(errors).toEqual([
      'script 404',
      'worker failed to load or crashed',
      'worker sent a message that could not be read',
    ])
  })
})

describe('engine worker URL respects the Vite base path', () => {
  it('builds the URL under the base', () => {
    expect(engineWorkerUrl('/')).toBe('/engine/stockfish-19-lite-single.js')
    expect(engineWorkerUrl('/gambit-grounds/')).toBe('/gambit-grounds/engine/stockfish-19-lite-single.js')
    expect(engineWorkerUrl('/sub')).toBe('/sub/engine/stockfish-19-lite-single.js')
    expect(engineWorkerUrl('./')).toBe('./engine/stockfish-19-lite-single.js')
  })
})

describe('Engine.newGame (ucinewgame)', () => {
  it('sends ucinewgame + isready when idle and waits for readyok before the next search', async () => {
    const { engine, w } = await readyEngine()
    engine.newGame()
    expect(w.drain()).toEqual(['ucinewgame', 'isready'])
    const p = engine.analyse(START)
    expect(w.drain()).toEqual([])
    w.emit('readyok')
    expect(w.drain()).toEqual(['setoption name UCI_LimitStrength value false', 'position fen ' + START, 'go movetime 1000'])
    w.emit('info depth 5 multipv 1 score cp 10 pv e2e4', 'bestmove e2e4')
    await expect(p).resolves.toMatchObject({ score: { cp: 10 } })
  })

  it('during a search: stops it, and sends ucinewgame only after its bestmove', async () => {
    const { engine, w } = await readyEngine()
    const p = engine.analyse(START)
    w.drain()
    engine.newGame()
    expect(w.drain()).toEqual(['stop'])
    await expect(p).rejects.toBeInstanceOf(EngineCancelledError)
    w.emit('info depth 7 multipv 1 score cp 99 pv d2d4', 'bestmove d2d4')
    expect(w.drain()).toEqual(['ucinewgame', 'isready'])
  })
})

/*
 * T-202: deterministic analysis limit (depth + wall-clock cap), Clear Hash
 * before every analysis, reached depth when the cap stops a search, and a
 * watchdog grace that scales with the requested limit. Engine output below is
 * TEST DATA (fake worker), not Stockfish output.
 */
async function readyEngineWithClearHash(): Promise<{ engine: Engine; w: FakeWorker }> {
  const w = new FakeWorker()
  const engine = new Engine(() => w)
  w.emit(
    'option name Clear Hash type button',
    'option name UCI_LimitStrength type check default false',
    TEST_ELO_OPTION,
    'uciok',
  )
  w.emit('readyok')
  await engine.whenReady()
  w.drain()
  return { engine, w }
}

// 1.e4 e5 2.Qh5 Nc6 3.Bc4 Nf6: White has Qxf7# (h5f7).
const MATE_AVAILABLE = (() => {
  const c = new Chess()
  for (const s of ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6']) c.move(s)
  return c.fen()
})()
const AFTER_D3 = (() => {
  const c = new Chess(MATE_AVAILABLE)
  c.move('d3')
  return c.fen()
})()

describe('T-202 analysis limit: depth-limited with a wall-clock cap', () => {
  it('ANALYSIS_BUDGET (the classification limit) is depth-limited with a time cap, not movetime-only', () => {
    expect('depth' in ANALYSIS_BUDGET).toBe(true)
    expect('movetimeMs' in ANALYSIS_BUDGET).toBe(false)
    expect(ANALYSIS_BUDGET).toEqual({ depth: 18, maxTimeMs: 1500 })
    expect(goCommand(ANALYSIS_BUDGET)).toBe('go depth 18 movetime 1500')
    expect(goCommand({ depth: 12 })).toBe('go depth 12')
    expect(goCommand({ movetimeMs: 700 })).toBe('go movetime 700')
  })

  it('an analysis clears the hash (when advertised) and sends go depth D movetime T; a bot search does not clear it', async () => {
    const { engine, w } = await readyEngineWithClearHash()
    const p = engine.analyse(START, ANALYSIS_BUDGET)
    expect(w.drain()).toEqual([
      'setoption name UCI_LimitStrength value false',
      'setoption name Clear Hash',
      'position fen ' + START,
      'go depth 18 movetime 1500',
    ])
    w.emit('info depth 18 multipv 1 score cp 30 pv e2e4 e7e5', 'bestmove e2e4')
    // Reached the target depth: no targetDepth field.
    await expect(p).resolves.toEqual({
      fen: START,
      score: { cp: 30 },
      bestMove: { uci: 'e2e4', san: 'e4' },
      pv: ['e4', 'e5'],
      depth: 18,
    })
    const b = engine.botMove(START, 1500, { movetimeMs: 700 })
    expect(w.drain()).not.toContain('setoption name Clear Hash')
    w.emit('bestmove d2d4')
    await expect(b).resolves.toMatchObject({ uci: 'd2d4' })
  })

  it('cap stops the search before the target depth: the result carries the reached depth, and the shallower-search rule applies', async () => {
    const { engine, w } = await readyEngineWithClearHash()
    const before = engine.analyse(MATE_AVAILABLE, ANALYSIS_BUDGET)
    w.emit('info depth 17 multipv 1 score mate 1 pv h5f7', 'info depth 18 multipv 1 score mate 1 pv h5f7', 'bestmove h5f7')
    const vb = await before
    expect(vb).toMatchObject({ depth: 18, score: { mate: 1 } })
    expect(vb.targetDepth).toBeUndefined()

    // Search after 4.d3: the wall-clock cap (movetime) stops it at depth 11.
    const cut = engine.analyse(AFTER_D3, ANALYSIS_BUDGET)
    w.drain()
    w.emit(
      'info depth 10 multipv 1 score cp -480 pv h7h6',
      'info depth 11 multipv 1 score cp -500 pv h7h6',
      'info depth 12 multipv 1 score cp -510 upperbound pv a7a6',
      'bestmove h7h6',
    )
    const va = await cut
    expect(va).toMatchObject({ depth: 11, targetDepth: 18, score: { cp: 500 }, bestMove: { san: 'h6' } })

    const fbInput = { fenBefore: MATE_AVAILABLE, playedSan: 'd3', move: 'd3', book: { status: 'no-book-data' as const, name: null, bookMoves: [] } }
    // Shallower after-search: the "Misses mate" claim is dropped and the
    // label (which came from that mate score) is withheld.
    const shallow = moveFeedback({ ...fbInput, before: vb, after: va })
    expect(shallow.kind).toBe('not-evaluated')
    expect(shallow.text).not.toContain('you had mate')
    // Control: the same scores from a full-depth after-search keep both.
    const full = moveFeedback({ ...fbInput, before: vb, after: { ...va, depth: 18, targetDepth: undefined } })
    expect(full).toMatchObject({ kind: 'evaluated', label: 'blunder' })
    expect(full.text).toContain('Before your move, you had mate in one')
  })
})

describe('T-202 watchdog grace scales with the requested search limit', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('searchWatchdogMs = limit + max(min grace, factor x limit); uncapped depth uses the depth timeout', () => {
    // Defaults: min grace 2000 ms, factor 1.
    expect(searchWatchdogMs({ movetimeMs: 700 })).toBe(2700)
    expect(searchWatchdogMs({ movetimeMs: 5000 })).toBe(10_000)
    expect(searchWatchdogMs({ movetimeMs: 20_000 })).toBe(40_000)
    expect(searchWatchdogMs(ANALYSIS_BUDGET)).toBe(3500)
    expect(searchWatchdogMs({ depth: 18, maxTimeMs: 6000 })).toBe(12_000)
    expect(searchWatchdogMs({ depth: 18 })).toBe(60_000)
    // The grace grows with the limit: it is not a fixed movetime + 5 s.
    const grace = (ms: number) => searchWatchdogMs({ movetimeMs: ms }) - ms
    expect(grace(20_000)).toBeGreaterThan(grace(5000))
    expect(grace(5000)).toBeGreaterThan(grace(700))
  })

  it('a long search is not failed at movetime + 5 s: the watchdog fires at limit + scaled grace', async () => {
    const { engine, w } = await readyFailingEngineDefaults()
    vi.useFakeTimers()
    const p = engine.analyse(START, { movetimeMs: 8000 })
    p.catch(() => {})
    expect(w.drain()).toContain('go movetime 8000')
    vi.advanceTimersByTime(13_000) // the old fixed rule (8000 + 5000) would have failed here
    expect(engine.failed()).toBeNull()
    vi.advanceTimersByTime(2999)
    expect(engine.failed()).toBeNull()
    vi.advanceTimersByTime(1) // 8000 + 8000
    await expect(p).rejects.toBeInstanceOf(EngineFailedError)
  })

  it('a capped depth search fails at cap + scaled grace when no bestmove arrives', async () => {
    const { engine, w } = await readyFailingEngineDefaults()
    vi.useFakeTimers()
    const p = engine.analyse(START, ANALYSIS_BUDGET)
    p.catch(() => {})
    expect(w.drain()).toContain('go depth 18 movetime 1500')
    vi.advanceTimersByTime(3499)
    expect(engine.failed()).toBeNull()
    vi.advanceTimersByTime(1)
    await expect(p).rejects.toThrow(/no bestmove within 3500 ms/)
  })
})

async function readyFailingEngineDefaults(): Promise<{ engine: Engine; w: FailingWorker }> {
  const w = new FailingWorker()
  const engine = new Engine(() => w)
  w.emit('option name UCI_LimitStrength type check default false', TEST_ELO_OPTION, 'uciok')
  w.emit('readyok')
  await engine.whenReady()
  w.drain()
  return { engine, w }
}
