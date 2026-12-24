import { describe, expect, it } from 'vitest'
import { Engine, topMovesFrom, type EngineWorker } from './engine'
import { parseInfo, type InfoLine } from './uci'

/*
 * MultiPV analysis for the plan tag's top-3 check (T-212). Fake UCI worker;
 * scores and lines are TEST DATA, not Stockfish output.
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

async function ready(withMultiPv = true): Promise<{ engine: Engine; w: FakeWorker }> {
  const w = new FakeWorker()
  const engine = new Engine(() => w)
  w.emit('option name Hash type spin default 16 min 1 max 1024')
  if (withMultiPv) w.emit('option name MultiPV type spin default 1 min 1 max 256')
  w.emit('uciok')
  w.emit('readyok')
  await engine.whenReady()
  w.drain()
  return { engine, w }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

const info = (s: string): InfoLine => parseInfo(s)!

describe('topMovesFrom', () => {
  it('takes the deepest depth where every line was reported, best first', () => {
    const lines = [
      info('info depth 10 multipv 1 score cp 30 pv e2e4'),
      info('info depth 10 multipv 2 score cp 25 pv d2d4'),
      info('info depth 10 multipv 3 score cp 20 pv g1f3'),
      info('info depth 11 multipv 1 score cp 28 pv d2d4'),
      info('info depth 11 multipv 2 score cp 27 pv e2e4'), // depth 11 incomplete (no line 3)
    ]
    expect(topMovesFrom(lines, START, 3)).toEqual(['e4', 'd4', 'Nf3'])
  })

  it('null when no depth is complete', () => {
    expect(topMovesFrom([info('info depth 5 multipv 1 score cp 1 pv e2e4')], START, 3)).toBeNull()
    expect(topMovesFrom([], START, 3)).toBeNull()
  })

  it('a position with fewer legal moves than asked: all of them', () => {
    // White: Ka1, Ph3; Black: Kh8, Rc2. Exactly two legal moves: Kb1 and h4.
    const fen = '7k/8/8/8/8/7P/2r5/K7 w - - 0 1'
    const lines = [info('info depth 8 multipv 1 score cp -900 pv h3h4'), info('info depth 8 multipv 2 score cp -950 pv a1b1')]
    expect(topMovesFrom(lines, fen, 3)).toEqual(['h4', 'Kb1'])
  })
})

describe('Engine.analyse with multiPv', () => {
  it('sets MultiPV for the search, reports top moves, and sets it back to 1 for the next search', async () => {
    const { engine, w } = await ready()
    const p = engine.analyse(START, { depth: 10 }, { multiPv: 3 })
    await flush()
    expect(w.drain()).toEqual(['setoption name MultiPV value 3', `position fen ${START}`, 'go depth 10'])
    w.emit(
      'info depth 10 multipv 1 score cp 30 pv e2e4 e7e5',
      'info depth 10 multipv 2 score cp 25 pv d2d4 d7d5',
      'info depth 10 multipv 3 score cp 20 pv g1f3 g8f6',
      'bestmove e2e4',
    )
    const a = await p
    expect(a.topMoves).toEqual(['e4', 'd4', 'Nf3'])
    expect(a.bestMove?.san).toBe('e4')
    expect(a.score).toEqual({ cp: 30 })
    expect(a.pv).toEqual(['e4', 'e5'])

    const q = engine.analyse(START, { depth: 10 })
    await flush()
    expect(w.drain()).toEqual(['setoption name MultiPV value 1', `position fen ${START}`, 'go depth 10'])
    w.emit('info depth 10 multipv 1 score cp 30 pv e2e4', 'bestmove e2e4')
    expect((await q).topMoves).toBeUndefined()
  })

  it('an ordinary analysis sends no MultiPV command', async () => {
    const { engine, w } = await ready()
    const p = engine.analyse(START, { depth: 10 })
    await flush()
    expect(w.drain()).toEqual([`position fen ${START}`, 'go depth 10'])
    w.emit('info depth 10 score cp 30 pv e2e4', 'bestmove e2e4')
    await p
  })

  it('an engine without a MultiPV option: topMoves is null (unknown)', async () => {
    const { engine, w } = await ready(false)
    const p = engine.analyse(START, { depth: 10 }, { multiPv: 3 })
    await flush()
    expect(w.drain()).toEqual([`position fen ${START}`, 'go depth 10'])
    w.emit('info depth 10 score cp 30 pv e2e4', 'bestmove e2e4')
    expect((await p).topMoves).toBeNull()
  })
})
