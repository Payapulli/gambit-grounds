import { describe, expect, it } from 'vitest'
import { Chess } from 'chess.js'
import { normaliseFen } from '../openings/book'
import type { ItemState } from '../progress/types'
import type { LineItem } from './types'
import {
  addDays,
  BOX_STRENGTH,
  daysBetween,
  daysOverdue,
  DIFFICULTY_BASE,
  DIFFICULTY_MOVE_CAP,
  DIFFICULTY_PER_MOVE,
  DIFFICULTY_RARITY,
  displayRating,
  ELO_SCALE,
  expectedScore,
  initialRating,
  itemDifficulty,
  itemStrength,
  judgeMove,
  K_HIGH,
  K_LOW,
  K_SWITCH_ATTEMPTED,
  kFactor,
  LEITNER_INTERVALS_DAYS,
  localDateString,
  MAX_BOX,
  maxReachWeight,
  MIN_BOX,
  MIN_RATING,
  NEW_ITEM_STRENGTH,
  nextBox,
  nextDueDate,
  openingStrength,
  OVERDUE_FLOOR_FRACTION,
  OVERDUE_PENALTY_PER_DAY,
  RESULT_SCORE,
  scheduleAttempt,
  START_RATING,
  updateOverallRating,
  updateRating,
} from './strength'

/**
 * SYNTHETIC fixture: the accepted list below is test data for the judging
 * rule, not a claim about which moves are good in this position.
 */
function fixtureItem(over: Partial<LineItem> = {}): LineItem {
  const c = new Chess()
  for (const san of ['e4', 'e5', 'Nc3', 'Nf6']) c.move(san)
  const fen = c.fen()
  return {
    key: normaliseFen(fen),
    fen,
    line: ['e4', 'e5', 'Nc3', 'Nf6'],
    moveNumber: 3,
    main: 'Bc4',
    accepted: ['Bc4', 'f4'],
    engineDisagrees: false,
    w: 1,
    name: null,
    eco: null,
    ...over,
  }
}

const st = (box: number, nextDue: string, lastSeen = '2026-01-01'): ItemState => ({ box, lastSeen, nextDue })

describe('constants (M4 section 3 and 4, D47)', () => {
  it('match the normative values', () => {
    expect(RESULT_SCORE).toEqual({ correct: 1, playable: 0.5, mistake: 0 })
    expect(LEITNER_INTERVALS_DAYS).toEqual([1, 3, 7, 14, 30])
    expect(BOX_STRENGTH).toEqual([20, 40, 60, 80, 100])
    expect([MIN_BOX, MAX_BOX]).toEqual([1, 5])
    expect(NEW_ITEM_STRENGTH).toBe(0)
    expect(OVERDUE_PENALTY_PER_DAY).toBe(5)
    expect(OVERDUE_FLOOR_FRACTION).toBe(0.5)
    expect([DIFFICULTY_BASE, DIFFICULTY_PER_MOVE, DIFFICULTY_MOVE_CAP, DIFFICULTY_RARITY]).toEqual([800, 50, 10, 300])
    expect(ELO_SCALE).toBe(400)
    expect([K_HIGH, K_LOW, K_SWITCH_ATTEMPTED]).toEqual([32, 16, 30])
    expect([START_RATING, MIN_RATING]).toEqual([1000, 100])
  })
})

