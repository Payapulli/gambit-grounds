import { Chess } from 'chess.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { START_FEN } from '../chess/game'
import {
  Engine,
  EngineCancelledError,
  EngineFailedError,
  type Analysis,
  type BotMove,
  type Budget,
  type EngineWorker,
  type Score,
} from '../engine/engine'
import { ENGINE_ELO_MAX, ENGINE_ELO_MIN } from '../engine/strength'
import { viennaBook } from '../openings/book'
import { ExplorerBook, type ExplorerSnapshot } from '../openings/explorer'
import { BOOK_REPLY_DELAY_MS, BOT_BUDGET, GameSession, type CoachEngine } from './session'
import { parseBotMode, type BotMode } from './testMode'

/*
 * Fake engine: every request returns a promise the test settles by hand, so
 * the order of events (user action vs. engine result) is fully controlled.
 * Scores and moves are TEST DATA, not Stockfish output; every move is legal
 * in its position (checked with chess.js).
 */
interface Call {
  kind: 'analyse' | 'bot'
  fen: string
  elo?: number
  budget?: Budget
  settled: boolean
  resolve: (v: Analysis | BotMove) => void
  reject: (e: Error) => void
}

class FakeEngine implements CoachEngine {
  calls: Call[] = []
  cancels = 0
  newGames = 0
  disposed = false
  /** Real-engine behaviour: cancel() rejects pending requests. Off = results arrive late anyway. */
  rejectOnCancel = true

  private push(kind: Call['kind'], fen: string, elo?: number, budget?: Budget): Promise<Analysis | BotMove> {
    return new Promise((resolve, reject) => {
      const call: Call = {
        kind,
        fen,
        elo,
        budget,
        settled: false,
        resolve: (v) => {
          call.settled = true
          resolve(v)
        },
        reject: (e) => {
          call.settled = true
          reject(e)
        },
      }
      this.calls.push(call)
    })
  }
  analyse(fen: string, budget?: Budget): Promise<Analysis> {
    return this.push('analyse', fen, undefined, budget) as Promise<Analysis>
  }
  botMove(fen: string, elo: number, budget?: Budget): Promise<BotMove> {
    return this.push('bot', fen, elo, budget) as Promise<BotMove>
  }
  cancel(): void {
    this.cancels++
    if (!this.rejectOnCancel) return
    for (const c of this.calls) if (!c.settled) c.reject(new EngineCancelledError())
  }
  newGame(): void {
    this.newGames++
    this.cancel()
  }
  dispose(): void {
    this.disposed = true
    this.cancel()
  }
  pending(): Call[] {
    return this.calls.filter((c) => !c.settled)
  }
  last(kind?: Call['kind']): Call {
    const list = kind ? this.calls.filter((c) => c.kind === kind) : this.calls
    const c = list[list.length - 1]
    if (!c) throw new Error('no engine call')
    return c
  }
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
}

function fenAfter(...sans: string[]): string {
  const c = new Chess()
  for (const s of sans) c.move(s)
  return c.fen()
}

/** Resolve an analysis call; `line` (SAN) must be legal from the call's FEN. */
function answer(call: Call, score: Score | null, line: string[], depth = 12): void {
  const c = new Chess(call.fen)
  const moves = line.map((s) => c.move(s))
  call.resolve({
    fen: call.fen,
    score,
    bestMove: moves[0] ? { uci: moves[0].lan, san: moves[0].san } : null,
    pv: moves.map((m) => m.san),
    depth,
  })
}

function answerBot(call: Call, san: string): void {
  const m = new Chess(call.fen).move(san)
  call.resolve({ fen: call.fen, uci: m.lan, san: m.san })
}

function setup(mode: BotMode = { kind: 'engine' }, extra: Partial<ConstructorParameters<typeof GameSession>[0]> = {}) {
  const engines: FakeEngine[] = []
  const session = new GameSession({
    createEngine: () => {
      const e = new FakeEngine()
      engines.push(e)
      return e
    },
    mode,
    rng: () => 0,
    ...extra,
  })
  const engine = () => {
    const e = engines[engines.length - 1]
    if (!e) throw new Error('engine not created')
    return e
  }
  return { session, engines, engine }
}

const AFTER_D4 = fenAfter('d4')

describe('GameSession: bot replies (AC1)', () => {
  it('as White: a book move gets Book feedback at once; the bot answers with a book move, not the engine', async () => {
    const { session, engine } = setup()
    session.start()
    await flush()
    expect(engine().last()).toMatchObject({ kind: 'analyse', fen: START_FEN }) // analysed in advance
    expect(session.botStatus()).toEqual({ kind: 'your-move' })

    expect(session.userMove('e4')).not.toBeNull()
    expect(session.feedbackFor(1)).toMatchObject({ state: 'ready', feedback: { label: 'book' } })
    expect(session.botStatus()).toEqual({ kind: 'thinking' })

    answer(engine().last(), { cp: 30 }, ['e4'])
    await flush()
    const bookReply = viennaBook.lookup(fenAfter('e4')).bookMoves[0]
    expect(session.game.sanHistory()).toEqual(['e4', bookReply])
    expect(engine().calls.some((c) => c.kind === 'bot')).toBe(false)
    expect(session.botStatus()).toEqual({ kind: 'your-move' })
  })

  it('out of book: the engine plays at the chosen ELO and the feedback says "No book data for this line"', async () => {
    const { session, engine } = setup()
    session.setElo(2000)
    session.start()
    await flush()
    answer(engine().last(), { cp: 30 }, ['e4'])
    await flush()
    session.userMove('d4')
    expect(session.feedbackFor(1)).toEqual({ state: 'pending' })
    await flush()
    const a = engine().last()
    expect(a).toMatchObject({ kind: 'analyse', fen: AFTER_D4 })
    answer(a, { cp: 25 }, ['d5'])
    await flush()
    const fb = session.feedbackFor(1)
    expect(fb).toMatchObject({ state: 'ready', feedback: { kind: 'evaluated', label: 'good' } })
    expect(fb?.state === 'ready' && fb.feedback.text).toContain('No book data for this line')
    const bot = engine().last()
    expect(bot).toMatchObject({ kind: 'bot', fen: AFTER_D4, elo: 2000 })
    answerBot(bot, 'Nf6')
    await flush()
    expect(session.game.sanHistory()).toEqual(['d4', 'Nf6'])
    expect(session.bookStatus()).toEqual({ kind: 'none' })
  })

  it('as Black: the bot moves first (book move), then the user plays and gets feedback', async () => {
    const { session, engine } = setup()
    session.start()
    session.newGame('b')
    await flush()
    expect(session.game.sanHistory()).toEqual([viennaBook.lookup(START_FEN).bookMoves[0]])
    expect(session.botStatus()).toEqual({ kind: 'your-move' })
    expect(session.feedbackFor(1)).toBeNull() // bot moves get no feedback
    answer(engine().last(), { cp: -30 }, ['e5'])
    await flush()
    session.userMove('e5')
    expect(session.feedbackFor(2)).toMatchObject({ state: 'ready', feedback: { label: 'book' } })
    expect(session.feedbackPly()).toBe(2)
  })

  it('a book position with name null is labelled "book, unnamed"', async () => {
    const { session } = setup()
    session.start()
    session.userMove('e4')
    expect(viennaBook.lookup(fenAfter('e4')).name).toBeNull() // per the book data
    expect(session.bookStatus()).toEqual({ kind: 'book', name: 'book, unnamed' })
    const fb = session.feedbackFor(1)
    expect(fb?.state === 'ready' && fb.feedback.kind === 'evaluated' && fb.feedback.opening).toBe('book, unnamed')
  })
})

describe('GameSession: evalFor reads only the analyses cache (T-216)', () => {
  it('null until a result exists; then the White-view eval; no extra engine call', async () => {
    const { session, engine } = setup()
    session.start()
    expect(session.evalFor(START_FEN)).toBeNull()
    await flush()
    const callsBefore = engine().calls.length
    expect(session.evalFor(START_FEN)).toBeNull() // asked for, not answered yet
    expect(engine().calls.length).toBe(callsBefore) // the accessor never calls the engine
    answer(engine().last(), { cp: 31 }, ['e4'])
    await flush()
    expect(session.evalFor(START_FEN)).toEqual({ cp: 31 })
    expect(session.evalFor(AFTER_D4)).toBeNull()
  })
})

