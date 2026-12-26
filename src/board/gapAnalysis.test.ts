import { describe, expect, it, vi } from 'vitest'
import { Chess } from 'chess.js'
import { GapAnalysis, recordText, type GapAnalysisState, type GapEngine } from './gapAnalysis'
import { TOP_LINES_BUDGET } from '../coach/session'
import { EngineCancelledError, type Analysis } from '../engine/engine'

const FEN = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2'

function fakeAnalysis(fen: string): Analysis {
  const moves = new Chess(fen).moves({ verbose: true }).slice(0, 3)
  return {
    fen,
    score: { cp: 20 },
    bestMove: { uci: moves[0].lan, san: moves[0].san },
    pv: [moves[0].san],
    depth: 16,
    topLines: {
      depth: 16,
      lines: moves.map((m, i) => ({ move: { uci: m.lan, san: m.san }, scoreStm: { cp: 20 - i }, score: { cp: 20 - i }, pv: [m.san] })),
    },
  }
}

describe('GapAnalysis (T-508)', () => {
  it('searches once at the fixed top-3 budget and reports 3 rows', async () => {
    const analyse = vi.fn(async (fen: string) => fakeAnalysis(fen))
    const engine: GapEngine = { analyse, dispose: vi.fn() }
    const states: GapAnalysisState[] = []
    const a = new GapAnalysis(() => engine, FEN, (s) => states.push(s))
    a.start()
    await vi.waitFor(() => expect(states.at(-1)?.kind).toBe('ready'))
    expect(analyse).toHaveBeenCalledTimes(1)
    expect(analyse).toHaveBeenCalledWith(FEN, TOP_LINES_BUDGET, { multiPv: 3 })
    const last = states.at(-1)
    expect(last?.kind === 'ready' && last.rows.length).toBe(3)
    a.dispose()
  })

  it('dispose releases the engine once and drops a late result', async () => {
    let resolve!: (a: Analysis) => void
    const dispose = vi.fn()
    const engine: GapEngine = { analyse: () => new Promise((r) => (resolve = r)), dispose }
    const states: GapAnalysisState[] = []
    const a = new GapAnalysis(() => engine, FEN, (s) => states.push(s))
    a.start()
    a.dispose()
    a.dispose()
    expect(dispose).toHaveBeenCalledTimes(1)
    resolve(fakeAnalysis(FEN))
    await Promise.resolve()
    await Promise.resolve()
    expect(states.map((s) => s.kind)).toEqual(['loading'])
  })

  it('a cancelled search is silent; an engine failure reports failed', async () => {
    const states: GapAnalysisState[] = []
    const cancelled = new GapAnalysis(
      () => ({ analyse: () => Promise.reject(new EngineCancelledError()), dispose: vi.fn() }),
      FEN,
      (s) => states.push(s),
    )
    cancelled.start()
    await new Promise((r) => setTimeout(r, 0))
    expect(states.map((s) => s.kind)).toEqual(['loading'])
    const failing = new GapAnalysis(() => ({ analyse: () => Promise.reject(new Error('boom')), dispose: vi.fn() }), FEN, (s) => states.push(s))
    failing.start()
    await vi.waitFor(() => expect(states.at(-1)?.kind).toBe('failed'))
  })
})

describe('recordText', () => {
  it('shows the record or the not-yet-seen text', () => {
    expect(recordText({ games: 0, wins: 0, draws: 0, losses: 0, scoreRate: null })).toBe('Not yet seen in your games')
    expect(recordText({ games: 3, wins: 2, draws: 0, losses: 1, scoreRate: 2 / 3 })).toBe('3 games: 2 won, 0 drawn, 1 lost (score 67%)')
  })
})
