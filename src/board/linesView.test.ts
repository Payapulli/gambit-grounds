import { describe, expect, it } from 'vitest'
import { arrowSpecs, lineRows, squareCentre } from './linesView'
import type { TopLinesResult } from '../coach/topLines'

const FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const result: TopLinesResult = {
  fen: FEN,
  depth: 16,
  lines: [
    { uci: 'e2e4', san: 'e4', scoreStm: { cp: 40 }, score: { cp: 40 }, pv: ['e4', 'e5', 'Nf3'] },
    { uci: 'd2d4', san: 'd4', scoreStm: { cp: 20 }, score: { cp: 20 }, pv: ['d4', 'd5'] },
    { uci: 'a2a3', san: 'a3', scoreStm: { cp: -30 }, score: { cp: -30 }, pv: ['a3'] },
  ],
}

describe('lineRows', () => {
  it('maps evals, move text and dimming (more than 50 cp worse than the best)', () => {
    const rows = lineRows(result)
    expect(rows.map((r) => r.eval)).toEqual(['+0.4', '+0.2', '-0.3'])
    expect(rows.map((r) => r.dimmed)).toEqual([false, false, true])
    expect(rows[0].text).toBe('1. e4 e5 2. Nf3')
    expect(rows[0].collapsed).toBe('1. e4 e5 2. Nf3')
    expect(rows[1].collapsed).toBe('1. d4 d5')
    expect(rows[0].from).toBe('e2')
    expect(rows[0].to).toBe('e4')
  })
  it("shows eval from White's view while dimming from the side to move", () => {
    const black = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
    const rows = lineRows({
      fen: black,
      depth: 16,
      lines: [
        { uci: 'e7e5', san: 'e5', scoreStm: { cp: 30 }, score: { cp: -30 }, pv: ['e5'] },
        { uci: 'a7a6', san: 'a6', scoreStm: { cp: -40 }, score: { cp: 40 }, pv: ['a6'] },
      ],
    })
    expect(rows.map((r) => r.eval)).toEqual(['-0.3', '+0.4'])
    expect(rows.map((r) => r.dimmed)).toEqual([false, true])
    expect(rows[0].text).toBe('1... e5')
  })
  it('keeps the promotion piece', () => {
    const rows = lineRows({
      fen: FEN,
      depth: 1,
      lines: [{ uci: 'a7a8q', san: 'a8=Q', scoreStm: { mate: 2 }, score: { mate: 2 }, pv: ['a8=Q'] }],
    })
    expect(rows[0].promotion).toBe('q')
    expect(rows[0].eval).toBe('M2')
  })
  it('empty result gives no rows', () => {
    expect(lineRows({ fen: FEN, depth: 1, lines: [] })).toEqual([])
  })
})

describe('arrows', () => {
  it('squareCentre follows the orientation', () => {
    expect(squareCentre('a1', 'w')).toEqual({ x: 0.5, y: 7.5 })
    expect(squareCentre('a1', 'b')).toEqual({ x: 7.5, y: 0.5 })
  })
  it('first row is the prominent arrow', () => {
    const a = arrowSpecs(lineRows(result), 'w')
    expect(a.map((x) => x.best)).toEqual([true, false, false])
    expect(a[0]).toMatchObject({ x1: 4.5, y1: 6.5, x2: 4.5, y2: 4.5 })
  })
})