describe('GameSession: stale results never apply (AC6)', () => {
  async function toBotThinking(rejectOnCancel: boolean) {
    const s = setup()
    s.session.start()
    await flush()
    s.engine().rejectOnCancel = rejectOnCancel
    answer(s.engine().last(), { cp: 30 }, ['e4'])
    await flush()
    s.session.userMove('d4')
    await flush()
    answer(s.engine().last(), { cp: 25 }, ['d5'])
    await flush()
    expect(s.engine().last()).toMatchObject({ kind: 'bot', fen: AFTER_D4 })
    return s
  }

  for (const rejectOnCancel of [true, false]) {
    const how = rejectOnCancel ? 'engine rejects the cancelled request' : 'late result still arrives'
    it(`undo while the bot is thinking: no bot move is applied (${how})`, async () => {
      const { session, engine } = await toBotThinking(rejectOnCancel)
      const bot = engine().last('bot')
      session.undo()
      expect(engine().cancels).toBeGreaterThan(0)
      expect(session.game.length).toBe(0)
      if (!bot.settled) answerBot(bot, 'd5')
      await flush()
      expect(session.game.length).toBe(0)
      expect(session.game.fen()).toBe(START_FEN)
      expect(engine().calls.filter((c) => c.kind === 'bot')).toHaveLength(1)
    })

    it(`new game while the bot is thinking: no bot move is applied, ucinewgame requested (${how})`, async () => {
      const { session, engine } = await toBotThinking(rejectOnCancel)
      const bot = engine().last('bot')
      session.newGame('w')
      expect(engine().newGames).toBe(1)
      if (!bot.settled) answerBot(bot, 'd5')
      await flush()
      expect(session.game.length).toBe(0)
      expect(session.feedbackFor(1)).toBeNull()
    })

    it(`viewing an earlier position while the bot is thinking: the reply is added at the end, the view stays (${how})`, async () => {
      const { session, engine } = await toBotThinking(rejectOnCancel)
      const bot = engine().last('bot')
      session.jumpTo(0)
      expect(session.botStatus()).toEqual({ kind: 'viewing' })
      expect(session.canUserMove()).toBe(false)
      if (!bot.settled) answerBot(bot, 'd5')
      await flush()
      expect(session.game.sanHistory()).toEqual(['d4', 'd5'])
      expect(session.game.ply).toBe(0)
      expect(session.game.fen()).toBe(START_FEN)
      expect(engine().calls.filter((c) => c.kind === 'bot')).toHaveLength(1)
      session.jumpTo(2)
      expect(session.canUserMove()).toBe(true)
    })

    it(`viewing an earlier position while feedback is computed: the analysis is still applied to its move (${how})`, async () => {
      const { session, engine } = setup()
      session.start()
      await flush()
      engine().rejectOnCancel = rejectOnCancel
      answer(engine().last(), { cp: 30 }, ['e4'])
      await flush()
      session.userMove('d4')
      await flush()
      const stale = engine().last()
      expect(stale).toMatchObject({ kind: 'analyse', fen: AFTER_D4 })
      session.jumpTo(0)
      expect(session.feedbackFor(1)).toEqual({ state: 'pending' })
      if (!stale.settled) answer(stale, { cp: 25 }, ['d5']) // a position's analysis never goes stale
      await flush()
      expect(session.game.ply).toBe(0)
      expect(session.feedbackFor(1)).toMatchObject({ state: 'ready', feedback: { label: 'good' } })
    })

    it(`undo while feedback is being computed: the stale feedback never appears (${how})`, async () => {
      const { session, engine } = setup()
      session.start()
      await flush()
      engine().rejectOnCancel = rejectOnCancel
      answer(engine().last(), { cp: 30 }, ['e4'])
      await flush()
      session.userMove('d4')
      await flush()
      const stale = engine().last()
      session.undo()
      if (!stale.settled) answer(stale, { cp: -900 }, ['d5'])
      await flush()
      expect(session.game.length).toBe(0)
      session.userMove('d4')
      expect(session.feedbackFor(1)).toEqual({ state: 'pending' })
    })
  }

  it('scripted bot with a delay: undo during the delay drops the scripted reply', async () => {
    let wake: () => void = () => {}
    const { session } = setup(
      { kind: 'script', moves: ['e5'], delayMs: 1000 },
      { sleep: () => new Promise<void>((r) => (wake = r)) },
    )
    session.start()
    await flush()
    session.userMove('e4')
    await flush()
    expect(session.botStatus()).toEqual({ kind: 'thinking' })
    session.undo()
    wake()
    await flush()
    expect(session.game.length).toBe(0)
  })
})

describe('GameSession: undo and resign (T-103 follow-ups)', () => {
  it('undo takes back the user move and the bot reply', async () => {
    const { session, engine } = setup()
    session.start()
    session.userMove('e4')
    answer(engine().last(), { cp: 30 }, ['e4'])
    await flush()
    expect(session.game.length).toBe(2)
    session.undo()
    expect(session.game.length).toBe(0)
    expect(session.game.turn()).toBe('w')
    expect(session.canUndo()).toBe(false)
  })

  it('as Black: undo leaves the bot first move; with only the bot move there is nothing to undo', async () => {
    const { session, engine } = setup()
    session.start()
    session.newGame('b')
    await flush()
    expect(session.canUndo()).toBe(false)
    answer(engine().last(), { cp: -30 }, ['e5'])
    await flush()
    session.userMove('e5')
    await flush()
    expect(session.game.length).toBe(3) // bot book reply
    session.undo()
    expect(session.game.length).toBe(1)
    expect(session.game.turn()).toBe('b')
  })

  it('undo while viewing an earlier position works from the latest position', async () => {
    const { session, engine } = setup()
    session.start()
    session.userMove('e4')
    answer(engine().last(), { cp: 30 }, ['e4'])
    await flush()
    answer(engine().last(), { cp: 30 }, ['Nc3'])
    await flush()
    session.userMove('Nc3')
    await flush()
    expect(session.game.length).toBe(4)
    session.jumpTo(1)
    session.undo()
    expect(session.game.sanHistory()).toHaveLength(2)
    expect(session.game.ply).toBe(2)
  })

  it('resign resigns for the user colour (as Black: White wins); undo takes back only the resignation', async () => {
    const { session } = setup()
    session.start()
    session.newGame('b')
    await flush()
    session.resign()
    expect(session.game.status()).toEqual({ over: true, reason: 'resignation', winner: 'w' })
    expect(session.canUndo()).toBe(true)
    session.undo()
    expect(session.game.status()).toEqual({ over: false })
    expect(session.game.length).toBe(1)
  })

  it('as White: resign means Black wins', async () => {
    const { session } = setup()
    session.start()
    session.resign()
    expect(session.game.status()).toMatchObject({ winner: 'b' })
  })

  it('the user cannot move for the bot', async () => {
    const { session } = setup()
    session.start()
    session.userMove('e4')
    expect(session.userMove('e5')).toBeNull()
  })
})

describe('GameSession: engine errors (AC7)', () => {
  it('a failed engine shows an error instead of thinking forever; New game starts a fresh engine', async () => {
    const { session, engine, engines } = setup()
    session.start()
    await flush()
    answer(engine().last(), { cp: 30 }, ['e4'])
    await flush()
    session.userMove('d4')
    await flush()
    engine().last().reject(new EngineFailedError('worker failed to load or crashed'))
    await flush()
    expect(session.botStatus()).toEqual({ kind: 'error', message: 'engine failed: worker failed to load or crashed' })
    expect(session.feedbackFor(1)).toMatchObject({ state: 'error' })
    session.newGame('w')
    expect(session.botStatus()).toEqual({ kind: 'your-move' })
    await flush()
    expect(engines).toHaveLength(2)
    expect(engines[0].disposed).toBe(true)
  })

  it('a bot move that fails is shown as an error (not thinking)', async () => {
    const { session, engine } = await (async () => {
      const s = setup()
      s.session.start()
      await flush()
      answer(s.engine().last(), { cp: 30 }, ['e4'])
      await flush()
      s.session.userMove('d4')
      await flush()
      answer(s.engine().last(), { cp: 25 }, ['d5'])
      await flush()
      return s
    })()
    engine().last('bot').reject(new EngineFailedError('no bestmove within 5700 ms'))
    await flush()
    expect(session.botStatus()).toMatchObject({ kind: 'error' })
  })

  it('a non-fatal analysis error or a null score shows "not evaluated" and the game goes on', async () => {
    const { session, engine } = setup()
    session.start()
    await flush()
    answer(engine().last(), null, ['e4'], 0) // score unknown
    await flush()
    session.userMove('d4')
    await flush()
    engine().last().reject(new Error('engine sent no score'))
    await flush()
    expect(session.feedbackFor(1)).toMatchObject({ state: 'ready', feedback: { kind: 'not-evaluated' } })
    expect(engine().last()).toMatchObject({ kind: 'bot' })
  })
})

