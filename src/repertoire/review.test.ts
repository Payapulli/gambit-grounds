import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import type { DrillRecord } from '../progress/types'
import { explainTargets, reviewCoachNotes, reviewOpenings, reviewPlies, signedRatingChange, uciForSan } from './review'

const key = (sans: string[]) => {
  const c = new Chess()
  for (const s of sans) c.move(s)
  return c.fen().split(' ').slice(0, 4).join(' ')
}

const drill = (over: Partial<DrillRecord> = {}): DrillRecord => ({
  openingId: 'vienna',
  attempt: 0,
  line: ['e4', 'e5', 'Nc3', 'Nf6', 'f4', 'd5'],
  moves: [
    { itemKey: key(['e4', 'e5']), movePlayed: 'Nc3', expected: ['Nc3'], result: 'correct', difficulty: 1 },
    { itemKey: key(['e4', 'e5', 'Nc3', 'Nf6']), movePlayed: 'g4', expected: ['f4'], result: 'mistake', difficulty: 1 },
  ],
  ratingBefore: 1000,
  ratingAfter: 1012.4,
  finishedAt: 0,
  ...over,
})

describe('reviewPlies', () => {
  it('marks your judged moves and shows the move you played there', () => {
    const plies = reviewPlies(drill())
    expect(plies.map((p) => p.san)).toEqual(['e4', 'e5', 'Nc3', 'Nf6', 'g4', 'd5'])
    expect(plies.filter((p) => p.judged).map((p) => [p.ply, p.judged!.n, p.judged!.result])).toEqual([
      [3, 1, 'correct'],
      [5, 2, 'mistake'],
    ])
    const bad = plies[4].judged!
    expect(bad.expected).toEqual(['f4'])
    const c = new Chess()
    for (const s of ['e4', 'e5', 'Nc3', 'Nf6']) c.move(s)
    expect(bad.fenBefore).toBe(c.fen())
    expect(bad.previous).toEqual({ to: 'f6', captured: null })
  })

  it('a drill without judged moves has none marked', () => {
    expect(reviewPlies(drill({ moves: [] })).every((p) => p.judged === null)).toBe(true)
  })
})

describe('uciForSan', () => {
  it('derives the uci from the fen', () => {
    expect(uciForSan(new Chess().fen(), 'Nf3')).toBe('g1f3')
  })
  it('returns null for an illegal move', () => {
    expect(uciForSan(new Chess().fen(), 'Qh5')).toBeNull()
  })
})

describe('reviewOpenings', () => {
  it('takes the latest drill per opening in session order and counts attempts', () => {
    const clean = drill({ attempt: 1, moves: drill().moves.map((m) => ({ ...m, result: 'correct' as const })) })
    const kid = drill({ openingId: 'kings-indian' })
    const rows = reviewOpenings(['kings-indian', 'vienna', 'other'], [drill(), kid, clean])
    expect(rows.map((r) => [r.openingId, r.attempts, r.latest.attempt, r.needsPractice])).toEqual([
      ['kings-indian', 1, 0, true],
      ['vienna', 2, 1, false],
    ])
  })
})

describe('signedRatingChange', () => {
  it('signs the displayed change', () => {
    expect(signedRatingChange(1000, 1012.4)).toBe('+12')
    expect(signedRatingChange(1000, 996.2)).toBe('-4')
    expect(signedRatingChange(1000, 1000)).toBe('0')
  })
})

describe('explainTargets', () => {
  const fenBefore = (() => {
    const c = new Chess()
    c.move('e4')
    c.move('e5')
    return c.fen()
  })()
  it('lists every accepted move, not only the first, with its UCI', () => {
    expect(explainTargets({ expected: ['Nc3', 'Nf3', 'Nc3'], fenBefore })).toEqual([
      { san: 'Nc3', uci: 'b1c3' },
      { san: 'Nf3', uci: 'g1f3' },
    ])
  })
  it('keeps an illegal move with a null UCI', () => {
    expect(explainTargets({ expected: ['Nc3', 'Qh5x'], fenBefore })[1]).toEqual({ san: 'Qh5x', uci: null })
  })
})

describe('reviewCoachNotes (T-426)', () => {
  const ckFen = 'rnbqkbnr/pp2pppp/2p5/3pP3/3P4/8/PPP2PPP/RNBQKBNR b KQkq - 1 3'
  it('returns the note text for expected moves that have one, and omits the others', () => {
    const m = reviewCoachNotes({ expected: ['Bf5', 'c5', 'a6'], fenBefore: ckFen })
    expect(m.get('Bf5')?.why).toContain('Bf5 develops your bishop')
    expect(m.get('Bf5')?.watchFor).toContain('4.g4')
    expect(m.has('a6')).toBe(false)
  })
  it('is empty for a position without notes', () => {
    expect(reviewCoachNotes({ expected: ['Nc3'], fenBefore: new Chess().fen() }).size).toBe(0)
  })
})
