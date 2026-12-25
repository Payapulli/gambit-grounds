import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { START_FEN } from '../chess/game'
import { EngineCancelledError, type AnalyseOptions, type Analysis, type BotMove, type Budget, type Score } from '../engine/engine'
import { toWhitePov } from '../engine/uci'
import { ANALYSIS_BUDGET, BOT_BUDGET, GameSession, TOP_LINES_BUDGET, type CoachEngine, type SessionOptions } from './session'
import { TOP_LINES_COUNT } from './topLines'

/*
 * Top-3 engine lines in the session (T-222). Fake engine: every request is a
 * promise the test settles by hand (a "delayed" engine), so the order of
 * events is fully controlled. Scores and moves are TEST DATA, not Stockfish
 * output; every move is legal in its position (built with chess.js).
 */
interface Call {
  kind: 'analyse' | 'bot'
  fen: string
  budget?: Budget
  multiPv: number
  settled: boolean
  resolve: (v: Analysis | BotMove) => void
  reject: (e: Error) => void
}

class FakeEngine implements CoachEngine {
  calls: Call[] = []
  cancels = 0
  /** Real-engine behaviour: cancel() rejects pending requests. Off = results arrive late anyway. */
  rejectOnCancel = true
  /** Request promise -> its call (for engines with cancelRequest). */
  protected requests = new Map<Promise<unknown>, Call>()
  private push(kind: Call['kind'], fen: string, budget: Budget | undefined, multiPv: number): Promise<Analysis | BotMove> {
    let made: Call | undefined
    const p = new Promise<Analysis | BotMove>((resolve, reject) => {
      const call: Call = {
        kind,
        fen,
        budget,
        multiPv,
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
      made = call
    })
    if (made) this.requests.set(p, made)
    return p
  }
  analyse(fen: string, budget?: Budget, options?: AnalyseOptions): Promise<Analysis> {
    return this.push('analyse', fen, budget, options?.multiPv ?? 1) as Promise<Analysis>
  }
  botMove(fen: string, _elo: number, budget?: Budget): Promise<BotMove> {
    return this.push('bot', fen, budget, 1) as Promise<BotMove>
  }
  cancel(): void {
    this.cancels++
    if (!this.rejectOnCancel) return
    for (const c of this.calls) if (!c.settled) c.reject(new EngineCancelledError())
  }
  newGame(): void {
    this.cancel()
  }
  dispose(): void {
    this.cancel()
  }
  pending(): Call[] {
    return this.calls.filter((c) => !c.settled)
  }
  linesCalls(): Call[] {
    return this.calls.filter((c) => c.kind === 'analyse' && c.multiPv === TOP_LINES_COUNT)
  }
  plainCalls(): Call[] {
    return this.calls.filter((c) => c.kind === 'analyse' && c.multiPv === 1)
  }
}

const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0))
}

function fenAfter(...sans: string[]): string {
  const c = new Chess()
  for (const s of sans) c.move(s)
  return c.fen()
}

/** Resolve a classification analysis (MultiPV 1). */
function answer(call: Call, score: Score, line: string[]): void {
  const c = new Chess(call.fen)
  const moves = line.map((s) => c.move(s))
  call.resolve({ fen: call.fen, score, bestMove: { uci: moves[0].lan, san: moves[0].san }, pv: moves.map((m) => m.san), depth: 18 })
}

/** Resolve a top-3 search: `lines` are [side-to-move cp, SAN line] best first. */
function answerLines(call: Call, lines: Array<[number, string[]]>): void {
  const stm = new Chess(call.fen).turn()
  const topLines = lines.map(([cp, sans]) => {
    const c = new Chess(call.fen)
    const moves = sans.map((s) => c.move(s))
    return {
      move: { uci: moves[0].lan, san: moves[0].san },
      scoreStm: { cp },
      score: toWhitePov({ cp }, stm),
      pv: moves.map((m) => m.san),
    }
  })
  call.resolve({
    fen: call.fen,
    score: topLines[0].score,
    bestMove: topLines[0].move,
    pv: topLines[0].pv,
    depth: 16,
    topMoves: topLines.map((l) => l.move.san),
    topLines: { depth: 16, lines: topLines },
  })
}