describe('GameSession: test mode and settings (AC3, AC8)', () => {
  it('scripted bot plays the script, never asks the engine for a move, then stops', async () => {
    const { session, engine } = setup(parseBotMode('?testBot=d5,Nf6'))
    session.start()
    session.userMove('d4')
    await flush()
    answer(engine().last(), { cp: 30 }, ['e4'])
    await flush()
    answer(engine().last(), { cp: 25 }, ['d5'])
    await flush()
    expect(session.game.sanHistory()).toEqual(['d4', 'd5'])
    answer(engine().last(), { cp: 30 }, ['c4'])
    await flush()
    session.userMove('c4')
    await flush()
    answer(engine().last(), { cp: 30 }, ['e6'])
    await flush()
    expect(session.game.sanHistory()).toEqual(['d4', 'd5', 'c4', 'Nf6'])
    answer(engine().last(), { cp: 30 }, ['Nc3'])
    await flush()
    session.userMove('Nc3')
    await flush()
    answer(engine().last(), { cp: 30 }, ['e6'])
    await flush()
    expect(session.botStatus()).toEqual({ kind: 'script-finished' })
    expect(engine().calls.some((c) => c.kind === 'bot')).toBe(false)
  })

  it('off mode: no engine, no feedback, one person plays both sides, undo is one ply', async () => {
    const { session, engines } = setup({ kind: 'off' })
    session.start()
    session.userMove('e4')
    session.userMove('e5')
    await flush()
    expect(engines).toHaveLength(0)
    expect(session.feedbackFor(1)).toBeNull()
    session.undo()
    expect(session.game.sanHistory()).toEqual(['e4'])
  })

  it('parseBotMode: engine by default; script, delay and off only via the URL', () => {
    expect(parseBotMode('')).toEqual({ kind: 'engine' })
    expect(parseBotMode('?foo=1')).toEqual({ kind: 'engine' })
    expect(parseBotMode('?testBot=off')).toEqual({ kind: 'off' })
    expect(parseBotMode('?testBot=e5, Nc6,,Bc5&testBotDelayMs=1500')).toEqual({
      kind: 'script',
      moves: ['e5', 'Nc6', 'Bc5'],
      delayMs: 1500,
    })
    expect(parseBotMode('?testBot=e5&testBotDelayMs=999999')).toMatchObject({ delayMs: 10_000 })
    expect(parseBotMode('?testBot=e5&testBotDelayMs=abc')).toMatchObject({ delayMs: 0 })
  })

  it('ELO stays within the engine range 1320..3190', () => {
    const { session } = setup()
    expect([ENGINE_ELO_MIN, ENGINE_ELO_MAX]).toEqual([1320, 3190])
    session.setElo(100)
    expect(session.elo).toBe(1320)
    session.setElo(5000)
    expect(session.elo).toBe(3190)
    session.setElo(2004)
    expect(session.elo).toBe(2000)
  })
})

/*
 * T-202: engine error recovery with the real Engine class over fake UCI
 * workers (no Stockfish). Engine output below is TEST DATA.
 */
class TestWorker implements EngineWorker {
  sent: string[] = []
  terminated = false
  private lineHandler: ((line: string) => void) | null = null
  private errorHandler: ((message: string) => void) | null = null
  send(command: string): void {
    this.sent.push(command)
  }
  onLine(handler: (line: string) => void): void {
    this.lineHandler = handler
  }
  onError(handler: (message: string) => void): void {
    this.errorHandler = handler
  }
  terminate(): void {
    this.terminated = true
  }
  emit(...lines: string[]): void {
    for (const l of lines) this.lineHandler?.(l)
  }
  crash(message: string): void {
    this.errorHandler?.(message)
  }
  /** uci/isready handshake, advertising Clear Hash like the real engine. */
  boot(): void {
    this.emit('option name Clear Hash type button', 'uciok')
    this.emit('readyok')
  }
  searches(): string[] {
    return this.sent.filter((c) => c.startsWith('go'))
  }
}

function realEngineSetup(mode: BotMode, extra: Partial<ConstructorParameters<typeof GameSession>[0]> = {}) {
  const workers: TestWorker[] = []
  const wakes: Array<() => void> = []
  const session = new GameSession({
    createEngine: () =>
      new Engine(() => {
        const w = new TestWorker()
        workers.push(w)
        return w
      }),
    mode,
    rng: () => 0,
    // Retry delays are controlled by the test.
    sleep: () => new Promise<void>((r) => wakes.push(r)),
    ...extra,
  })
  const wake = () => wakes.shift()?.()
  return { session, workers, wake }
}

describe('GameSession: engine errors clear and retry without New game (T-202)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('worker crash: the next request restarts the worker, succeeds, and the error message disappears', async () => {
    const { session, workers, wake } = realEngineSetup(parseBotMode('?testBot=d5'))
    const newGame = vi.spyOn(session, 'newGame')
    session.start()
    await flush()
    workers[0].boot()
    await flush()
    expect(workers[0].searches()).toEqual(['go depth 18 movetime 1500']) // advance analysis of the start position
    workers[0].crash('RuntimeError: unreachable')
    await flush()
    expect(session.botStatus()).toEqual({ kind: 'error', message: 'engine failed: RuntimeError: unreachable' })
    expect(session.engineRecovering()).toBe(true)
    expect(workers[0].terminated).toBe(true)
    expect(workers).toHaveLength(1) // waiting for the retry delay

    wake() // retry
    await flush()
    expect(workers).toHaveLength(2) // a fresh worker
    workers[1].boot()
    await flush()
    expect(workers[1].sent).toContain('position fen ' + START_FEN)
    workers[1].emit('info depth 18 multipv 1 score cp 30 pv e2e4 e7e5', 'bestmove e2e4')
    await flush()
    expect(session.botStatus()).toEqual({ kind: 'your-move' }) // the error is gone
    expect(session.engineRecovering()).toBe(false)

    // The game goes on with the restarted engine: feedback for 1.d4.
    session.userMove('d4')
    await flush()
    expect(workers[1].sent).toContain('position fen ' + AFTER_D4)
    workers[1].emit('info depth 18 multipv 1 score cp -25 pv d7d5', 'bestmove d7d5')
    await flush()
    expect(session.feedbackFor(1)).toMatchObject({ state: 'ready', feedback: { kind: 'evaluated', label: 'good' } })
    expect(session.game.sanHistory()).toEqual(['d4', 'd5'])
    expect(newGame).not.toHaveBeenCalled()
    expect(workers).toHaveLength(2)
  })

  it('watchdog timeout: the next request restarts the worker and succeeds; the error message disappears', async () => {
    vi.useFakeTimers()
    const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms)
    const { session, workers, wake } = realEngineSetup(parseBotMode('?testBot=d5'))
    session.start()
    await tick()
    workers[0].boot()
    await tick()
    expect(workers[0].searches()).toEqual(['go depth 18 movetime 1500'])
    // No bestmove: the watchdog fires at cap + scaled grace (1500 + 2000 ms).
    await tick(3499)
    expect(session.botStatus()).toEqual({ kind: 'your-move' })
    await tick(1)
    expect(session.botStatus()).toEqual({ kind: 'error', message: 'engine failed: no bestmove within 3500 ms' })
    expect(workers[0].terminated).toBe(true)

    wake()
    await tick()
    expect(workers).toHaveLength(2)
    workers[1].boot()
    await tick()
    workers[1].emit('info depth 18 multipv 1 score cp 30 pv e2e4 e7e5', 'bestmove e2e4')
    await tick()
    expect(session.botStatus()).toEqual({ kind: 'your-move' })
    expect(session.engineRecovering()).toBe(false)
  })

  it('a request that fails again keeps the error; once the automatic retries are used up, the next user action retries', async () => {
    const { session, workers, wake } = realEngineSetup(parseBotMode('?testBot=d5'), { retryDelaysMs: [10] })
    session.start()
    await flush()
    workers[0].crash('Failed to load worker script')
    await flush()
    expect(session.botStatus()).toMatchObject({ kind: 'error' })
    wake() // the one automatic retry
    await flush()
    expect(workers).toHaveLength(2)
    workers[1].crash('Failed to load worker script')
    await flush()
    expect(session.botStatus()).toMatchObject({ kind: 'error' })
    await flush()
    expect(workers).toHaveLength(2) // no more automatic retries

    session.userMove('d4') // a user action retries at once
    await flush()
    expect(workers).toHaveLength(3)
    workers[2].boot()
    await flush()
    // The failed advance analysis of the start position was not cached: it is requested again.
    expect(workers[2].sent).toContain('position fen ' + START_FEN)
    workers[2].emit('info depth 18 multipv 1 score cp 30 pv e2e4', 'bestmove e2e4')
    await flush()
    expect(session.engineRecovering()).toBe(false)
    expect(session.feedbackFor(1)).toEqual({ state: 'pending' })
    workers[2].emit('info depth 18 multipv 1 score cp -25 pv d7d5', 'bestmove d7d5')
    await flush()
    expect(session.feedbackFor(1)).toMatchObject({ state: 'ready', feedback: { kind: 'evaluated' } })
  })
})