describe('local dates', () => {
  it('adds days across month ends, year ends and leap days', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01')
    expect(addDays('2026-04-30', 1)).toBe('2026-05-01')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-12-20', 30)).toBe('2027-01-19')
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31')
  })

  it('is not shifted by daylight-saving changes (EU 2026-03-29 / 2026-10-25, US 2026-03-08 / 2026-11-01)', () => {
    expect(addDays('2026-03-28', 1)).toBe('2026-03-29')
    expect(addDays('2026-03-29', 1)).toBe('2026-03-30')
    expect(addDays('2026-10-24', 1)).toBe('2026-10-25')
    expect(addDays('2026-10-25', 1)).toBe('2026-10-26')
    expect(addDays('2026-03-07', 1)).toBe('2026-03-08')
    expect(addDays('2026-10-31', 1)).toBe('2026-11-01')
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2)
    expect(daysBetween('2026-10-24', '2026-10-26')).toBe(2)
    expect(daysBetween('2026-03-01', '2026-04-01')).toBe(31)
    expect(daysBetween('2026-11-01', '2026-10-01')).toBe(-31)
  })

  it('localDateString reads the local Date fields (every local midnight of 2026 round-trips, DST days included)', () => {
    let expected = '2026-01-01'
    for (let i = 0; i < 365; i++) {
      expect(localDateString(new Date(2026, 0, 1 + i))).toBe(expected)
      expected = addDays(expected, 1)
    }
    expect(localDateString(new Date(2026, 2, 29, 23, 59))).toBe('2026-03-29')
  })

  it('rejects malformed and impossible dates', () => {
    expect(() => addDays('2026-2-3', 1)).toThrow()
    expect(() => addDays('2026-02-30', 1)).toThrow()
    expect(() => daysBetween('2026-13-01', '2026-01-01')).toThrow()
    expect(() => addDays('2026-01-01', 1.5)).toThrow()
  })
})

describe('judgeMove', () => {
  it('correct = the main accepted move, score 1', () => {
    expect(judgeMove(fixtureItem(), 'f1c4', 'good')).toEqual({ result: 'correct', score: 1, playedSan: 'Bc4' })
  })

  it('correct = an accepted move that is not the main move', () => {
    expect(judgeMove(fixtureItem(), 'f2f4', 'good')).toEqual({ result: 'correct', score: 1, playedSan: 'f4' })
  })

  it('an accepted move is correct whatever the engine class', () => {
    expect(judgeMove(fixtureItem(), 'f2f4', 'inaccuracy').result).toBe('correct')
  })

  it('playable = not accepted, engine good or book, score 0.5', () => {
    expect(judgeMove(fixtureItem(), 'g1f3', 'good')).toEqual({ result: 'playable', score: 0.5, playedSan: 'Nf3' })
    expect(judgeMove(fixtureItem(), 'g1f3', 'book').result).toBe('playable')
  })

  it('mistake = not accepted and inaccuracy, mistake or blunder, score 0', () => {
    for (const cls of ['inaccuracy', 'mistake', 'blunder'] as const) {
      expect(judgeMove(fixtureItem(), 'a2a3', cls)).toEqual({ result: 'mistake', score: 0, playedSan: 'a3' })
    }
  })

  it('engineDisagrees item (accepted: []): even the main move is judged by the engine class only', () => {
    const item = fixtureItem({ accepted: [], engineDisagrees: true })
    expect(judgeMove(item, 'f1c4', 'good').result).toBe('playable')
    expect(judgeMove(item, 'f1c4', 'book').result).toBe('playable')
    expect(judgeMove(item, 'f1c4', 'mistake').result).toBe('mistake')
    expect(judgeMove(item, 'a2a3', 'blunder').result).toBe('mistake')
  })

  it('throws on an illegal or malformed move', () => {
    expect(() => judgeMove(fixtureItem(), 'e1e3', 'good')).toThrow(/illegal/)
    expect(() => judgeMove(fixtureItem(), 'Bc4', 'good')).toThrow(/UCI/)
  })
})