const START_LINES: Array<[number, string[]]> = [
  [30, ['e4', 'e5', 'Nf3', 'Nc6']],
  [25, ['d4', 'd5', 'c4', 'e6']],
  [20, ['Nf3', 'Nf6', 'd4', 'd5']],
]

function setup(extra: Partial<SessionOptions> = {}, twoLanes = false) {
  const analysis: FakeEngine[] = []
  const bots: FakeEngine[] = []
  const session = new GameSession({
    createEngine: () => {
      const e = new FakeEngine()
      analysis.push(e)
      return e
    },
    ...(twoLanes
      ? {
          createBotEngine: () => {
            const e = new FakeEngine()
            bots.push(e)
            return e
          },
        }
      : {}),
    rng: () => 0,
    topLines: true,
    ...extra,
  })
  const engine = () => analysis[analysis.length - 1]
  const bot = () => bots[bots.length - 1]
  return { session, engine, bot }
}

/** Start; answer the advance analysis of the start position; the top-3 search follows. */
async function startToLines(extra: Partial<SessionOptions> = {}, twoLanes = false) {
  const s = setup(extra, twoLanes)
  s.session.start()
  await flush()
  answer(s.engine().plainCalls()[0], { cp: 30 }, ['e4'])
  await flush()
  return s
}

describe('top-3 lines: budget and results (AC1, AC2)', () => {
  it('the budget constant is node/depth only (no time), and the existing budgets are unchanged', () => {
    expect(TOP_LINES_BUDGET).toEqual({ depth: 16, nodes: 1_500_000 })
    expect('maxTimeMs' in TOP_LINES_BUDGET).toBe(false)
    expect('movetimeMs' in TOP_LINES_BUDGET).toBe(false)
    expect(ANALYSIS_BUDGET).toEqual({ depth: 18, maxTimeMs: 1500 })
    expect(BOT_BUDGET).toEqual({ movetimeMs: 700 })
  })

  it('searches the shown position with MultiPV 3 and the budget, after the advance analysis; exposes the lines', async () => {
    const { session, engine } = await startToLines()
    const calls = engine().calls
    expect(calls.map((c) => [c.fen, c.multiPv])).toEqual([
      [START_FEN, 1], // advance analysis first
      [START_FEN, TOP_LINES_COUNT],
    ])
    expect(calls[1].budget).toEqual(TOP_LINES_BUDGET)
    expect(session.topLinesState(START_FEN)).toBe('searching')
    expect(session.topLinesFor(START_FEN)).toBeNull()
    answerLines(calls[1], START_LINES)
    await flush()
    const r = session.topLinesFor(START_FEN)!
    expect(session.topLinesState(START_FEN)).toBe('ready')
    expect(r.depth).toBe(16)
    expect(r.lines.map((l) => [l.uci, l.san, l.scoreStm, l.score])).toEqual([
      ['e2e4', 'e4', { cp: 30 }, { cp: 30 }],
      ['d2d4', 'd4', { cp: 25 }, { cp: 25 }],
      ['g1f3', 'Nf3', { cp: 20 }, { cp: 20 }],
    ])
    expect(r.lines[0].pv).toEqual(['e4', 'e5', 'Nf3', 'Nc6'])
  })

  it('a cached position triggers no new search (view away and back)', async () => {
    const { session, engine } = setup({ botReplies: false })
    session.start()
    await flush()
    answer(engine().plainCalls()[0], { cp: 30 }, ['e4'])
    await flush()
    answerLines(engine().linesCalls()[0], START_LINES)
    await flush()
    session.userMove('e4') // book move: no feedback search
    await flush()
    const afterE4 = fenAfter('e4')
    answer(engine().plainCalls()[1], { cp: -30 }, ['e5'])
    await flush()
    answerLines(engine().linesCalls()[1], [
      [30, ['e5', 'Nf3']],
      [20, ['c5', 'Nf3']],
      [10, ['e6', 'd4']],
    ])
    await flush()
    expect(session.topLinesFor(afterE4)?.lines.map((l) => [l.san, l.scoreStm, l.score])).toEqual([
      ['e5', { cp: 30 }, { cp: -30 }],
      ['c5', { cp: 20 }, { cp: -20 }],
      ['e6', { cp: 10 }, { cp: -10 }],
    ])
    const before = engine().linesCalls().length
    session.jumpTo(0)
    await flush()
    session.jumpTo(1)
    await flush()
    expect(engine().linesCalls()).toHaveLength(before)
    expect(engine().pending()).toHaveLength(0)
    expect(session.topLinesState(START_FEN)).toBe('ready')
  })

  it('off by default: no top-3 search at all', async () => {
    const { session, engine } = setup({ topLines: undefined })
    session.start()
    await flush()
    answer(engine().plainCalls()[0], { cp: 30 }, ['e4'])
    await flush()
    expect(engine().linesCalls()).toHaveLength(0)
  })

  it('an incomplete engine result is not cached and not searched again in a loop', async () => {
    const { session, engine } = await startToLines()
    const call = engine().linesCalls()[0]
    call.resolve({ fen: START_FEN, score: { cp: 30 }, bestMove: { uci: 'e2e4', san: 'e4' }, pv: ['e4'], depth: 16, topLines: null })
    await flush()
    expect(session.topLinesFor(START_FEN)).toBeNull()
    expect(session.topLinesState(START_FEN)).toBe('none')
    expect(engine().linesCalls()).toHaveLength(1)
  })
})

