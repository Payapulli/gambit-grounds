import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { START_FEN } from '../chess/game'
import {
  EngineCancelledError,
  EngineFailedError,
  type Analysis,
  type BotMove,
  type Budget,
  type Score,
} from '../engine/engine'
import { ENGINE_ELO_MAX, ENGINE_ELO_MIN } from '../engine/strength'
import { viennaBook } from '../openings/book'
import { GameSession, type CoachEngine } from './session'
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

    it(`rewind while the bot is thinking: nothing applied; the bot resumes at the latest position (${how})`, async () => {
      const { session, engine } = await toBotThinking(rejectOnCancel)
      const bot = engine().last('bot')
      session.jumpTo(0)
      if (!bot.settled) answerBot(bot, 'd5')
      await flush()
      expect(session.game.length).toBe(1)
      expect(session.botStatus()).toEqual({ kind: 'viewing' })
      expect(engine().pending()).toHaveLength(0)
      session.jumpTo(1)
      await flush()
      const again = engine().last('bot')
      expect(again).not.toBe(bot)
      answerBot(again, 'Nf6')
      await flush()
      expect(session.game.sanHistory()).toEqual(['d4', 'Nf6'])
    })

    it(`rewind while feedback is being computed: the late (stale) analysis is not used (${how})`, async () => {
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
      if (!stale.settled) answer(stale, { cp: -900 }, ['d5']) // would be a blunder
      await flush()
      const fresh = engine().last()
      expect(fresh).not.toBe(stale)
      expect(fresh).toMatchObject({ kind: 'analyse', fen: AFTER_D4 })
      expect(session.feedbackFor(1)).toEqual({ state: 'pending' })
      answer(fresh, { cp: 25 }, ['d5'])
      await flush()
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