describe('GameSession: a failed analysis is not cached (T-202)', () => {
  it('a null (failed) analysis of a position is analysed again by a later request', async () => {
    const { session, engine } = setup(parseBotMode('?testBot=d5'))
    session.start()
    await flush()
    const first = engine().last()
    expect(first).toMatchObject({ kind: 'analyse', fen: START_FEN })
    first.reject(new Error('engine sent no score')) // non-fatal: result null
    await flush()
    // Not retried in a busy loop ...
    expect(engine().calls.filter((c) => c.fen === START_FEN)).toHaveLength(1)
    // ... but the feedback for the next move asks for it again.
    session.userMove('d4')
    await flush()
    const again = engine().last()
    expect(again).toMatchObject({ kind: 'analyse', fen: START_FEN })
    answer(again, { cp: 30 }, ['e4'])
    await flush()
    expect(engine().last()).toMatchObject({ kind: 'analyse', fen: AFTER_D4 })
    answer(engine().last(), { cp: 25 }, ['d5'])
    await flush()
    expect(session.feedbackFor(1)).toMatchObject({ state: 'ready', feedback: { kind: 'evaluated', label: 'good' } })
    expect(engine().calls.filter((c) => c.fen === START_FEN)).toHaveLength(2)
  })

  it('a successful analysis is cached: the position is not analysed twice', async () => {
    const { session, engine } = setup(parseBotMode('?testBot=d5'))
    session.start()
    await flush()
    answer(engine().last(), { cp: 30 }, ['e4'])
    await flush()
    session.userMove('d4')
    await flush()
    expect(engine().last()).toMatchObject({ kind: 'analyse', fen: AFTER_D4 })
    expect(engine().calls.filter((c) => c.fen === START_FEN)).toHaveLength(1)
  })
})

/*
 * T-215: separate engines for analyses and bot moves (`createBotEngine`, as
 * the app uses), and the engine error message once no request is pending.
 * Scores and moves are TEST DATA.
 */
function setupLanes(mode: BotMode = { kind: 'engine' }, extra: Partial<ConstructorParameters<typeof GameSession>[0]> = {}) {
  const analysisEngines: FakeEngine[] = []
  const botEngines: FakeEngine[] = []
  const wakes: Array<() => void> = []
  const session = new GameSession({
    createEngine: () => {
      const e = new FakeEngine()
      analysisEngines.push(e)
      return e
    },
    createBotEngine: () => {
      const e = new FakeEngine()
      botEngines.push(e)
      return e
    },
    mode,
    rng: () => 0,
    sleep: () => new Promise<void>((r) => wakes.push(r)),
    ...extra,
  })
  const lastOf = (list: FakeEngine[], what: string) => () => {
    const e = list[list.length - 1]
    if (!e) throw new Error(`${what} engine not created`)
    return e
  }
  return {
    session,
    analysisEngines,
    botEngines,
    ana: lastOf(analysisEngines, 'analysis'),
    bot: lastOf(botEngines, 'bot'),
    wake: () => wakes.shift()?.(),
  }
}

describe('GameSession: the bot reply does not wait for analysis (T-215)', () => {
  it('a user move during the advance analysis: the bot move is requested at once on its own engine', async () => {
    const { session, ana, bot, botEngines } = setupLanes()
    session.start()
    await flush()
    const advance = ana().last()
    expect(advance).toMatchObject({ kind: 'analyse', fen: START_FEN })
    expect(botEngines).toHaveLength(0) // created only when the bot has to search

    session.userMove('d4') // out of book, while the advance analysis is still running
    await flush()
    expect(advance.settled).toBe(false) // not cancelled: the feedback needs it
    expect(bot().last()).toMatchObject({ kind: 'bot', fen: AFTER_D4 })
    expect(session.feedbackFor(1)).toEqual({ state: 'pending' })

    answerBot(bot().last(), 'Nf6') // the reply arrives before any analysis
    await flush()
    expect(session.game.sanHistory()).toEqual(['d4', 'Nf6'])
    expect(session.feedbackFor(1)).toEqual({ state: 'pending' })
    expect(session.botStatus()).toEqual({ kind: 'your-move' })

    answer(advance, { cp: 30 }, ['e4'])
    await flush()
    expect(ana().last()).toMatchObject({ kind: 'analyse', fen: AFTER_D4 })
    answer(ana().last(), { cp: 25 }, ['d5'])
    await flush()
    expect(session.feedbackFor(1)).toMatchObject({ state: 'ready', feedback: { kind: 'evaluated', label: 'good' } })
    // Then the advance analysis of the position after the reply.
    expect(ana().last()).toMatchObject({ kind: 'analyse', fen: fenAfter('d4', 'Nf6') })
    expect(ana().calls.every((c) => c.kind === 'analyse')).toBe(true)
    expect(bot().calls.every((c) => c.kind === 'bot')).toBe(true)
  })

  for (const rejectOnCancel of [true, false]) {
    const how = rejectOnCancel ? 'engine rejects the cancelled request' : 'late result still arrives'
    async function toBotThinking() {
      const s = setupLanes()
      s.session.start()
      await flush()
      s.ana().rejectOnCancel = rejectOnCancel
      answer(s.ana().last(), { cp: 30 }, ['e4'])
      await flush()
      s.session.userMove('d4')
      await flush()
      s.bot().rejectOnCancel = rejectOnCancel
      expect(s.bot().last()).toMatchObject({ kind: 'bot', fen: AFTER_D4 })
      return s
    }

    it(`two engines: undo while the bot is thinking cancels both engines and no bot move is applied (${how})`, async () => {
      const { session, ana, bot } = await toBotThinking()
      const reply = bot().last('bot')
      const analysis = ana().last()
      session.undo()
      expect(bot().cancels).toBeGreaterThan(0)
      expect(ana().cancels).toBeGreaterThan(0)
      if (!reply.settled) answerBot(reply, 'd5')
      if (!analysis.settled) answer(analysis, { cp: -900 }, ['d5'])
      await flush()
      expect(session.game.length).toBe(0)
      expect(session.game.fen()).toBe(START_FEN)
      session.userMove('d4')
      expect(session.feedbackFor(1)).toEqual({ state: 'pending' }) // the stale analysis never applied
    })

    it(`two engines: new game while the bot is thinking: no bot move, ucinewgame on both engines (${how})`, async () => {
      const { session, ana, bot } = await toBotThinking()
      const reply = bot().last('bot')
      session.newGame('w')
      expect(bot().newGames).toBe(1)
      expect(ana().newGames).toBe(1)
      if (!reply.settled) answerBot(reply, 'd5')
      await flush()
      expect(session.game.length).toBe(0)
      expect(session.feedbackFor(1)).toBeNull()
    })
  }

  it('two engines: a bot engine failure is shown, the feedback is not affected, and a fresh bot engine retries', async () => {
    const { session, ana, bot, botEngines, analysisEngines, wake } = setupLanes()
    session.start()
    await flush()
    answer(ana().last(), { cp: 30 }, ['e4'])
    await flush()
    session.userMove('d4')
    await flush()
    bot().last('bot').reject(new EngineFailedError('no bestmove within 2700 ms'))
    await flush()
    expect(session.botStatus()).toEqual({ kind: 'error', message: 'engine failed: no bestmove within 2700 ms' })
    expect(session.engineRecovery()).toBe('restarting')
    expect(botEngines[0].disposed).toBe(true)
    expect(analysisEngines[0].disposed).toBe(false)
    expect(session.feedbackFor(1)).toEqual({ state: 'pending' }) // not an error: its engine is fine
    answer(ana().last(), { cp: 25 }, ['d5'])
    await flush()
    expect(session.feedbackFor(1)).toMatchObject({ state: 'ready', feedback: { kind: 'evaluated' } })

    wake()
    await flush()
    expect(botEngines).toHaveLength(2)
    answerBot(bot().last('bot'), 'd5')
    await flush()
    expect(session.game.sanHistory()).toEqual(['d4', 'd5'])
    expect(session.botStatus()).toEqual({ kind: 'your-move' })
    expect(session.engineRecovery()).toBeNull()
  })
})