describe('top-3 lines: scheduling (AC5)', () => {
  it('bot mode: nothing for the bot\'s turn; the user\'s move stops a running search at once and feedback goes first', async () => {
    const { session, engine } = await startToLines()
    const lines = engine().linesCalls()[0]
    session.userMove('d4') // out of book
    expect(lines.settled).toBe(true) // stopped (cancel) at once
    await flush()
    const after = engine().calls[engine().calls.length - 1]
    expect(after).toMatchObject({ kind: 'analyse', fen: fenAfter('d4'), multiPv: 1 }) // feedback's analysis next
    answer(after, { cp: 25 }, ['d5'])
    await flush()
    // Bot's turn: the bot searches, no top-3 search for this position.
    expect(engine().calls[engine().calls.length - 1]).toMatchObject({ kind: 'bot', fen: fenAfter('d4') })
    expect(engine().linesCalls().map((c) => c.fen)).toEqual([START_FEN])
    expect(session.topLinesState(fenAfter('d4'))).toBe('none')
  })

  it('two lanes: the top-3 search never uses the bot engine and waits while the bot is to move', async () => {
    const { session, engine, bot } = await startToLines({}, true)
    answerLines(engine().linesCalls()[0], START_LINES)
    await flush()
    session.userMove('d4')
    await flush()
    // The bot engine searches the reply; the analysis engine does feedback only.
    expect(bot().calls).toHaveLength(1)
    expect(bot().calls[0]).toMatchObject({ kind: 'bot', fen: fenAfter('d4') })
    answer(engine().calls[engine().calls.length - 1], { cp: 25 }, ['d5'])
    await flush()
    expect(engine().pending()).toHaveLength(0) // no top-3 search while the bot is to move
    const reply = new Chess(fenAfter('d4')).move('Nf6')
    bot().calls[0].resolve({ fen: fenAfter('d4'), uci: reply.lan, san: reply.san })
    await flush()
    const live = fenAfter('d4', 'Nf6')
    // Advance analysis of the new position first, then its top-3 search.
    expect(engine().pending().map((c) => [c.fen, c.multiPv])).toEqual([[live, 1]])
    answer(engine().pending()[0], { cp: 30 }, ['c4'])
    await flush()
    expect(engine().pending().map((c) => [c.fen, c.multiPv])).toEqual([[live, TOP_LINES_COUNT]])
    expect(bot().calls.every((c) => c.kind === 'bot')).toBe(true)
  })

  it('bot mode: an earlier position with the bot to move gets no search; one with the user to move does', async () => {
    const { session, engine } = setup({ mode: { kind: 'script', moves: ['e5', 'Nc6'], delayMs: 0 } })
    session.start()
    await flush()
    answer(engine().plainCalls()[0], { cp: 30 }, ['e4'])
    await flush()
    answerLines(engine().linesCalls()[0], START_LINES)
    await flush()
    session.userMove('e4')
    await flush() // the scripted bot replies e5
    expect(session.game.sanHistory()).toEqual(['e4', 'e5'])
    answer(engine().pending()[0], { cp: 30 }, ['Nf3'])
    await flush()
    answerLines(engine().pending()[0], [
      [30, ['Nf3', 'Nc6']],
      [25, ['Nc3', 'Nf6']],
      [20, ['Bc4', 'Nf6']],
    ])
    await flush()
    const n = engine().linesCalls().length
    session.jumpTo(1) // after 1.e4: the bot's (Black's) turn there
    await flush()
    expect(engine().linesCalls()).toHaveLength(n)
    expect(session.topLinesState(fenAfter('e4'))).toBe('none')
  })

  it('manual mode: searches for both sides', async () => {
    const { session, engine } = setup({ botReplies: false })
    session.start()
    await flush()
    answer(engine().plainCalls()[0], { cp: 30 }, ['e4'])
    await flush()
    answerLines(engine().linesCalls()[0], START_LINES)
    await flush()
    session.userMove('e4')
    await flush()
    answer(engine().pending()[0], { cp: -30 }, ['e5'])
    await flush()
    expect(engine().pending().map((c) => [c.fen, c.multiPv])).toEqual([[fenAfter('e4'), TOP_LINES_COUNT]])
  })

  it('a view change stops the search of the old position and searches the shown one', async () => {
    const { session, engine } = setup({ botReplies: false })
    session.start()
    await flush()
    answer(engine().plainCalls()[0], { cp: 30 }, ['e4'])
    await flush()
    answerLines(engine().linesCalls()[0], START_LINES)
    await flush()
    session.userMove('e4')
    await flush()
    answer(engine().pending()[0], { cp: -30 }, ['e5'])
    await flush()
    session.userMove('e5')
    await flush()
    answer(engine().pending()[0], { cp: 30 }, ['Nf3'])
    await flush()
    const running = engine().pending()[0]
    expect(running).toMatchObject({ fen: fenAfter('e4', 'e5'), multiPv: TOP_LINES_COUNT })
    session.jumpTo(1)
    expect(running.settled).toBe(true)
    await flush()
    expect(engine().pending().map((c) => [c.fen, c.multiPv])).toEqual([[fenAfter('e4'), TOP_LINES_COUNT]])
  })
})