describe('Leitner boxes', () => {
  it('new item enters box 1 on any result', () => {
    expect(nextBox(null, 'correct')).toBe(1)
    expect(nextBox(null, 'playable')).toBe(1)
    expect(nextBox(null, 'mistake')).toBe(1)
  })

  it('correct box+1 (max 5), playable box-1 (min 1), mistake box 1', () => {
    expect([1, 2, 3, 4, 5].map((b) => nextBox(b, 'correct'))).toEqual([2, 3, 4, 5, 5])
    expect([1, 2, 3, 4, 5].map((b) => nextBox(b, 'playable'))).toEqual([1, 1, 2, 3, 4])
    expect([1, 2, 3, 4, 5].map((b) => nextBox(b, 'mistake'))).toEqual([1, 1, 1, 1, 1])
  })

  it('rejects a box outside 1..5', () => {
    expect(() => nextBox(0, 'correct')).toThrow()
    expect(() => nextBox(6, 'correct')).toThrow()
    expect(() => nextDueDate('2026-01-01', 0)).toThrow()
  })

  it('next due = date + 1/3/7/14/30 days by box, across month and year ends', () => {
    expect([1, 2, 3, 4, 5].map((b) => nextDueDate('2026-12-31', b))).toEqual([
      '2027-01-01',
      '2027-01-03',
      '2027-01-07',
      '2027-01-14',
      '2027-01-30',
    ])
    expect(nextDueDate('2026-01-28', 3)).toBe('2026-02-04')
    expect(nextDueDate('2028-02-27', 2)).toBe('2028-03-01')
  })

  it('next due across a DST change date', () => {
    expect(nextDueDate('2026-03-28', 1)).toBe('2026-03-29')
    expect(nextDueDate('2026-10-20', 4)).toBe('2026-11-03')
    expect(nextDueDate('2026-03-07', 2)).toBe('2026-03-10')
  })

  it('scheduleAttempt records box, lastSeen and nextDue', () => {
    const s1 = scheduleAttempt(null, 'correct', '2026-12-31')
    expect(s1).toEqual({ box: 1, lastSeen: '2026-12-31', nextDue: '2027-01-01' })
    const s2 = scheduleAttempt(s1, 'correct', '2027-01-01')
    expect(s2).toEqual({ box: 2, lastSeen: '2027-01-01', nextDue: '2027-01-04' })
    const s3 = scheduleAttempt(s2, 'playable', '2027-01-04')
    expect(s3).toEqual({ box: 1, lastSeen: '2027-01-04', nextDue: '2027-01-05' })
    const s4 = scheduleAttempt({ box: 5, lastSeen: '2026-01-01', nextDue: '2026-01-31' }, 'mistake', '2026-02-02')
    expect(s4).toEqual({ box: 1, lastSeen: '2026-02-02', nextDue: '2026-02-03' })
  })
})

describe('item strength', () => {
  it('new item is 0', () => {
    expect(itemStrength(null, '2026-01-01')).toBe(0)
    expect(itemStrength(undefined, '2026-01-01')).toBe(0)
  })

  it('box value when not overdue (on and before the due date)', () => {
    for (let b = 1; b <= 5; b++) expect(itemStrength(st(b, '2026-01-10'), '2026-01-10')).toBe(BOX_STRENGTH[b - 1])
    expect(itemStrength(st(2, '2026-01-10'), '2026-01-05')).toBe(40)
    expect(daysOverdue(st(2, '2026-01-10'), '2026-01-05')).toBe(0)
  })

  it('minus 5 at 1 day overdue', () => {
    expect(itemStrength(st(2, '2026-01-10'), '2026-01-11')).toBe(35)
    expect(itemStrength(st(5, '2026-12-31'), '2027-01-01')).toBe(95)
  })

  it('floored at half the box value after many days overdue', () => {
    expect(itemStrength(st(2, '2026-01-10'), '2026-01-13')).toBe(25)
    expect(itemStrength(st(2, '2026-01-10'), '2026-01-14')).toBe(20)
    expect(itemStrength(st(2, '2026-01-10'), '2026-06-01')).toBe(20)
    expect(itemStrength(st(1, '2026-01-10'), '2026-01-12')).toBe(10)
    expect(itemStrength(st(5, '2026-01-10'), '2027-01-10')).toBe(50)
  })
})

describe('opening strength', () => {
  it('3-item fixture computed by hand; unseen items count 0', () => {
    const items = [
      fixtureItem({ key: 'A', w: 1 }),
      fixtureItem({ key: 'B', w: 0.6 }),
      fixtureItem({ key: 'C', w: 0.4 }),
    ]
    const states = {
      A: st(3, '2026-05-10'), // 60, not overdue
      B: st(1, '2026-05-07'), // 20 - 15 = 5, floored to 10
      // C unseen: 0
    }
    // (1 * 60 + 0.6 * 10 + 0.4 * 0) / (1 + 0.6 + 0.4) = 66 / 2 = 33
    expect(openingStrength(items, states, '2026-05-10')).toBeCloseTo(33, 10)
  })

  it('is 0 when nothing was seen', () => {
    expect(openingStrength([fixtureItem({ key: 'A' })], {}, '2026-05-10')).toBe(0)
  })
})