describe('GameSession: book replies are paced like engine replies (T-215, D21)', () => {
  it('BOOK_REPLY_DELAY_MS equals the bot search time', () => {
    expect(BOT_BUDGET).toEqual({ movetimeMs: BOOK_REPLY_DELAY_MS })
  })

  it('a book reply waits for the pause; undo during the pause drops it; without the option there is no pause', async () => {
    const sleeps: number[] = []
    const wakes: Array<() => void> = []
    const { session, ana, botEngines } = setupLanes(undefined, {
      bookReplyDelayMs: BOOK_REPLY_DELAY_MS,
      sleep: (ms) => {
        sleeps.push(ms)
        return new Promise<void>((r) => wakes.push(r))
      },
    })
    session.start()
    await flush()
    answer(ana().last(), { cp: 30 }, ['e4'])
    await flush()
    session.userMove('e4')
    await flush()
    expect(sleeps).toEqual([BOOK_REPLY_DELAY_MS])
    expect(session.game.length).toBe(1) // pending during the pause
    session.undo()
    wakes.shift()?.()
    await flush()
    expect(session.game.length).toBe(0)

    session.userMove('e4')
    await flush()
    wakes.shift()?.()
    await flush()
    expect(session.game.sanHistory()).toEqual(['e4', viennaBook.lookup(fenAfter('e4')).bookMoves[0]])
    expect(botEngines).toHaveLength(0) // a book reply never asks an engine

    const plain = setupLanes()
    plain.session.start()
    plain.session.userMove('e4')
    await flush()
    expect(plain.session.game.length).toBe(2) // default: no pause
  })
})

describe('GameSession: the engine error message once no request is pending (T-215)', () => {
  const variants = [
    { name: 'one engine', make: () => {
      const wakes: Array<() => void> = []
      const s = setup(parseBotMode('?testBot=d5'), { sleep: () => new Promise<void>((r) => wakes.push(r)) })
      return { session: s.session, engine: s.engine, count: () => s.engines.length }
    } },
    { name: 'two engines', make: () => {
      const s = setupLanes(parseBotMode('?testBot=d5'))
      return { session: s.session, engine: s.ana, count: () => s.analysisEngines.length }
    } },
  ]
  for (const v of variants) {
    it(`after an engine failure, undo to a fully cached position clears the "Restarting the engine" state (${v.name})`, async () => {
      const { session, engine, count } = v.make()
      session.start()
      await flush()
      answer(engine().last(), { cp: 30 }, ['e4'])
      await flush()
      session.userMove('d4')
      await flush()
      answer(engine().last(), { cp: 25 }, ['d5'])
      await flush()
      expect(session.game.sanHistory()).toEqual(['d4', 'd5'])
      const advance = engine().last()
      expect(advance).toMatchObject({ kind: 'analyse', fen: fenAfter('d4', 'd5') })
      advance.reject(new EngineFailedError('worker failed to load or crashed'))
      await flush()
      expect(session.botStatus()).toMatchObject({ kind: 'error' })
      expect(session.engineRecovery()).toBe('restarting') // waiting for the retry delay

      session.undo() // back to the start: its analysis is cached and no move needs feedback
      await flush()
      expect(session.game.length).toBe(0)
      expect(session.botStatus()).toEqual({ kind: 'your-move' })
      expect(session.engineRecovery()).toBeNull()
      expect(session.engineRecovering()).toBe(false)
      expect(count()).toBe(1) // no engine request was needed

      // Replaying 1.d4 uses the cached analyses; the next new position asks a fresh engine.
      session.userMove('d4')
      await flush()
      expect(session.feedbackFor(1)).toMatchObject({ state: 'ready', feedback: { kind: 'evaluated' } })
      expect(count()).toBe(2)
      expect(engine().last()).toMatchObject({ kind: 'analyse', fen: fenAfter('d4', 'd5') })
    })
  }

  it('once the automatic retries are used up the message asks for an action; that action retries', async () => {
    const { session, engine, engines } = setup(parseBotMode('?testBot=d5'), { retryDelaysMs: [] })
    session.start()
    await flush()
    engine().last().reject(new EngineFailedError('worker failed to load or crashed'))
    await flush()
    expect(session.botStatus()).toMatchObject({ kind: 'error' })
    expect(session.engineRecovery()).toBe('needs-action')

    session.userMove('d4') // needs the start position analysed again: a fresh engine
    await flush()
    expect(engines).toHaveLength(2)
    expect(session.engineRecovery()).toBe('restarting') // a request is in flight
    answer(engine().last(), { cp: 30 }, ['e4'])
    await flush()
    expect(session.engineRecovery()).toBeNull()
    expect(session.botStatus()).toMatchObject({ kind: 'thinking' })
  })

  it('a fatal (non-engine) error is not reported as a restart', async () => {
    const { session, engine } = setup(parseBotMode('?testBot=Ke2'))
    session.start()
    await flush()
    answer(engine().last(), { cp: 30 }, ['e4'])
    await flush()
    session.userMove('e4') // the scripted reply Ke2 is not legal for Black here
    await flush()
    expect(session.botStatus()).toMatchObject({ kind: 'error' })
    expect(session.engineRecovery()).toBeNull()
    expect(session.engineRecovering()).toBe(false)
  })
})

describe('GameSession: bot theory replies from the explorer snapshot (T-206)', () => {
  const snapshot: ExplorerSnapshot = {
    source: 'https://explorer.lichess.ovh/masters',
    fetched: '2026-01-01',
    start: ['e2e4', 'e7e5', 'b1c3'],
    min_games: 1,
    min_share: 0,
    max_ply: 4,
    nodes: [
      {
        play: ['e2e4', 'e7e5', 'b1c3'],
        total: 100,
        opening: 'Vienna Game',
        moves: [
          { uci: 'g8f6', san: 'Nf6', white: 30, draws: 20, black: 10 },
          { uci: 'b8c6', san: 'Nc6', white: 10, draws: 10, black: 10 },
        ],
      },
    ],
  }

  async function playToTheory(rng: number) {
    const { session, engine } = setup({ kind: 'engine' }, { explorer: new ExplorerBook([snapshot]), rng: () => rng })
    session.start()
    await flush()
    answer(engine().last(), { cp: 30 }, ['e4'])
    await flush()
    session.userMove('e4')
    answer(engine().last(), { cp: 30 }, [])
    await flush()
    session.userMove('Nc3')
    answer(engine().last(), { cp: 30 }, [])
    await flush()
    return { session, engine }
  }

  it('in the snapshot tree the bot plays a theory move, chosen by the seeded rng and never by the engine', async () => {
    const low = await playToTheory(0)
    expect(low.session.game.sanHistory().slice(2)).toEqual(['Nc3', 'Nf6'])
    expect(low.engine().calls.some((c) => c.kind === 'bot')).toBe(false)
    const high = await playToTheory(0.8)
    expect(high.session.game.sanHistory().slice(2)).toEqual(['Nc3', 'Nc6'])
    expect(high.engine().calls.some((c) => c.kind === 'bot')).toBe(false)
  })

  it('outside the snapshot tree the engine plays', async () => {
    const { session, engine } = setup({ kind: 'engine' }, { explorer: new ExplorerBook([snapshot]) })
    session.start()
    await flush()
    answer(engine().last(), { cp: 30 }, ['e4'])
    await flush()
    session.userMove('d4')
    await flush()
    answer(engine().last(), { cp: 25 }, [])
    await flush()
    expect(engine().calls.some((c) => c.kind === 'bot')).toBe(true)
  })
})

