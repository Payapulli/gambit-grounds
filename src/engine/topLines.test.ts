import { describe, expect, it } from 'vitest'
import { Engine, goCommand, searchWatchdogMs, topLinesFrom, type EngineWorker } from './engine'
import { parseInfo, type InfoLine } from './uci'

/*
 * Top-3 lines (T-222) at the engine layer. Fake UCI worker; scores and lines
 * are TEST DATA, not Stockfish output. Every move is legal in its position.
 */
class FakeWorker implements EngineWorker {
  sent: string[] = []
  private handler: ((line: string) => void) | null = null
  send(command: string): void {
    this.sent.push(command)
  }
  onLine(handler: (line: string) => void): void {
    this.handler = handler
  }
  terminate(): void {}
  emit(...lines: string[]): void {
    for (const l of lines) this.handler?.(l)
  }
  drain(): string[] {
    const out = this.sent
    this.sent = []
    return out
  }
}

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'

async function ready(): Promise<{ engine: Engine; w: FakeWorker }> {
  const w = new FakeWorker()
  const engine = new Engine(() => w)
  w.emit(
    'option name Hash type spin default 16 min 1 max 1024',
    'option name Clear Hash type button',
    'option name MultiPV type spin default 1 min 1 max 256',
    'uciok',
    'readyok',
  )
  await engine.whenReady()
  w.drain()
  return { engine, w }
}

const flush = () => new Promise((r) => setTimeout(r, 0))
const info = (s: string): InfoLine => parseInfo(s)!

describe('goCommand / watchdog with a node limit (T-222)', () => {
  it('depth + nodes, no time: "go depth D nodes N"; the existing budgets are unchanged', () => {
    expect(goCommand({ depth: 16, nodes: 1_500_000 })).toBe('go depth 16 nodes 1500000')
    expect(goCommand({ depth: 18, maxTimeMs: 1500 })).toBe('go depth 18 movetime 1500')
    expect(goCommand({ movetimeMs: 700 })).toBe('go movetime 700')
    expect(goCommand({ depth: 10 })).toBe('go depth 10')
  })

  it('a search without a time limit gets the uncapped-search watchdog', () => {
    expect(searchWatchdogMs({ depth: 16, nodes: 1_500_000 })).toBe(60_000)
  })
})