describe('top-3 lines: stale results are ignored (AC4, delayed fake engine)', () => {
  /** Manual mode after 1.e4 e5 with the top-3 search of the live position pending. */
  async function manualWithLinesPending() {
    const s = setup({ botReplies: false })
    s.session.start()
    await flush()
    answer(s.engine().plainCalls()[0], { cp: 30 }, ['e4'])
    await flush()
    answerLines(s.engine().linesCalls()[0], START_LINES)
    await flush()
    s.session.userMove('e4')
    await flush()
    answer(s.engine().pending()[0], { cp: -30 }, ['e5'])
    await flush()
    answerLines(s.engine().pending()[0], [
      [30, ['e5', 'Nf3']],
      [20, ['c5', 'Nf3']],
      [10, ['e6', 'd4']],
    ])
    await flush()
    s.session.userMove('e5')
    await flush()
    answer(s.engine().pending()[0], { cp: 30 }, ['Nf3'])
    await flush()
    const call = s.engine().pending()[0]
    expect(call).toMatchObject({ fen: fenAfter('e4', 'e5'), multiPv: TOP_LINES_COUNT })
    s.engine().rejectOnCancel = false // the old result still arrives later
    return { ...s, call, fen: fenAfter('e4', 'e5') }
  }

  const E5_LINES: Array<[number, string[]]> = [
    [30, ['Nf3', 'Nc6']],
    [25, ['Nc3', 'Nf6']],
    [20, ['Bc4', 'Nf6']],
  ]

  it('position no longer on the board (view changed): ignored', async () => {
    const { session, call, fen } = await manualWithLinesPending()
    session.jumpTo(0)
    answerLines(call, E5_LINES)
    await flush()
    expect(session.topLinesFor(fen)).toBeNull()
  })

  it('branch (epoch changed, even back to the same position): ignored, searched again', async () => {
    const { session, engine, call, fen } = await manualWithLinesPending()
    session.jumpTo(1)
    expect(session.userMove('e5')).not.toBeNull() // branch from 1.e4 with the same move: same FEN, new epoch
    expect(session.game.fen()).toBe(fen)
    await flush()
    answerLines(call, E5_LINES) // the old line's result
    await flush()
    expect(session.topLinesFor(fen)).toBeNull()
    // The new line asks again (after its own feedback/advance work).
    for (const c of engine().pending()) if (c.multiPv === 1) answer(c, { cp: 30 }, ['Nf3'])
    await flush()
    const again = engine().pending().filter((c) => c.multiPv === TOP_LINES_COUNT && c.fen === fen)
    expect(again).toHaveLength(1)
    answerLines(again[0], E5_LINES)
    await flush()
    expect(session.topLinesFor(fen)?.lines.map((l) => l.san)).toEqual(['Nf3', 'Nc3', 'Bc4'])
  })

  it('undo: ignored', async () => {
    const { session, call, fen } = await manualWithLinesPending()
    session.undo()
    answerLines(call, E5_LINES)
    await flush()
    expect(session.topLinesFor(fen)).toBeNull()
  })

  it('new game: ignored', async () => {
    const { session, call, fen } = await manualWithLinesPending()
    session.newGame('w')
    answerLines(call, E5_LINES)
    await flush()
    expect(session.topLinesFor(fen)).toBeNull()
  })

  it('bot toggle (same position still shown): ignored', async () => {
    const s = setup({ botReplies: false })
    s.session.start()
    await flush()
    answer(s.engine().plainCalls()[0], { cp: 30 }, ['e4'])
    await flush()
    const call = s.engine().linesCalls()[0]
    s.engine().rejectOnCancel = false
    s.session.setBotReplies(true) // White (the user) to move: the start position is still wanted
    expect(s.session.game.fen()).toBe(START_FEN)
    await flush()
    answerLines(call, START_LINES)
    await flush()
    expect(s.session.topLinesFor(START_FEN)).toBeNull()
    // The new epoch searches it again.
    const again = s.engine().pending().filter((c) => c.multiPv === TOP_LINES_COUNT)
    expect(again.map((c) => c.fen)).toEqual([START_FEN])
  })

  it('a pre-empted search\'s late result for a position shown again is accepted (same epoch, same position)', async () => {
    const { session, call, fen } = await manualWithLinesPending()
    session.jumpTo(1)
    session.jumpTo(2)
    answerLines(call, E5_LINES)
    await flush()
    expect(session.topLinesFor(fen)?.lines.map((l) => l.san)).toEqual(['Nf3', 'Nc3', 'Bc4'])
  })
})

