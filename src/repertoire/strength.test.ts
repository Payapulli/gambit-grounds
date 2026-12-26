import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Chess } from 'chess.js'
import { normaliseFen } from '../openings/book'
import type { ItemState } from '../progress/types'
import type { LineItem, LineTree } from './types'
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
  MISTAKE_CLASSES,
  MIN_BOX,
  MIN_RATING,
  NEW_ITEM_STRENGTH,
  nextBox,
  nextDueDate,
  openingStrength,
  OVERDUE_FLOOR_FRACTION,
  OVERDUE_PENALTY_PER_DAY,
  PLAYABLE_CLASSES,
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

/**
 * Time zones the DST tests are pinned to (T-419): Kiritimati is UTC+14 with
 * no DST (the earliest local date on Earth), Adak is UTC-10/-9 with US DST
 * (2026-03-08 / 2026-11-01), Berlin has EU DST (2026-03-29 / 2026-10-25).
 * The tests do not depend on the zone the suite is started in.
 */
const PINNED_ZONES = ['Pacific/Kiritimati', 'America/Adak', 'Europe/Berlin', 'UTC'] as const

/**
 * Runs `fn` with process.env.TZ set to `tz` and restores the previous value.
 * Node re-reads TZ when process.env.TZ is assigned, so Dates created inside
 * `fn` use that zone (checked by the offset test below; vitest runs this
 * file in its own worker process).
 */
