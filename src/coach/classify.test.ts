import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import type { Analysis } from '../engine/engine'
import { reportMove } from '../openings/book'
import {
  MATE_CP,
  WIN_CHANCE_DROP,
  WIN_CHANCES_MULTIPLIER,
  bookInfoFromReport,
  classify,
  engineJudgement,
  engineView,
  judgeWinChanceDrop,
  mateSequence,
  resolveScore,
  toPov,
  winningChances,
  type BookInfo,
  type Eval,
} from './classify'

/*
 * Engine evaluations below are TEST DATA chosen to sit at or around each
 * threshold; they are not claims about the positions' real evaluations.
 */
const OFF: BookInfo = { status: 'no-book-data', name: null, bookMoves: [] }
const LEFT: BookInfo = { status: 'left-book', name: null, bookMoves: ['Bc4'] }
const IN: BookInfo = { status: 'in-book', name: 'Vienna Game', bookMoves: ['Nc3'] }

function fenAfter(...sans: string[]): string {
  const c = new Chess()
  for (const s of sans) c.move(s)
  return c.fen()
}

describe('constants (copied from the Lichess sources cited in docs/ARCHITECTURE.md)', () => {
  it('match lila / scalachess exactly', () => {
    expect(WIN_CHANCES_MULTIPLIER).toBe(-0.00368208)
    expect(WIN_CHANCE_DROP).toEqual({ blunder: 0.3, mistake: 0.2, inaccuracy: 0.1 })
    expect(MATE_CP).toEqual({ inaccuracy: 999, mistake: 700 })
  })
})

describe('winningChances', () => {
  it('is 0 at equality, odd-symmetric, increasing and within [-1, 1]', () => {
    expect(winningChances(0)).toBe(0)
    for (const cp of [1, 50, 100, 300, 1000, 5000]) {
      expect(winningChances(-cp)).toBeCloseTo(-winningChances(cp), 12)
      expect(winningChances(cp)).toBeGreaterThan(winningChances(cp - 1))
    }
    expect(winningChances(1e6)).toBeLessThanOrEqual(1)
    expect(winningChances(-1e6)).toBeGreaterThanOrEqual(-1)
  })
})

describe('judgeWinChanceDrop: at and around each boundary (inclusive, d <= delta)', () => {
  const eps = 1e-9
  it.each([
    [0, null],
    [WIN_CHANCE_DROP.inaccuracy - eps, null],
    [WIN_CHANCE_DROP.inaccuracy, 'inaccuracy'],
    [WIN_CHANCE_DROP.mistake - eps, 'inaccuracy'],
    [WIN_CHANCE_DROP.mistake, 'mistake'],
    [WIN_CHANCE_DROP.blunder - eps, 'mistake'],
    [WIN_CHANCE_DROP.blunder, 'blunder'],
    [2, 'blunder'],
    [-0.5, null],
  ])('drop %f => %s', (delta, expected) => {
    expect(judgeWinChanceDrop(delta)).toBe(expected)
  })
})