/*
 * T-217: play a different move from an earlier position (branch). Two engine
 * lanes as in the app (`setupLanes`); scores and moves are TEST DATA, every
 * move is legal in its position (chess.js).
 */
/** Answer an analysis call with `cp` and the first legal move of its position as the line. */
function answerAny(call: Call, cp: number): void {
  const first = new Chess(call.fen).moves()[0]
  answer(call, { cp }, first ? [first] : [])
}

describe('GameSession: branch from an earlier position (T-217)', () => {
  /** 1.e4 e5 2.Nc3 Nc6 against the scripted bot `?testBot=<script>`. */
  async function toViennaNc6(script = 'e5,Nc6,Nf6') {
    const s = setupLanes(parseBotMode(`?testBot=${script}`))
    s.session.start()
    await flush()
    s.session.userMove('e4')
    await flush()
    s.session.userMove('Nc3')
    await flush()
    expect(s.session.game.sanHistory()).toEqual(['e4', 'e5', 'Nc3', 'Nc6'])
    return s
  }

  it('mid-game: a move at an earlier user-to-move position truncates the later moves; feedback, book status and the bot follow the new line', async () => {
    const { session, ana } = await toViennaNc6()
    expect(session.bookStatus().kind).toBe('book') // 1.e4 e5 2.Nc3 Nc6 is in the Vienna book data
    expect(session.feedbackFor(3)).toMatchObject({ state: 'ready', feedback: { label: 'book', playedSan: 'Nc3' } })

    session.jumpTo(2) // after 1...e5: White (the user) to move
    expect(session.canMoveAt(2)).toBe(true)
    expect(session.canUserMove()).toBe(false) // the live end is not shown
    expect(session.userMove('Nf3')).toMatchObject({ san: 'Nf3' })
    // The scripted bot (no delay) answers at once and counts its moves over
    // the new line: its 2nd entry answers 2.Nf3. 2.Nc3 Nc6 are gone.
    expect(session.game.sanHistory()).toEqual(['e4', 'e5', 'Nf3', 'Nc6'])
    expect(session.game.ply).toBe(4) // the view follows the new line to its live end
    expect(session.feedbackFor(3)).toEqual({ state: 'pending' }) // the old 2.Nc3 feedback is not reused
    expect(session.feedbackFor(1)).toMatchObject({ state: 'ready', feedback: { label: 'book' } }) // kept: still in the line
    expect(session.bookStatus()).toEqual({ kind: 'none' })
    await flush()
    expect(session.game.sanHistory()).toEqual(['e4', 'e5', 'Nf3', 'Nc6'])

    // Feedback for 2.Nf3 is computed for the new line (out of book: engine analyses).
    let guard = 0
    while (session.feedbackFor(3)?.state === 'pending' && guard++ < 5) {
      const call = ana().pending()[0]
      expect(call).toBeDefined()
      answerAny(call, 20)
      await flush()
    }
    const fb = session.feedbackFor(3)
    expect(fb).toMatchObject({ state: 'ready', feedback: { kind: 'evaluated', label: 'good', playedSan: 'Nf3' } })
    expect(fb?.state === 'ready' && fb.feedback.text).toContain('Out of book (book moves here: Nc3)')

    // Right/End only follow the new line.
    session.jumpTo(0)
    session.stepView(1)
    expect(session.game.ply).toBe(1)
    session.stepView(10)
    expect(session.game.ply).toBe(4)
    expect(session.game.fen()).toBe(fenAfter('e4', 'e5', 'Nf3', 'Nc6'))
    session.stepView(1) // at the end: no-op
    expect(session.game.ply).toBe(4)
  })

  it('at the very start (ply 0): the whole game is replaced', async () => {
    const { session } = await toViennaNc6()
    session.jumpTo(0)
    expect(session.canMoveAt(0)).toBe(true)
    expect(session.userMove('d4')).not.toBeNull()
    expect(session.game.sanHistory()).toEqual(['d4', 'e5']) // the script starts again (no delay: at once)
    expect(session.game.ply).toBe(2)
    expect(session.feedbackFor(1)).toEqual({ state: 'pending' }) // 1.d4, not the old 1.e4 book feedback
    expect(session.feedbackFor(3)).toBeNull()
    await flush()
    expect(session.game.sanHistory()).toEqual(['d4', 'e5'])
  })

  it('a bot-to-move earlier position stays read-only (as White and as Black); illegal moves change nothing', async () => {
    const { session } = await toViennaNc6()
    for (const ply of [1, 3]) {
      session.jumpTo(ply)
      expect(session.canMoveAt(ply)).toBe(false)
      expect(session.userMove('a6')).toBeNull()
      expect(session.game.sanHistory()).toEqual(['e4', 'e5', 'Nc3', 'Nc6'])
      expect(session.game.ply).toBe(ply)
    }
    session.jumpTo(2)
    expect(session.userMove('Nf6')).toBeNull() // illegal for White
    expect(session.userMove({ from: 'e4', to: 'e6' })).toBeNull()
    expect(session.game.sanHistory()).toEqual(['e4', 'e5', 'Nc3', 'Nc6'])
    expect(session.game.ply).toBe(2)
    expect(session.canMoveAt(4)).toBe(true) // the live end
    expect(session.canMoveAt(5)).toBe(false)
    expect(session.canMoveAt(-1)).toBe(false)

    const black = setupLanes(parseBotMode('?testBot=e4,Nc3'))
    black.session.start()
    black.session.newGame('b')
    await flush()
    black.session.userMove('e5')
    await flush()
    expect(black.session.game.sanHistory()).toEqual(['e4', 'e5', 'Nc3'])
    black.session.jumpTo(0) // White (the bot) to move
    expect(black.session.canMoveAt(0)).toBe(false)
    expect(black.session.userMove('d4')).toBeNull()
    black.session.jumpTo(1) // Black (the user) to move: branch
    expect(black.session.userMove('c5')).not.toBeNull()
    await flush()
    expect(black.session.game.sanHistory()).toEqual(['e4', 'c5', 'Nc3'])
  })

  it('while the scripted bot is thinking (delayed reply): the old line reply never appears', async () => {
    const s = setupLanes(parseBotMode('?testBot=e5,Nc6,Nf6&testBotDelayMs=1000'))
    const { session } = s
    session.start()
    await flush()
    session.userMove('e4')
    await flush()
    s.wake()
    await flush()
    session.userMove('Nc3')
    await flush()
    s.wake()
    await flush()
    session.userMove('Bc4') // the bot now waits to play its 3rd entry, Nf6
    await flush()
    expect(session.botStatus()).toEqual({ kind: 'thinking' })
    session.jumpTo(2)
    session.userMove('Nf3') // branch while the reply to 3.Bc4 is pending
    await flush()
    s.wake() // the old line's delay ends: its reply is dropped
    await flush()
    expect(session.game.sanHistory()).toEqual(['e4', 'e5', 'Nf3'])
    expect(session.botStatus()).toEqual({ kind: 'thinking' })
    s.wake() // the new line's reply
    await flush()
    expect(session.game.sanHistory()).toEqual(['e4', 'e5', 'Nf3', 'Nc6'])
  })

  for (const rejectOnCancel of [true, false]) {
    const how = rejectOnCancel ? 'engine rejects the cancelled request' : 'late result still arrives'

    it(`while the engine bot is thinking: no stale bot move, the bot answers the new line (${how})`, async () => {
      const { session, bot } = setupLanes()
      session.start()
      await flush()
      session.userMove('d4')
      await flush()
      answerBot(bot().last('bot'), 'Nf6')
      await flush()
      session.userMove('Bg5')
      await flush()
      bot().rejectOnCancel = rejectOnCancel
      const stale = bot().last('bot')
      expect(stale).toMatchObject({ fen: fenAfter('d4', 'Nf6', 'Bg5'), settled: false })

      session.jumpTo(2)
      expect(session.userMove('Nf3')).not.toBeNull()
      expect(bot().cancels).toBeGreaterThan(0)
      if (!stale.settled) answerBot(stale, 'e6') // the old line's reply arrives late
      await flush()
      expect(session.game.sanHistory()).toEqual(['d4', 'Nf6', 'Nf3'])
      const fresh = bot().last('bot')
      expect(fresh).not.toBe(stale)
      expect(fresh).toMatchObject({ kind: 'bot', fen: fenAfter('d4', 'Nf6', 'Nf3') })
      answerBot(fresh, 'g6')
      await flush()
      expect(session.game.sanHistory()).toEqual(['d4', 'Nf6', 'Nf3', 'g6'])
    })

    it(`while analysis is in flight: the stale analysis, eval and feedback of the old line are ignored (${how})`, async () => {
      const { session, ana } = setupLanes(parseBotMode('?testBot=d5,Nf6'))
      session.start()
      await flush()
      ana().rejectOnCancel = rejectOnCancel
      answer(ana().last(), { cp: 30 }, ['e4'])
      await flush()
      session.userMove('d4')
      await flush()
      answer(ana().last(), { cp: 25 }, ['d5'])
      await flush()
      expect(session.feedbackFor(1)).toMatchObject({ state: 'ready', feedback: { label: 'good' } })
      answer(ana().last(), { cp: 20 }, ['c4']) // advance analysis after 1...d5
      await flush()
      session.userMove('c4')
      await flush()
      expect(session.game.sanHistory()).toEqual(['d4', 'd5', 'c4', 'Nf6'])
      const stale = ana().last()
      expect(stale).toMatchObject({ kind: 'analyse', fen: fenAfter('d4', 'd5', 'c4'), settled: false })

      session.jumpTo(2)
      session.userMove('Nf3') // branch while 2.c4 is being analysed
      expect(ana().cancels).toBeGreaterThan(0)
      if (!stale.settled) answer(stale, { cp: -900 }, ['dxc4'])
      await flush()
      expect(session.game.sanHistory()).toEqual(['d4', 'd5', 'Nf3', 'Nf6'])
      expect(session.evalFor(fenAfter('d4', 'd5', 'c4'))).toBeNull() // not cached, so never shown
      expect(session.feedbackFor(3)).toEqual({ state: 'pending' }) // no label of the old 2.c4

      const fresh = ana().last()
      expect(fresh).toMatchObject({ kind: 'analyse', fen: fenAfter('d4', 'd5', 'Nf3'), settled: false })
      answer(fresh, { cp: 20 }, ['Nf6'])
      await flush()
      expect(session.feedbackFor(3)).toMatchObject({
        state: 'ready',
        feedback: { kind: 'evaluated', label: 'good', playedSan: 'Nf3' },
      })
      expect(session.evalFor(fenAfter('d4', 'd5', 'Nf3'))).toEqual({ cp: 20 })
    })
  }

  it('Undo after a branch takes back the new line only; while viewing an earlier position it acts on the live end and the view goes to the new end', async () => {
    const { session } = await toViennaNc6('e5,Nc6')
    session.jumpTo(2)
    session.userMove('Nf3')
    await flush()
    expect(session.game.sanHistory()).toEqual(['e4', 'e5', 'Nf3', 'Nc6'])
    session.jumpTo(1) // viewing an earlier (bot-to-move) position
    session.undo()
    expect(session.game.sanHistory()).toEqual(['e4', 'e5']) // the old 2.Nc3 line does not come back
    expect(session.game.ply).toBe(2)
    expect(session.feedbackFor(3)).toBeNull()
    session.undo()
    expect(session.game.length).toBe(0)
    expect(session.canUndo()).toBe(false)
  })

  it('a stale analysis rejection (not an engine failure) after undo does not stop a later advance analysis of that position', async () => {
    const AFTER_E4_E5 = fenAfter('e4', 'e5')
    const { session, ana } = setupLanes(parseBotMode('?testBot=e5'))
    session.start()
    await flush()
    answer(ana().last(), { cp: 30 }, ['e4'])
    await flush()
    session.userMove('e4')
    await flush()
    expect(session.game.sanHistory()).toEqual(['e4', 'e5'])
    const stale = ana().last()
    expect(stale).toMatchObject({ kind: 'analyse', fen: AFTER_E4_E5, settled: false })
    ana().rejectOnCancel = false
    session.undo()
    await flush()
    stale.reject(new Error('engine sent no score')) // arrives after the undo
    await flush()
    session.userMove('e4')
    await flush()
    expect(session.game.sanHistory()).toEqual(['e4', 'e5'])
    const fresh = ana().last()
    expect(fresh).not.toBe(stale)
    expect(fresh).toMatchObject({ kind: 'analyse', fen: AFTER_E4_E5, settled: false })
  })

  it('two-player test mode (?testBot=off) keeps earlier positions read-only', async () => {
    const { session } = setup({ kind: 'off' })
    session.start()
    session.userMove('e4')
    session.userMove('e5')
    session.jumpTo(1)
    expect(session.canMoveAt(1)).toBe(false)
    expect(session.userMove('c5')).toBeNull()
    session.jumpTo(0)
    expect(session.userMove('d4')).toBeNull()
    expect(session.game.sanHistory()).toEqual(['e4', 'e5'])
    expect(session.canMoveAt(2)).toBe(true)
  })
})