function withTimeZone(tz: string, fn: () => void): void {
  const before = process.env.TZ
  process.env.TZ = tz
  try {
    fn()
  } finally {
    if (before === undefined) delete process.env.TZ
    else process.env.TZ = before
  }
}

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

  it('the pinned time zones take effect at runtime (process.env.TZ set before the Dates are created)', () => {
    // Offsets in minutes (UTC - local), as Date.getTimezoneOffset reports them.
    withTimeZone('Pacific/Kiritimati', () => {
      expect(new Date(2026, 0, 15).getTimezoneOffset()).toBe(-840) // UTC+14, no DST
      expect(new Date(2026, 6, 15).getTimezoneOffset()).toBe(-840)
    })
    withTimeZone('America/Adak', () => {
      expect(new Date(2026, 0, 15).getTimezoneOffset()).toBe(600) // UTC-10 standard
      expect(new Date(2026, 6, 15).getTimezoneOffset()).toBe(540) // UTC-9 daylight
    })
    withTimeZone('Europe/Berlin', () => {
      expect(new Date(2026, 0, 15).getTimezoneOffset()).toBe(-60)
      expect(new Date(2026, 6, 15).getTimezoneOffset()).toBe(-120)
    })
  })

  for (const tz of PINNED_ZONES) {
    it(`is not shifted by daylight-saving changes (EU 2026-03-29 / 2026-10-25, US 2026-03-08 / 2026-11-01) [TZ=${tz}]`, () => {
      withTimeZone(tz, () => {
        expect(addDays('2026-03-28', 1)).toBe('2026-03-29')
        expect(addDays('2026-03-29', 1)).toBe('2026-03-30')
        expect(addDays('2026-10-24', 1)).toBe('2026-10-25')
        expect(addDays('2026-10-25', 1)).toBe('2026-10-26')
        expect(addDays('2026-03-07', 1)).toBe('2026-03-08')
        expect(addDays('2026-03-08', 1)).toBe('2026-03-09')
        expect(addDays('2026-10-31', 1)).toBe('2026-11-01')
        expect(addDays('2026-11-01', 1)).toBe('2026-11-02')
        expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2)
        expect(daysBetween('2026-10-24', '2026-10-26')).toBe(2)
        expect(daysBetween('2026-03-07', '2026-03-09')).toBe(2)
        expect(daysBetween('2026-10-31', '2026-11-02')).toBe(2)
        expect(daysBetween('2026-03-01', '2026-04-01')).toBe(31)
        expect(daysBetween('2026-11-01', '2026-10-01')).toBe(-31)
      })
    })

    it(`localDateString reads the local Date fields (every local midnight of 2026 round-trips, DST days included) [TZ=${tz}]`, () => {
      withTimeZone(tz, () => {
        let expected = '2026-01-01'
        for (let i = 0; i < 365; i++) {
          expect(localDateString(new Date(2026, 0, 1 + i))).toBe(expected)
          expected = addDays(expected, 1)
        }
        expect(localDateString(new Date(2026, 2, 29, 23, 59))).toBe('2026-03-29')
        expect(localDateString(new Date(2026, 2, 8, 23, 59))).toBe('2026-03-08')
        expect(localDateString(new Date(2026, 10, 1, 23, 59))).toBe('2026-11-01')
      })
    })
  }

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

  // T-607 (D51): the drill judges by the engine's win-chance drop only; an inaccuracy is no longer a mistake.
  it('playable = not accepted and engine class inaccuracy ("a little worse"), score 0.5 (T-607)', () => {
    expect(judgeMove(fixtureItem(), 'a2a3', 'inaccuracy')).toEqual({ result: 'playable', score: 0.5, playedSan: 'a3' })
  })

  it('mistake = not accepted and engine class mistake or blunder only, score 0 (T-607)', () => {
    for (const cls of ['mistake', 'blunder'] as const) {
      expect(judgeMove(fixtureItem(), 'a2a3', cls)).toEqual({ result: 'mistake', score: 0, playedSan: 'a3' })
    }
  })

  it('every engine class maps to exactly one drill result (T-607): book/good/inaccuracy playable, mistake/blunder mistake', () => {
    expect([...PLAYABLE_CLASSES].sort()).toEqual(['book', 'good', 'inaccuracy'])
    expect([...MISTAKE_CLASSES].sort()).toEqual(['blunder', 'mistake'])
    const all = ['book', 'good', 'inaccuracy', 'mistake', 'blunder'] as const
    const got = all.map((c) => [c, judgeMove(fixtureItem(), 'a2a3', c).result])
    expect(got).toEqual([
      ['book', 'playable'],
      ['good', 'playable'],
      ['inaccuracy', 'playable'],
      ['mistake', 'mistake'],
      ['blunder', 'mistake'],
    ])
  })

  it('a non-accepted explorer book move (share >= 5 %) is playable whatever the engine class (T-607); accepted still wins', () => {
    for (const cls of ['mistake', 'blunder'] as const) {
      expect(judgeMove(fixtureItem(), 'a2a3', cls, true)).toEqual({ result: 'playable', score: 0.5, playedSan: 'a3' })
      expect(judgeMove(fixtureItem(), 'a2a3', cls, false).result).toBe('mistake')
    }
    expect(judgeMove(fixtureItem(), 'f1c4', 'blunder', true).result).toBe('correct')
  })

  it('scores keep their M4 values (T-607 changes only the class mapping)', () => {
    expect(RESULT_SCORE).toEqual({ correct: 1, playable: 0.5, mistake: 0 })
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

  it('E uses the MEAN difficulty: D 1000 and 1400 at R 1000 give E = 0.2403, not the mean of per-item E (0.2955)', () => {
    const eMean = expectedScore(1000, 1200)
    const ePerItemMean = (expectedScore(1000, 1000) + expectedScore(1000, 1400)) / 2
    expect(eMean.toFixed(4)).toBe('0.2403')
    expect(ePerItemMean.toFixed(4)).toBe('0.2955')
    // S = (1 + 0) / 2 = 0.5, K = 32
    const r = updateRating(initialRating(), [
      { difficulty: 1000, score: 1 },
      { difficulty: 1400, score: 0 },
    ])
    expect(r.attempted).toBe(2)
    expect(r.rating).toBeCloseTo(1000 + 32 * (0.5 - 0.2402530734), 6) // 1008.3119
    expect(r.rating).toBeCloseTo(1008.3119, 4)
    expect(Math.abs(r.rating - (1000 + 32 * (0.5 - ePerItemMean)))).toBeGreaterThan(1) // the per-item version would be 1006.5455
  })

  it('attempted counts every judged move, repeats included (the same item twice counts 2)', () => {
    const item = { difficulty: itemDifficulty(3, 0.5, 1), score: 1 }
    expect(updateRating({ rating: 1000, attempted: 4 }, [item, item]).attempted).toBe(6)
    expect(updateOverallRating({ rating: 1000, attempted: 0 }, [[item], [item]]).attempted).toBe(2)
  })

  it('updateRating rejects non-finite and out-of-range inputs (D47 addendum T-419); exactly 100 is a valid rating', () => {
    const ok = { difficulty: 1000, score: 1 }
    for (const rating of [NaN, Infinity, -Infinity, 99.99, 0, -5]) {
      expect(() => updateRating({ rating, attempted: 0 }, [ok])).toThrow(/rating/)
    }
    for (const attempted of [NaN, Infinity, -1, 1.5]) {
      expect(() => updateRating({ rating: 1000, attempted }, [ok])).toThrow(/attempted/)
    }
    for (const difficulty of [NaN, Infinity, -Infinity]) {
      expect(() => updateRating(initialRating(), [ok, { difficulty, score: 1 }])).toThrow(/difficulty/)
    }
    for (const score of [NaN, Infinity, -0.5, 1.01, 2]) {
      expect(() => updateRating(initialRating(), [{ difficulty: 1000, score }])).toThrow(/score/)
    }
    expect(() => updateOverallRating(initialRating(), [[ok], [{ difficulty: NaN, score: 1 }]])).toThrow(/difficulty/)
    // the floor value itself is valid input (stored ratings may be exactly 100)
    expect(updateRating({ rating: MIN_RATING, attempted: 0 }, [{ difficulty: 1000, score: 0 }])).toEqual({ rating: MIN_RATING, attempted: 1 })
    expect(updateRating({ rating: MIN_RATING, attempted: 0 }, [{ difficulty: 0, score: 1 }]).rating).toBeGreaterThan(MIN_RATING)
  })

  it('itemDifficulty rejects non-finite and out-of-range inputs (D47 addendum T-419)', () => {
    for (const moveNumber of [0, -1, 1.5, NaN, Infinity]) expect(() => itemDifficulty(moveNumber, 1, 1)).toThrow(/moveNumber/)
    for (const wMax of [0, -1, NaN, Infinity]) expect(() => itemDifficulty(1, 0, wMax)).toThrow(/wMax/)
    for (const w of [-0.1, 1.01, NaN, Infinity, -Infinity]) expect(() => itemDifficulty(1, w, 1)).toThrow(/^w /)
    // boundaries are valid
    expect(itemDifficulty(1, 0, 1)).toBe(1150)
    expect(itemDifficulty(1, 1, 1)).toBe(850)
  })

  it('every item of every real tree is a valid itemDifficulty input (the drill caller, src/repertoire/drill.ts)', () => {
    for (const id of ['vienna', 'kings-indian', 'caro-kann']) {
      const tree = JSON.parse(readFileSync(new URL(`../../data/repertoire/${id}.tree.json`, import.meta.url), 'utf8')) as LineTree
      const wMax = maxReachWeight(tree.items)
      expect(tree.items.length).toBeGreaterThan(0)
      for (const item of tree.items) {
        const d = itemDifficulty(item.moveNumber, item.w, wMax)
        expect(d).toBeGreaterThanOrEqual(DIFFICULTY_BASE + DIFFICULTY_PER_MOVE)
        expect(d).toBeLessThanOrEqual(DIFFICULTY_BASE + DIFFICULTY_PER_MOVE * DIFFICULTY_MOVE_CAP + DIFFICULTY_RARITY)
      }
    }
  })
})