describe('engineJudgement: centipawn boundaries (integer cp either side of each threshold)', () => {
  // From cp 0, the drop is winningChances(x); the thresholds 0.1/0.2/0.3 are
  // crossed between these integer pairs.
  it.each([
    [-54, 'good'],
    [-55, 'inaccuracy'],
    [-110, 'inaccuracy'],
    [-111, 'mistake'],
    [-168, 'mistake'],
    [-169, 'blunder'],
  ])('White moves, 0 -> %i cp => %s', (after, expected) => {
    expect(engineJudgement({ cp: 0 }, { cp: after }, 'w')).toBe(expected)
  })
  it('the integer pairs really straddle the thresholds', () => {
    expect(winningChances(54)).toBeLessThan(0.1)
    expect(winningChances(55)).toBeGreaterThanOrEqual(0.1)
    expect(winningChances(110)).toBeLessThan(0.2)
    expect(winningChances(111)).toBeGreaterThanOrEqual(0.2)
    expect(winningChances(168)).toBeLessThan(0.3)
    expect(winningChances(169)).toBeGreaterThanOrEqual(0.3)
  })
  it('is symmetric for Black (White-view scores flip)', () => {
    expect(engineJudgement({ cp: 0 }, { cp: 54 }, 'b')).toBe('good')
    expect(engineJudgement({ cp: 0 }, { cp: 55 }, 'b')).toBe('inaccuracy')
    expect(engineJudgement({ cp: 0 }, { cp: 169 }, 'b')).toBe('blunder')
  })
  it.each([
    [54, 'good'],
    [55, 'inaccuracy'],
    [110, 'inaccuracy'],
    [111, 'mistake'],
    [168, 'mistake'],
    [169, 'blunder'],
  ])('Black moves, 0 -> +%i cp (White view) => %s', (after, expected) => {
    expect(engineJudgement({ cp: 0 }, { cp: after }, 'b')).toBe(expected)
  })
  it('an improvement is never penalised', () => {
    expect(engineJudgement({ cp: 0 }, { cp: 300 }, 'w')).toBe('good')
    expect(engineJudgement({ cp: 0 }, { cp: -300 }, 'b')).toBe('good')
  })
  it('large equal-sized cp losses matter less when already winning (win-chance scale)', () => {
    expect(engineJudgement({ cp: 900 }, { cp: 700 }, 'w')).toBe('good')
    expect(engineJudgement({ cp: 100 }, { cp: -100 }, 'w')).toBe('blunder')
  })
})