describe('topLinesFrom', () => {
  it('takes the deepest complete iteration, best first, with both score views and the SAN line', () => {
    const lines = [
      info('info depth 9 multipv 1 score cp 40 nodes 100 pv e2e4 e7e5'),
      info('info depth 9 multipv 2 score cp 35 nodes 100 pv d2d4 d7d5'),
      info('info depth 9 multipv 3 score cp 20 nodes 100 pv g1f3 g8f6'),
      info('info depth 10 multipv 1 score cp 30 nodes 200 pv e2e4 e7e5 g1f3 b8c6 f1b5'),
      info('info depth 10 multipv 2 score cp 25 nodes 200 pv d2d4 d7d5 c2c4'),
      info('info depth 10 multipv 3 score mate 7 nodes 200 pv g1f3 g8f6'),
    ]
    const t = topLinesFrom(lines, START, 3)
    expect(t?.depth).toBe(10)
    expect(t?.lines.map((l) => l.move)).toEqual([
      { uci: 'e2e4', san: 'e4' },
      { uci: 'd2d4', san: 'd4' },
      { uci: 'g1f3', san: 'Nf3' },
    ])
    expect(t?.lines[0].pv).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'])
    expect(t?.lines[2].scoreStm).toEqual({ mate: 7 })
    expect(t?.lines[2].score).toEqual({ mate: 7 })
  })

  it('Black to move: scoreStm as sent, score from White\'s view', () => {
    const lines = [
      info('info depth 8 multipv 1 score cp 20 pv e7e5'),
      info('info depth 8 multipv 2 score cp -15 pv c7c5'),
      info('info depth 8 multipv 3 score mate -4 pv g7g5'),
    ]
    const t = topLinesFrom(lines, AFTER_E4, 3)!
    expect(t.lines.map((l) => [l.move.san, l.scoreStm, l.score])).toEqual([
      ['e5', { cp: 20 }, { cp: -20 }],
      ['c5', { cp: -15 }, { cp: 15 }],
      ['g5', { mate: -4 }, { mate: 4 }],
    ])
  })

  it('an incomplete deepest iteration falls back to the last complete one', () => {
    const lines = [
      info('info depth 9 multipv 1 score cp 40 pv e2e4'),
      info('info depth 9 multipv 2 score cp 35 pv d2d4'),
      info('info depth 9 multipv 3 score cp 20 pv g1f3'),
      info('info depth 10 multipv 1 score cp 30 pv d2d4'),
      info('info depth 10 multipv 2 score cp 28 pv e2e4'),
    ]
    expect(topLinesFrom(lines, START, 3)?.lines.map((l) => l.move.san)).toEqual(['e4', 'd4', 'Nf3'])
  })

  it('late reports of an earlier depth (a stopped search\'s final block) never overwrite that iteration', () => {
    const lines = [
      info('info depth 9 multipv 1 score cp 40 pv e2e4'),
      info('info depth 9 multipv 2 score cp 35 pv d2d4'),
      info('info depth 9 multipv 3 score cp 20 pv g1f3'),
      // stopped in depth 10 after line 1: line 1 updated, lines 2-3 re-sent at depth 9 in a new order
      info('info depth 10 multipv 1 score cp 30 pv d2d4'),
      info('info depth 9 multipv 2 score cp 40 pv e2e4'),
      info('info depth 9 multipv 3 score cp 20 pv g1f3'),
    ]
    const t = topLinesFrom(lines, START, 3, true)!
    expect(t.depth).toBe(9)
    expect(t.lines.map((l) => [l.move.san, l.scoreStm])).toEqual([
      ['e4', { cp: 40 }],
      ['d4', { cp: 35 }],
      ['Nf3', { cp: 20 }],
    ])
  })

  it('interrupted: the deepest iteration is dropped even when every line was reported at it', () => {
    const lines = [
      info('info depth 9 multipv 1 score cp 40 pv e2e4'),
      info('info depth 9 multipv 2 score cp 35 pv d2d4'),
      info('info depth 9 multipv 3 score cp 20 pv g1f3'),
      info('info depth 10 multipv 1 score cp 30 pv d2d4'),
      info('info depth 10 multipv 2 score cp 28 pv e2e4'),
      info('info depth 10 multipv 3 score cp 10 pv c2c4'),
    ]
    expect(topLinesFrom(lines, START, 3, false)?.depth).toBe(10)
    expect(topLinesFrom(lines, START, 3, true)?.depth).toBe(9)
  })

  it('bound (non-exact) reports are not used; repeated first moves make an iteration unusable', () => {
    const bound = [
      info('info depth 9 multipv 1 score cp 40 lowerbound pv e2e4'),
      info('info depth 9 multipv 2 score cp 35 pv d2d4'),
      info('info depth 9 multipv 3 score cp 20 pv g1f3'),
    ]
    expect(topLinesFrom(bound, START, 3)).toBeNull()
    const dup = [
      info('info depth 9 multipv 1 score cp 40 pv e2e4'),
      info('info depth 9 multipv 2 score cp 35 pv e2e4'),
      info('info depth 9 multipv 3 score cp 20 pv g1f3'),
    ]
    expect(topLinesFrom(dup, START, 3)).toBeNull()
  })

  it('an illegal first move makes the iteration unusable; an illegal later move only shortens the line', () => {
    const bad = [
      info('info depth 9 multipv 1 score cp 40 pv e2e5'),
      info('info depth 9 multipv 2 score cp 35 pv d2d4'),
      info('info depth 9 multipv 3 score cp 20 pv g1f3'),
    ]
    expect(topLinesFrom(bad, START, 3)).toBeNull()
    const shortened = [
      info('info depth 9 multipv 1 score cp 40 pv e2e4 e7e5 a1a8 b8c6'),
      info('info depth 9 multipv 2 score cp 35 pv d2d4'),
      info('info depth 9 multipv 3 score cp 20 pv g1f3'),
    ]
    expect(topLinesFrom(shortened, START, 3)?.lines[0].pv).toEqual(['e4', 'e5'])
  })

  it('fewer legal moves than asked: all of them; none: null', () => {
    // White: Ka1, Ph3; Black: Kh8, Rc2. Exactly two legal moves: Kb1 and h4.
    const fen = '7k/8/8/8/8/7P/2r5/K7 w - - 0 1'
    const t = topLinesFrom([info('info depth 8 multipv 1 score cp -900 pv h3h4'), info('info depth 8 multipv 2 score cp -950 pv a1b1')], fen, 3)
    expect(t?.lines.map((l) => l.move.san)).toEqual(['h4', 'Kb1'])
    // Fool's mate: White is checkmated, no legal moves.
    const mated = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3'
    expect(topLinesFrom([], mated, 3)).toBeNull()
  })
})

