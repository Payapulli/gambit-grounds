import { describe, expect, it } from 'vitest'
import type { Analysis, EngineLine } from '../engine/engine'
import { uciLineToSan } from '../engine/engine'
import { DIM_CP, formatLine, isDimmed, lineEvalLabel, pvPreview, stmValue, topLinesResult, TOP_LINE_PV_PLIES } from './topLines'

/* Pure top-3 helpers (T-222). Scores are TEST DATA, not engine output. */

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'

describe('lineEvalLabel (White\'s view)', () => {
  it('formats cp as pawns with a sign and one decimal', () => {
    expect(lineEvalLabel({ cp: 40 })).toBe('+0.4')
    expect(lineEvalLabel({ cp: -120 })).toBe('-1.2')
    expect(lineEvalLabel({ cp: 4 })).toBe('0.0')
    expect(lineEvalLabel({ cp: -4 })).toBe('0.0')
    expect(lineEvalLabel({ cp: 255 })).toBe('+2.6')
  })
  it('formats mates: M5 for White, -M3 for Black', () => {
    expect(lineEvalLabel({ mate: 5 })).toBe('M5')
    expect(lineEvalLabel({ mate: -3 })).toBe('-M3')
  })
})

describe('stmValue / isDimmed (side to move\'s view)', () => {
  it(`dimmed only when more than ${DIM_CP} cp worse than the best`, () => {
    expect(isDimmed({ cp: 30 }, { cp: 30 })).toBe(false)
    expect(isDimmed({ cp: 30 }, { cp: -20 })).toBe(false) // exactly 50 worse
    expect(isDimmed({ cp: 30 }, { cp: -21 })).toBe(true) // 51 worse
    expect(isDimmed({ cp: -100 }, { cp: -160 })).toBe(true)
  })

  it('mates rank beyond any cp score; faster own mate higher, faster mate against lower', () => {
    expect(stmValue({ mate: 2 })).toBeGreaterThan(stmValue({ mate: 5 }))
    expect(stmValue({ mate: 5 })).toBeGreaterThan(stmValue({ cp: 5000 }))
    expect(stmValue({ mate: -5 })).toBeGreaterThan(stmValue({ mate: -2 }))
    expect(stmValue({ cp: -5000 })).toBeGreaterThan(stmValue({ mate: -5 }))
  })

  it('mate handling in the dim rule', () => {
    expect(isDimmed({ mate: 3 }, { mate: 7 })).toBe(false) // both forced wins
    expect(isDimmed({ mate: -7 }, { mate: -3 })).toBe(false) // both forced losses
    expect(isDimmed({ mate: 3 }, { cp: 900 })).toBe(true) // the win is gone
    expect(isDimmed({ cp: -900 }, { mate: -6 })).toBe(true) // allows mate
    expect(isDimmed({ cp: 20 }, { cp: 20 })).toBe(false)
  })
})

describe('line SAN conversion and preview', () => {
  it('UCI to SAN from the position (castling, promotion), stopping at an illegal move', () => {
    const fen = 'r3k2r/8/8/8/8/8/1p6/R3K2R b KQkq - 0 1'
    expect(uciLineToSan(fen, ['e8c8', 'e1g1', 'b2a1q'])).toEqual(['O-O-O', 'O-O', 'bxa1=Q'])
    expect(uciLineToSan(START, ['e2e4', 'e7e5', 'e4e5', 'g1f3'])).toEqual(['e4', 'e5'])
  })

  it(`keeps the first ${TOP_LINE_PV_PLIES} plies (at least 4)`, () => {
    expect(TOP_LINE_PV_PLIES).toBeGreaterThanOrEqual(4)
    const pv = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6']
    expect(pvPreview(pv)).toEqual(pv.slice(0, TOP_LINE_PV_PLIES))
    expect(pvPreview(['e4', 'e5'])).toEqual(['e4', 'e5'])
  })

  it('numbers moves from the FEN, White or Black to move', () => {
    expect(formatLine(START, ['e4', 'e5', 'Nf3'])).toBe('1. e4 e5 2. Nf3')
    expect(formatLine(AFTER_E4, ['e5', 'Nf3', 'Nc6'])).toBe('1... e5 2. Nf3 Nc6')
    expect(formatLine('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3', ['Bb5'])).toBe('3. Bb5')
    expect(formatLine(START, [])).toBe('')
  })
})

describe('topLinesResult', () => {
  const line = (uci: string, san: string, cp: number, pv: string[]): EngineLine => ({
    move: { uci, san },
    scoreStm: { cp },
    score: { cp },
    pv,
  })
  const analysis = (lines: EngineLine[] | null): Analysis => ({
    fen: START,
    score: { cp: 30 },
    bestMove: { uci: 'e2e4', san: 'e4' },
    pv: ['e4'],
    depth: 16,
    topLines: lines ? { depth: 16, lines } : null,
  })

  it('keeps three lines best first with uci, san, both scores and a pv of up to TOP_LINE_PV_PLIES plies', () => {
    const r = topLinesResult(
      START,
      analysis([
        line('e2e4', 'e4', 30, ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4']),
        line('d2d4', 'd4', 25, ['d4', 'd5']),
        line('g1f3', 'Nf3', 20, ['Nf3']),
      ]),
    )
    expect(r?.depth).toBe(16)
    expect(r?.lines[0]).toEqual({
      uci: 'e2e4',
      san: 'e4',
      scoreStm: { cp: 30 },
      score: { cp: 30 },
      pv: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'],
    })
    expect(r?.lines.map((l) => l.san)).toEqual(['e4', 'd4', 'Nf3'])
  })

  it('null without a complete set of lines', () => {
    expect(topLinesResult(START, analysis(null))).toBeNull()
    expect(topLinesResult(START, analysis([line('e2e4', 'e4', 30, ['e4'])]))).toBeNull()
    expect(topLinesResult(START, { ...analysis(null), topLines: undefined })).toBeNull()
  })
})