describe('engineJudgement: mate rules (lila MateAdvice)', () => {
  it('allowed forced mate (MateCreated): boundaries on the previous mover-view cp', () => {
    expect(engineJudgement({ cp: -1000 }, { mate: -3 }, 'w')).toBe('inaccuracy')
    expect(engineJudgement({ cp: -999 }, { mate: -3 }, 'w')).toBe('mistake')
    expect(engineJudgement({ cp: -701 }, { mate: -3 }, 'w')).toBe('mistake')
    expect(engineJudgement({ cp: -700 }, { mate: -3 }, 'w')).toBe('blunder')
    expect(engineJudgement({ cp: 0 }, { mate: -1 }, 'w')).toBe('blunder')
    // Black mover: White-view +cp is bad for Black, +mate means White mates.
    expect(engineJudgement({ cp: 1000 }, { mate: 2 }, 'b')).toBe('inaccuracy')
    expect(engineJudgement({ cp: 700 }, { mate: 2 }, 'b')).toBe('blunder')
  })
  it('missed forced mate (MateLost): boundaries on the current mover-view cp', () => {
    expect(engineJudgement({ mate: 2 }, { cp: 1000 }, 'w')).toBe('inaccuracy')
    expect(engineJudgement({ mate: 2 }, { cp: 999 }, 'w')).toBe('mistake')
    expect(engineJudgement({ mate: 2 }, { cp: 701 }, 'w')).toBe('mistake')
    expect(engineJudgement({ mate: 2 }, { cp: 700 }, 'w')).toBe('blunder')
    expect(engineJudgement({ mate: 2 }, { mate: -4 }, 'w')).toBe('blunder')
    expect(engineJudgement({ mate: -2 }, { cp: -1000 }, 'b')).toBe('inaccuracy')
    expect(engineJudgement({ mate: -2 }, { cp: -700 }, 'b')).toBe('blunder')
  })
  it('Black mover, allowed forced mate: inner boundaries mirrored (White-view +cp before, White mates after)', () => {
    expect(engineJudgement({ cp: 1000 }, { mate: 2 }, 'b')).toBe('inaccuracy') // Black view -1000 < -999
    expect(engineJudgement({ cp: 999 }, { mate: 2 }, 'b')).toBe('mistake') // -999: not < -999, < -700
    expect(engineJudgement({ cp: 701 }, { mate: 2 }, 'b')).toBe('mistake')
    expect(engineJudgement({ cp: 700 }, { mate: 2 }, 'b')).toBe('blunder') // -700: not < -700
  })
  it('Black mover, missed forced mate: inner boundaries mirrored (Black mated before, White-view -cp after)', () => {
    expect(engineJudgement({ mate: -2 }, { cp: -1000 }, 'b')).toBe('inaccuracy') // Black view 1000 > 999
    expect(engineJudgement({ mate: -2 }, { cp: -999 }, 'b')).toBe('mistake') // 999: not > 999, > 700
    expect(engineJudgement({ mate: -2 }, { cp: -701 }, 'b')).toBe('mistake')
    expect(engineJudgement({ mate: -2 }, { cp: -700 }, 'b')).toBe('blunder') // 700: not > 700
    expect(engineJudgement({ mate: -2 }, { mate: 3 }, 'b')).toBe('blunder')
  })
  it('no advice for mate kept, slower mate, delivered mate, already-lost or found mate', () => {
    expect(engineJudgement({ mate: 3 }, { mate: 5 }, 'w')).toBe('good')
    expect(engineJudgement({ mate: 1 }, { mated: 'b' }, 'w')).toBe('good')
    expect(engineJudgement({ cp: 50 }, { mated: 'b' }, 'w')).toBe('good')
    expect(engineJudgement({ mate: -3 }, { mate: -1 }, 'w')).toBe('good')
    expect(engineJudgement({ cp: 0 }, { mate: 4 }, 'w')).toBe('good')
    expect(engineJudgement({ mate: -2 }, { cp: 0 }, 'w')).toBe('good')
  })
  it('mateSequence on mover-view scores', () => {
    expect(mateSequence({ cp: 0 }, { mate: -1 })).toBe('created')
    expect(mateSequence({ cp: 0 }, { mated: true })).toBe('created')
    expect(mateSequence({ mate: 1 }, { cp: 0 })).toBe('lost')
    expect(mateSequence({ mate: 1 }, { mate: -1 })).toBe('lost')
    expect(mateSequence({ mate: 1 }, { mated: true })).toBe('lost')
    expect(mateSequence({ mate: 1 }, { mateGiven: true })).toBeNull()
    expect(mateSequence({ mate: 1 }, { mate: 2 })).toBeNull()
  })
  it('toPov flips signs and resolves mated', () => {
    expect(toPov({ cp: 30 }, 'b')).toEqual({ cp: -30 })
    expect(toPov({ cp: 0 }, 'b')).toEqual({ cp: 0 })
    expect(Object.is((toPov({ cp: 0 }, 'b') as { cp: number }).cp, -0)).toBe(false)
    expect(toPov({ mate: 2 }, 'b')).toEqual({ mate: -2 })
    expect(toPov({ mated: 'w' }, 'w')).toEqual({ mated: true })
    expect(toPov({ mated: 'w' }, 'b')).toEqual({ mateGiven: true })
  })
})