describe('ratings', () => {
  it('item difficulty: hand values, move-number cap, rarity term', () => {
    expect(itemDifficulty(2, 1, 1)).toBe(900)
    expect(itemDifficulty(3, 0.5, 1)).toBe(1100)
    expect(itemDifficulty(10, 0, 1)).toBe(1600)
    expect(itemDifficulty(25, 0, 1)).toBe(1600)
    expect(itemDifficulty(1, 1 / 3, 1)).toBe(1050)
    expect(itemDifficulty(1, 0.2, 0.5)).toBe(850 + 180)
    expect(() => itemDifficulty(1, 0, 0)).toThrow()
    expect(maxReachWeight([{ w: 0.3 }, { w: 1 }, { w: 0 }])).toBe(1)
  })

  it('expected score', () => {
    expect(expectedScore(1000, 1000)).toBe(0.5)
    expect(expectedScore(1000, 1200)).toBeCloseTo(1 / (1 + Math.sqrt(10)), 12)
  })

  it('hand-computed update: R 1000, D 900 and 1100 (mean 1000), scores 1 and 0.5 -> 1000 + 32 * (0.75 - 0.5) = 1008', () => {
    const r = updateRating(initialRating(), [
      { difficulty: itemDifficulty(2, 1, 1), score: RESULT_SCORE.correct },
      { difficulty: itemDifficulty(3, 0.5, 1), score: RESULT_SCORE.playable },
    ])
    expect(r).toEqual({ rating: 1008, attempted: 2 })
  })

  it('hand-computed update: R 1000, Dmean 1200, S 0 -> 1000 - 32 * 0.2402530734 = 992.3119', () => {
    const r = updateRating(initialRating(), [{ difficulty: 1200, score: 0 }])
    expect(r.rating).toBeCloseTo(992.3119, 3)
    expect(displayRating(r.rating)).toBe(992)
  })

  it('K switch at exactly 30 attempted items', () => {
    expect(kFactor(0)).toBe(32)
    expect(kFactor(29)).toBe(32)
    expect(kFactor(30)).toBe(16)
    expect(kFactor(100)).toBe(16)
    const drill = [{ difficulty: 1000, score: 1 }]
    expect(updateRating({ rating: 1000, attempted: 29 }, drill)).toEqual({ rating: 1016, attempted: 30 })
    expect(updateRating({ rating: 1000, attempted: 30 }, drill)).toEqual({ rating: 1008, attempted: 31 })
    // K comes from the count BEFORE the drill: 29 + 5 items still uses 32.
    const five = Array.from({ length: 5 }, () => ({ difficulty: 1000, score: 1 }))
    expect(updateRating({ rating: 1000, attempted: 29 }, five)).toEqual({ rating: 1016, attempted: 34 })
  })

  it('never below 100 (stored and shown)', () => {
    const r = updateRating({ rating: 105, attempted: 0 }, [{ difficulty: 105, score: 0 }])
    expect(r.rating).toBe(100)
    expect(displayRating(99.4)).toBe(100)
    expect(displayRating(-50)).toBe(100)
    expect(displayRating(1234.5)).toBe(1235)
    expect(displayRating(1007.49)).toBe(1007)
  })

  it('overall rating pools all drills of the session into one update', () => {
    const a = [{ difficulty: 900, score: 1 }]
    const b = [{ difficulty: 1100, score: 0.5 }]
    const overall = updateOverallRating(initialRating(), [a, b])
    expect(overall).toEqual(updateRating(initialRating(), [...a, ...b]))
    expect(overall).toEqual({ rating: 1008, attempted: 2 })
  })

  it('an empty drill throws', () => {
    expect(() => updateRating(initialRating(), [])).toThrow()
    expect(() => updateOverallRating(initialRating(), [])).toThrow()
  })
})