/*
 * Review of df26acd (T-222 attempt 2): with real cancel semantics
 * (rejectOnCancel = true) an epoch change during a running top-3 search must
 * not cancel the new epoch's first request, and the new epoch's top-3 search
 * must stay pre-emptible. Each test checks that the new epoch's work
 * completes and that a later user move still stops a running top-3 search.
 */
describe('top-3 lines: epoch changes during a running search (real cancel semantics)', () => {
  const pendingPlain = (e: FakeEngine) => e.pending().filter((c) => c.kind === 'analyse' && c.multiPv === 1)
  const pendingLines = (e: FakeEngine) => e.pending().filter((c) => c.multiPv === TOP_LINES_COUNT)

  /** A user move stops the running top-3 search of the shown position and the move's work goes first. */
  async function userMoveStopsLines(session: GameSession, engine: FakeEngine, san: string): Promise<void> {
    const running = pendingLines(engine)
    expect(running).toHaveLength(1)
    expect(session.topLinesState(running[0].fen)).toBe('searching')
    expect(session.userMove(san)).not.toBeNull()
    expect(running[0].settled).toBe(true)
    await flush()
    expect(pendingLines(engine)).toHaveLength(0)
  }

  it('new game: the new advance analysis is not cancelled; its top-3 search follows and stays pre-emptible', async () => {
    const { session, engine } = await startToLines()
    expect(pendingLines(engine())).toHaveLength(1)
    session.newGame('w')
    await flush()
    const adv = pendingPlain(engine())
    expect(adv.map((c) => c.fen)).toEqual([START_FEN]) // the new epoch's advance analysis is alive
    answer(adv[0], { cp: 30 }, ['e4'])
    await flush()
    expect(session.evalFor(START_FEN)).toEqual({ cp: 30 })
    expect(pendingLines(engine()).map((c) => c.fen)).toEqual([START_FEN])
    await userMoveStopsLines(session, engine(), 'd4')
    expect(pendingPlain(engine()).map((c) => c.fen)).toEqual([fenAfter('d4')]) // the move's feedback
  })

  it('undo: the new advance analysis is not cancelled; its top-3 search follows and stays pre-emptible', async () => {
    const { session, engine } = setup({ botReplies: false })
    session.start()
    await flush()
    session.userMove('e4') // book moves: feedback without the engine
    session.userMove('e5')
    answer(pendingPlain(engine())[0], { cp: 30 }, ['e4']) // advance of the start position
    await flush()
    answer(pendingPlain(engine())[0], { cp: 30 }, ['Nf3']) // advance of 1.e4 e5
    await flush()
    expect(pendingLines(engine()).map((c) => c.fen)).toEqual([fenAfter('e4', 'e5')])
    session.undo() // to 1.e4, never analysed
    await flush()
    const adv = pendingPlain(engine())
    expect(adv.map((c) => c.fen)).toEqual([fenAfter('e4')])
    answer(adv[0], { cp: 30 }, ['e5'])
    await flush()
    expect(session.evalFor(fenAfter('e4'))).toEqual({ cp: 30 })
    expect(pendingLines(engine()).map((c) => c.fen)).toEqual([fenAfter('e4')])
    await userMoveStopsLines(session, engine(), 'c5')
    expect(pendingPlain(engine()).map((c) => c.fen)).toEqual([fenAfter('e4', 'c5')])
  })

  it('branch: the new line\'s analysis is not cancelled; its top-3 search follows and stays pre-emptible', async () => {
    const { session, engine } = setup({ botReplies: false })
    session.start()
    await flush()
    session.userMove('e4')
    session.userMove('e5')
    answer(pendingPlain(engine())[0], { cp: 30 }, ['e4'])
    await flush()
    answer(pendingPlain(engine())[0], { cp: 30 }, ['Nf3'])
    await flush()
    expect(pendingLines(engine()).map((c) => c.fen)).toEqual([fenAfter('e4', 'e5')])
    // Branch from the start with 1.d4 (out of book): its feedback needs the engine.
    session.jumpTo(0)
    expect(session.userMove('d4')).not.toBeNull()
    await flush()
    const fb = pendingPlain(engine())
    expect(fb.map((c) => c.fen)).toEqual([fenAfter('d4')])
    answer(fb[0], { cp: -25 }, ['d5'])
    await flush()
    expect(session.feedbackFor(1)).toMatchObject({ state: 'ready' })
    expect(pendingLines(engine()).map((c) => c.fen)).toEqual([fenAfter('d4')])
    await userMoveStopsLines(session, engine(), 'Nf6')
    expect(pendingPlain(engine()).map((c) => c.fen)).toEqual([fenAfter('d4', 'Nf6')])
  })

  it('branch with a book move to a position never analysed: its advance analysis is not cancelled', async () => {
    const { session, engine } = setup({ botReplies: false })
    session.start()
    await flush()
    session.userMove('e4')
    session.userMove('e5')
    answer(pendingPlain(engine())[0], { cp: 30 }, ['e4'])
    await flush()
    answer(pendingPlain(engine())[0], { cp: 30 }, ['Nf3'])
    await flush()
    expect(pendingLines(engine()).map((c) => c.fen)).toEqual([fenAfter('e4', 'e5')])
    session.jumpTo(0)
    await flush()
    expect(pendingLines(engine()).map((c) => c.fen)).toEqual([START_FEN]) // the shown position's search runs
    expect(session.userMove('e4')).not.toBeNull() // branch: truncates 1...e5; 1.e4 was never analysed
    expect(session.game.sanHistory()).toEqual(['e4'])
    await flush()
    const adv = pendingPlain(engine())
    expect(adv.map((c) => c.fen)).toEqual([fenAfter('e4')])
    answer(adv[0], { cp: 30 }, ['e5'])
    await flush()
    expect(pendingLines(engine()).map((c) => c.fen)).toEqual([fenAfter('e4')])
    await userMoveStopsLines(session, engine(), 'c5')
    expect(pendingPlain(engine()).map((c) => c.fen)).toEqual([fenAfter('e4', 'c5')])
  })

  it('branch back to the same position while it is searched: the new search stays pre-emptible', async () => {
    const { session, engine } = setup({ botReplies: false })
    session.start()
    await flush()
    session.userMove('e4')
    session.userMove('e5')
    answer(pendingPlain(engine())[0], { cp: 30 }, ['e4'])
    await flush()
    answer(pendingPlain(engine())[0], { cp: 30 }, ['Nf3'])
    await flush()
    const x = fenAfter('e4', 'e5')
    expect(pendingLines(engine()).map((c) => c.fen)).toEqual([x])
    session.jumpTo(1)
    expect(session.userMove('e5')).not.toBeNull() // same FEN, new epoch
    await flush()
    expect(pendingLines(engine()).map((c) => c.fen)).toEqual([x])
    expect(session.topLinesState(x)).toBe('searching')
    await userMoveStopsLines(session, engine(), 'd4') // 2.d4: out of book, needs feedback
    expect(pendingPlain(engine()).map((c) => c.fen)).toEqual([fenAfter('e4', 'e5', 'd4')])
  })

  it('bot toggle on the searched position: the new search stays pre-emptible', async () => {
    const { session, engine } = setup({ botReplies: false })
    session.start()
    await flush()
    answer(pendingPlain(engine())[0], { cp: 30 }, ['e4'])
    await flush()
    expect(pendingLines(engine()).map((c) => c.fen)).toEqual([START_FEN])
    session.setBotReplies(true) // White (the user) to move: the same position is still wanted
    await flush()
    expect(pendingLines(engine()).map((c) => c.fen)).toEqual([START_FEN])
    expect(session.topLinesState(START_FEN)).toBe('searching')
    await userMoveStopsLines(session, engine(), 'd4')
    expect(pendingPlain(engine()).map((c) => c.fen)).toEqual([fenAfter('d4')])
  })

  it('an incomplete result is retried after an epoch change (not marked failed for good)', async () => {
    const { session, engine } = await startToLines()
    pendingLines(engine())[0].resolve({ fen: START_FEN, score: { cp: 30 }, bestMove: { uci: 'e2e4', san: 'e4' }, pv: ['e4'], depth: 16, topLines: null })
    await flush()
    expect(pendingLines(engine())).toHaveLength(0)
    session.setBotReplies(false) // epoch change, same position
    await flush()
    expect(pendingLines(engine()).map((c) => c.fen)).toEqual([START_FEN])
    answerLines(pendingLines(engine())[0], START_LINES)
    await flush()
    expect(session.topLinesState(START_FEN)).toBe('ready')
  })

  it('with an engine that can cancel one request, pre-emption cancels only the top-3 request', async () => {
    class TargetedFake extends FakeEngine {
      targeted = 0
      cancelRequest(request: Promise<unknown>): boolean {
        this.targeted++
        const c = this.requests.get(request)
        if (!c || c.settled) return false
        c.reject(new EngineCancelledError())
        return true
      }
    }
    const engines: TargetedFake[] = []
    const session = new GameSession({
      createEngine: () => {
        const e = new TargetedFake()
        engines.push(e)
        return e
      },
      rng: () => 0,
      topLines: true,
    })
    session.start()
    await flush()
    const e = engines[0]
    answer(pendingPlain(e)[0], { cp: 30 }, ['e4'])
    await flush()
    const running = pendingLines(e)[0]
    session.userMove('d4')
    expect(running.settled).toBe(true)
    expect(e.targeted).toBe(1)
    expect(e.cancels).toBe(0) // no whole-engine cancel
    await flush()
    expect(pendingPlain(e).map((c) => c.fen)).toEqual([fenAfter('d4')])
  })

  it('bot toggle to the bot\'s turn (one lane): the bot move is not cancelled', async () => {
    const { session, engine } = setup({ botReplies: false })
    session.start()
    await flush()
    answer(pendingPlain(engine())[0], { cp: 30 }, ['e4'])
    await flush()
    await userMoveStopsLines(session, engine(), 'a3') // out of book everywhere
    answer(pendingPlain(engine())[0], { cp: -10 }, ['e5']) // feedback (= advance) of 1.a3
    await flush()
    expect(pendingLines(engine()).map((c) => c.fen)).toEqual([fenAfter('a3')])
    session.setBotReplies(true) // Black (the bot) to move at the live end
    await flush()
    const bot = engine().pending().filter((c) => c.kind === 'bot')
    expect(bot.map((c) => c.fen)).toEqual([fenAfter('a3')])
    const m = new Chess(fenAfter('a3')).move('e5')
    bot[0].resolve({ fen: fenAfter('a3'), uci: m.lan, san: m.san })
    await flush()
    expect(session.game.sanHistory()).toEqual(['a3', 'e5'])
    answer(pendingPlain(engine())[0], { cp: 10 }, ['e4']) // advance of the new position
    await flush()
    await userMoveStopsLines(session, engine(), 'e4')
  })
})