describe('classify: book precedence and off-book neutrality', () => {
  const blunderPair: [Eval, Eval] = [{ cp: 0 }, { cp: -500 }]
  it('book takes precedence over the engine judgement', () => {
    expect(classify(...blunderPair, 'w', IN)).toBe('book')
    expect(classify({ cp: 0 }, { cp: 0 }, 'w', IN)).toBe('book')
  })
  it('leaving book or having no book data is not penalised: same result as the engine alone', () => {
    for (const book of [OFF, LEFT]) {
      expect(classify({ cp: 20 }, { cp: 15 }, 'w', book)).toBe('good')
      expect(classify(...blunderPair, 'w', book)).toBe(engineJudgement(...blunderPair, 'w'))
      expect(classify({ cp: 0 }, { cp: -55 }, 'w', book)).toBe('inaccuracy')
    }
  })
  it('works with real book reports: 1.d4 (non-Vienna) leaves book and is judged by engine only', () => {
    const start = new Chess().fen()
    // The start position is in the Vienna book (book move e4), so 1.d4 is "left-book".
    const info = bookInfoFromReport(reportMove(start, 'd4'))
    expect(info).toEqual({ status: 'left-book', name: null, bookMoves: ['e4'] })
    expect(classify({ cp: 20 }, { cp: 20 }, 'w', info!)).toBe('good')
    // After 1.d4 the book has no data at all: 1...d5 is "no-book-data".
    const info2 = bookInfoFromReport(reportMove(fenAfter('d4'), 'd5'))
    expect(info2?.status).toBe('no-book-data')
    expect(classify({ cp: 20 }, { cp: 20 }, 'b', info2!)).toBe('good')
    expect(classify({ cp: 0 }, { cp: 55 }, 'b', info2!)).toBe('inaccuracy')
  })
  it('works with real book reports: 2.Nc3 after 1.e4 e5 is in book', () => {
    const info = bookInfoFromReport(reportMove(fenAfter('e4', 'e5'), 'Nc3'))
    expect(info?.status).toBe('in-book')
    expect(classify({ cp: 20 }, { cp: 20 }, 'w', info!)).toBe('book')
  })
  it('bookInfoFromReport returns null for an illegal move', () => {
    expect(bookInfoFromReport(reportMove(new Chess().fen(), 'e5'))).toBeNull()
  })
})

describe('resolveScore / engineView: mate 0 resolved from game status', () => {
  // 1.f3 e5 2.g4 Qh4#: White to move and checkmated.
  const whiteMated = fenAfter('f3', 'e5', 'g4', 'Qh4#')
  // 1.e4 e5 2.Bc4 Nc6 3.Qh5 Nf6 4.Qxf7#: Black to move and checkmated.
  const blackMated = fenAfter('e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#')

  it('the test positions are checkmate for the side to move', () => {
    expect(new Chess(whiteMated).isCheckmate()).toBe(true)
    expect(new Chess(whiteMated).turn()).toBe('w')
    expect(new Chess(blackMated).isCheckmate()).toBe(true)
    expect(new Chess(blackMated).turn()).toBe('b')
  })
  it('mate 0 => the side to move is mated (lost for the side to move)', () => {
    expect(resolveScore(whiteMated, { mate: 0 })).toEqual({ mated: 'w' })
    expect(resolveScore(blackMated, { mate: 0 })).toEqual({ mated: 'b' })
    expect(toPov(resolveScore(whiteMated, { mate: 0 })!, 'w')).toEqual({ mated: true })
  })
  it('mate 0 in a position that is not checkmate is not trusted (null)', () => {
    expect(resolveScore(new Chess().fen(), { mate: 0 })).toBeNull()
  })
  it('passes cp and non-zero mate through; null score stays unknown', () => {
    expect(resolveScore(whiteMated, { cp: 12 })).toEqual({ cp: 12 })
    expect(resolveScore(whiteMated, { mate: -3 })).toEqual({ mate: -3 })
    expect(resolveScore(whiteMated, null)).toBeNull()
  })
  it('delivering mate is good, judged on the resolved after-position', () => {
    const before = fenAfter('e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6')
    const after = resolveScore(blackMated, { mate: 0 })!
    expect(classify({ mate: 1 }, after, new Chess(before).turn(), OFF)).toBe('good')
  })
  it('engineView keeps the pv only when it starts with the best move', () => {
    const start = new Chess().fen()
    const ok: Analysis = { fen: start, score: { cp: 20 }, bestMove: { uci: 'e2e4', san: 'e4' }, pv: ['e4', 'e5'], depth: 10 }
    expect(engineView(ok)).toEqual({ eval: { cp: 20 }, bestMove: ok.bestMove, pv: ['e4', 'e5'] })
    const bad: Analysis = { ...ok, pv: ['d4', 'd5'] }
    expect(engineView(bad)?.pv).toEqual([])
    expect(engineView({ ...ok, score: null })).toBeNull()
    expect(engineView({ fen: whiteMated, score: { mate: 0 }, bestMove: null, pv: [], depth: 0 })?.eval).toEqual({ mated: 'w' })
  })
})