/*
 * T-218: bot replies on/off. Manual mode = coach on, bot off: the user moves
 * both sides and every move gets feedback. Scores and moves are TEST DATA;
 * every move is legal in its position (chess.js).
 */
describe('GameSession: manual mode, bot replies off (T-218)', () => {
  /** Answer pending analysis calls until none is left (bounded). */
  async function drain(ana: () => FakeEngine, cp = 20) {
    for (let i = 0; i < 10; i++) {
      await flush() // let the session request its next analysis
      const call = ana().pending()[0]
      if (!call) return
      answerAny(call, cp)
      await flush()
    }
  }

  it('1.e4 e5 2.Nc3 Nc6 by hand: the bot never moves; feedback for both sides; book status follows; the start and every live position are analysed', async () => {
    const { session, ana, botEngines } = setupLanes({ kind: 'engine' }, { botReplies: false })
    expect(session.botReplies).toBe(false)
    expect(session.manual).toBe(true)
    expect(session.coaching).toBe(true)
    session.start()
    await flush()
    expect(session.botStatus()).toEqual({ kind: 'manual' })
    expect(ana().last()).toMatchObject({ kind: 'analyse', fen: START_FEN })
    answer(ana().last(), { cp: 30 }, ['e4'])
    await flush()

    const sans = ['e4', 'e5', 'Nc3', 'Nc6']
    for (let i = 0; i < sans.length; i++) {
      expect(session.canUserMove()).toBe(true)
      expect(session.userMove(sans[i])).toMatchObject({ san: sans[i] })
      expect(session.feedbackFor(i + 1)).toMatchObject({ state: 'ready', feedback: { label: 'book', playedSan: sans[i] } })
      expect(session.feedbackPly()).toBe(i + 1)
      await flush()
      // The live position is analysed in advance whichever side is to move.
      const fen = fenAfter(...sans.slice(0, i + 1))
      const call = ana().last()
      expect(call).toMatchObject({ kind: 'analyse', fen, settled: false })
      answer(call, { cp: 25 }, [new Chess(fen).moves()[0]])
      await flush()
      expect(session.evalFor(fen)).toEqual({ cp: 25 })
    }
    expect(session.game.sanHistory()).toEqual(sans)
    expect(botEngines).toHaveLength(0) // no bot search ever
    expect(session.bookStatus().kind).toBe('book')
    expect(session.botStatus()).toEqual({ kind: 'manual' })
  })

  it('an out-of-book move of either side gets engine feedback', async () => {
    const { session, ana } = setupLanes({ kind: 'engine' }, { botReplies: false })
    session.start()
    await flush()
    answer(ana().last(), { cp: 30 }, ['e4'])
    await flush()
    session.userMove('d4')
    expect(session.feedbackFor(1)).toEqual({ state: 'pending' })
    await drain(ana)
    expect(session.feedbackFor(1)).toMatchObject({ state: 'ready', feedback: { kind: 'evaluated', playedSan: 'd4' } })
    session.userMove('h5') // Black, by hand
    expect(session.feedbackFor(2)).toEqual({ state: 'pending' })
    await drain(ana)
    expect(session.feedbackFor(2)).toMatchObject({ state: 'ready', feedback: { kind: 'evaluated', playedSan: 'h5' } })
    expect(session.game.sanHistory()).toEqual(['d4', 'h5'])
  })

  for (const rejectOnCancel of [true, false]) {
    const how = rejectOnCancel ? 'engine rejects the cancelled request' : 'late result still arrives'

    it(`switching off while the engine bot is thinking: no bot move is ever appended (${how})`, async () => {
      const { session, ana, bot } = setupLanes()
      session.start()
      await flush()
      answer(ana().last(), { cp: 30 }, ['e4'])
      await flush()
      session.userMove('d4')
      await flush()
      bot().rejectOnCancel = rejectOnCancel
      const pending = bot().last('bot')
      expect(pending).toMatchObject({ kind: 'bot', fen: AFTER_D4, settled: false })
      expect(session.botStatus()).toEqual({ kind: 'thinking' })

      session.setBotReplies(false)
      expect(bot().cancels).toBeGreaterThan(0)
      expect(session.botStatus()).toEqual({ kind: 'manual' })
      if (!pending.settled) answerBot(pending, 'Nf6') // the search ends after the switch
      await flush()
      await drain(ana)
      expect(session.game.sanHistory()).toEqual(['d4'])
      expect(bot().calls.filter((c) => c.kind === 'bot')).toHaveLength(1)
      // The user now moves Black by hand, with feedback.
      expect(session.canUserMove()).toBe(true)
      expect(session.userMove('d5')).not.toBeNull()
      await drain(ana)
      expect(session.game.sanHistory()).toEqual(['d4', 'd5'])
      expect(session.feedbackFor(2)).toMatchObject({ state: 'ready', feedback: { playedSan: 'd5' } })
      expect(bot().calls.filter((c) => c.kind === 'bot')).toHaveLength(1)
    })
  }

  it('switching off during a delayed scripted reply: the reply is dropped', async () => {
    const s = setupLanes(parseBotMode('?testBot=e5,Nc6&testBotDelayMs=1500'))
    const { session } = s
    session.start()
    await flush()
    session.userMove('e4')
    await flush()
    expect(session.botStatus()).toEqual({ kind: 'thinking' })
    session.setBotReplies(false)
    s.wake() // the delay ends after the switch
    await flush()
    s.wake()
    await flush()
    expect(session.game.sanHistory()).toEqual(['e4'])
    expect(session.botStatus()).toEqual({ kind: 'manual' })
  })

  it("switching on when it is the bot's turn makes the bot move; on the user's turn it waits for the user", async () => {
    // Bot's turn: manual 1.d4 as White (the user), then switch on: the bot (Black) answers.
    const a = setupLanes({ kind: 'engine' }, { botReplies: false })
    a.session.start()
    await flush()
    a.session.userMove('d4')
    await flush()
    expect(a.botEngines).toHaveLength(0)
    a.session.setBotReplies(true)
    expect(a.session.manual).toBe(false)
    expect(a.session.botStatus()).toEqual({ kind: 'thinking' })
    await flush()
    const search = a.bot().last('bot')
    expect(search).toMatchObject({ kind: 'bot', fen: AFTER_D4 })
    answerBot(search, 'Nf6')
    await flush()
    expect(a.session.game.sanHistory()).toEqual(['d4', 'Nf6'])
    expect(a.session.botStatus()).toEqual({ kind: 'your-move' })

    // User's turn: manual 1.d4 Nf6 (White to move, the user plays White), then switch on: no bot move.
    const b = setupLanes(parseBotMode('?testBot=e5,Nc6'), { botReplies: false })
    b.session.start()
    await flush()
    b.session.userMove('d4')
    b.session.userMove('Nf6')
    await flush()
    b.session.setBotReplies(true)
    await flush()
    expect(b.session.game.sanHistory()).toEqual(['d4', 'Nf6'])
    expect(b.session.botStatus()).toEqual({ kind: 'your-move' })
    expect(b.botEngines).toHaveLength(0)
    expect(b.session.userMove('c4')).not.toBeNull()
    await flush()
    // The script counts the bot's (Black's) moves in the game: 1...Nf6 was its 1st, so it plays its 2nd entry.
    expect(b.session.game.sanHistory()).toEqual(['d4', 'Nf6', 'c4', 'Nc6'])
  })

  it('branching from an earlier position works for either side to move', async () => {
    const { session } = setupLanes({ kind: 'engine' }, { botReplies: false })
    session.start()
    for (const san of ['e4', 'e5', 'Nc3', 'Nc6']) session.userMove(san)
    await flush()
    session.jumpTo(1) // Black to move
    expect(session.canMoveAt(1)).toBe(true)
    expect(session.userMove('c5')).not.toBeNull()
    expect(session.game.sanHistory()).toEqual(['e4', 'c5'])
    expect(session.game.ply).toBe(2)
    expect(session.feedbackFor(2)).not.toBeNull() // Black's move gets feedback (book or engine)
    expect(session.feedbackFor(3)).toBeNull() // 2.Nc3 is gone
    session.userMove('Nf3')
    session.userMove('d6')
    session.jumpTo(2) // White to move
    expect(session.canMoveAt(2)).toBe(true)
    expect(session.userMove('Nc3')).not.toBeNull()
    expect(session.game.sanHistory()).toEqual(['e4', 'c5', 'Nc3'])
    expect(session.feedbackFor(4)).toBeNull()
    await flush()
    expect(session.game.sanHistory()).toEqual(['e4', 'c5', 'Nc3']) // the bot never answers
  })

  it('undo takes back one ply; resign resigns for the side to move; New game keeps the bot off', async () => {
    const { session } = setupLanes({ kind: 'engine' }, { botReplies: false })
    session.start()
    expect(session.canUndo()).toBe(false)
    session.userMove('e4')
    session.userMove('e5')
    session.undo()
    expect(session.game.sanHistory()).toEqual(['e4'])
    session.resign() // Black to move
    expect(session.game.status()).toMatchObject({ over: true, reason: 'resignation' })
    expect(session.game.status()).toMatchObject({ winner: 'w' })
    session.undo() // takes back the resignation only
    expect(session.game.status().over).toBe(false)
    expect(session.game.sanHistory()).toEqual(['e4'])
    session.newGame('b')
    await flush()
    expect(session.game.length).toBe(0) // no bot first move
    expect(session.manual).toBe(true)
    expect(session.userMove('e4')).not.toBeNull()
  })

  it('?testBot=off is unchanged: no coach, the toggle has no effect on it', () => {
    const { session } = setup({ kind: 'off' }, { botReplies: false })
    expect(session.coaching).toBe(false)
    expect(session.manual).toBe(false)
    expect(session.botStatus()).toEqual({ kind: 'off' })
    session.userMove('e4')
    expect(session.feedbackFor(1)).toBeNull()
  })
})

describe('GameSession: loadLine, Explorer deep link (T-506)', () => {
  it('a legal line fills the history, the view is at the last move, and the next move gets feedback', async () => {
    const { session } = setup()
    session.start()
    expect(session.loadLine('w', ['e4', 'e5', 'Nc3', 'Nf6'])).toBe(true)
    await flush()
    expect(session.game.sanHistory()).toEqual(['e4', 'e5', 'Nc3', 'Nf6'])
    expect(session.userMove('Nf3')).not.toBeNull()
    expect(session.feedbackFor(5)).not.toBeNull()
  })

  it('an illegal line returns false and changes nothing', async () => {
    const { session } = setup({ kind: 'off' })
    session.start()
    session.userMove('e4')
    expect(session.loadLine('w', ['d4', 'd5', 'Qh8'])).toBe(false)
    expect(session.game.sanHistory()).toEqual(['e4'])
  })

  it('as Black with the bot to move after the line, the bot still replies (book move)', async () => {
    const { session } = setup()
    session.start()
    expect(session.loadLine('b', ['e4', 'e5'])).toBe(true)
    await flush()
    expect(session.game.sanHistory().slice(0, 2)).toEqual(['e4', 'e5'])
    expect(session.game.sanHistory().length).toBe(3)
  })
})