describe('Analysis switch (T-302)', () => {
  it('off from the start: no top-3 search is ever started, feedback and advance analysis still run', async () => {
    const { session, engine } = setup({ analysisOn: false })
    session.start()
    await flush()
    expect(session.analysisOn).toBe(false)
    expect(engine().plainCalls()).toHaveLength(1) // advance analysis
    answer(engine().plainCalls()[0], { cp: 30 }, ['e4'])
    await flush()
    expect(engine().linesCalls()).toHaveLength(0)
    expect(session.topLinesVisible()).toBe(false)
    session.userMove('e4')
    await flush()
    expect(engine().linesCalls()).toHaveLength(0)
  })

  it('switching off stops a running top-3 search and starts none; switching on searches again', async () => {
    const { session, engine } = await startToLines()
    const search = engine().linesCalls()[0]
    expect(search.settled).toBe(false)
    session.setAnalysisOn(false)
    await flush()
    expect(search.settled).toBe(true)
    expect(session.topLinesVisible()).toBe(false)
    expect(engine().linesCalls()).toHaveLength(1)
    session.setAnalysisOn(true)
    await flush()
    expect(engine().linesCalls()).toHaveLength(2)
    expect(engine().linesCalls()[1].fen).toBe(START_FEN)
  })

  it('the engine name comes from the engine (engineName), not a constant', async () => {
    const plain = setup()
    expect(plain.session.engineName).toBeNull()
    plain.session.start()
    await flush()
    expect(plain.session.engineName).toBeNull() // this fake reports no name
    const named = new GameSession({
      createEngine: () => {
        const f = new FakeEngine() as FakeEngine & { engineName: () => string; whenReady: () => Promise<void> }
        f.whenReady = () => Promise.resolve()
        f.engineName = () => 'Fake Engine 7'
        return f
      },
      rng: () => 0,
      topLines: true,
    })
    named.start()
    await flush()
    expect(named.engineName).toBe('Fake Engine 7')
  })
})