describe('Engine.analyse for top lines (T-222)', () => {
  it('Clear Hash, MultiPV 3 and the node-limited go; MultiPV goes back to 1 for the next (feedback) analysis', async () => {
    const { engine, w } = await ready()
    const p = engine.analyse(START, { depth: 10, nodes: 5000 }, { multiPv: 3 })
    await flush()
    expect(w.drain()).toEqual([
      'setoption name Clear Hash',
      'setoption name MultiPV value 3',
      `position fen ${START}`,
      'go depth 10 nodes 5000',
    ])
    w.emit(
      'info depth 10 multipv 1 score cp 30 nodes 4000 pv e2e4 e7e5',
      'info depth 10 multipv 2 score cp 25 nodes 4000 pv d2d4 d7d5',
      'info depth 10 multipv 3 score cp 20 nodes 4000 pv g1f3 g8f6',
      'bestmove e2e4',
    )
    const a = await p
    expect(a.topLines?.depth).toBe(10)
    expect(a.topLines?.lines.map((l) => l.move.san)).toEqual(['e4', 'd4', 'Nf3'])

    // The classification analysis afterwards: exactly the commands it sends without top lines, plus MultiPV 1.
    const q = engine.analyse(START, { depth: 18, maxTimeMs: 1500 })
    await flush()
    expect(w.drain()).toEqual([
      'setoption name Clear Hash',
      'setoption name MultiPV value 1',
      `position fen ${START}`,
      'go depth 18 movetime 1500',
    ])
    w.emit('info depth 18 score cp 30 pv e2e4', 'bestmove e2e4')
    const b = await q
    expect(b.topLines).toBeUndefined()
    expect(b.topMoves).toBeUndefined()
  })

  it('cancelRequest stops only that request: a queued other request is untouched', async () => {
    const { engine, w } = await ready()
    const lines = engine.analyse(START, { depth: 16, nodes: 5000 }, { multiPv: 3 })
    const linesErr = lines.catch((e: Error) => e.name)
    await flush()
    w.drain()
    expect(engine.cancelRequest(lines)).toBe(true)
    expect(w.drain()).toEqual(['stop'])
    expect(await linesErr).toBe('EngineCancelledError')
    // A later request queued behind the stopped search is not hit by cancelling the finished one.
    const fb = engine.analyse(AFTER_E4, { depth: 18, maxTimeMs: 1500 })
    expect(engine.cancelRequest(lines)).toBe(false)
    w.emit('bestmove e2e4') // the stopped search's bestmove: ignored
    await flush()
    expect(w.drain()).toEqual(['setoption name Clear Hash', 'setoption name MultiPV value 1', `position fen ${AFTER_E4}`, 'go depth 18 movetime 1500'])
    w.emit('info depth 18 score cp -30 pv e7e5', 'bestmove e7e5')
    expect((await fb).bestMove?.san).toBe('e5')
    // An unknown request: false, and the running search is left alone.
    const run = engine.analyse(START, { depth: 18 })
    await flush()
    w.drain()
    expect(engine.cancelRequest(Promise.resolve())).toBe(false)
    w.emit('info depth 18 score cp 30 pv e2e4', 'bestmove e2e4')
    expect((await run).bestMove?.san).toBe('e4')
  })

  it('a search stopped by the node limit drops its unfinished deepest iteration', async () => {
    const { engine, w } = await ready()
    const p = engine.analyse(START, { depth: 12, nodes: 5000 }, { multiPv: 3 })
    await flush()
    w.drain()
    w.emit(
      'info depth 9 multipv 1 score cp 40 nodes 3000 pv e2e4',
      'info depth 9 multipv 2 score cp 35 nodes 3000 pv d2d4',
      'info depth 9 multipv 3 score cp 20 nodes 3000 pv g1f3',
      'info depth 10 multipv 1 score cp 30 nodes 5001 pv d2d4',
      'info depth 10 multipv 2 score cp 12 nodes 5001 pv e2e4',
      'info depth 10 multipv 3 score cp 11 nodes 5001 pv c2c4',
      'bestmove d2d4',
    )
    const a = await p
    expect(a.topLines?.depth).toBe(9)
    expect(a.topLines?.lines.map((l) => l.move.san)).toEqual(['e4', 'd4', 'Nf3'])
  })
})
