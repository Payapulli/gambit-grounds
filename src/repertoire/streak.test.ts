import { describe, expect, it } from 'vitest'
import type { StreakState } from '../progress/types'
import { displayStreak, displayStreakAt, recordCompletion } from './streak'

const empty: StreakState = { current: 0, longest: 0, lastCompletedDate: null }

describe('recordCompletion', () => {
  it('starts a streak at 1', () => {
    expect(recordCompletion(empty, '2026-12-20')).toEqual({ current: 1, longest: 1, lastCompletedDate: '2026-12-20' })
  })
  it('extends on consecutive days, across month and year ends', () => {
    let s = recordCompletion(empty, '2026-12-30')
    s = recordCompletion(s, '2026-12-31')
    s = recordCompletion(s, '2027-01-01')
    expect(s).toEqual({ current: 3, longest: 3, lastCompletedDate: '2027-01-01' })
  })
  it('same-day repeat changes nothing', () => {
    const s = recordCompletion(recordCompletion(empty, '2026-12-20'), '2026-12-21')
    expect(recordCompletion(s, '2026-12-21')).toBe(s)
  })
  it('a gap resets to 1 but keeps the longest', () => {
    let s = recordCompletion(empty, '2026-12-20')
    s = recordCompletion(s, '2026-12-21')
    s = recordCompletion(s, '2026-12-23')
    expect(s).toEqual({ current: 1, longest: 2, lastCompletedDate: '2026-12-23' })
  })
  it('ignores an older date', () => {
    const s = recordCompletion(empty, '2026-12-20')
    expect(recordCompletion(s, '2026-12-10')).toBe(s)
  })
})

describe('displayStreak', () => {
  const s: StreakState = { current: 4, longest: 6, lastCompletedDate: '2026-12-24' }
  it('counts today when done', () => {
    expect(displayStreak({ ...s, lastCompletedDate: '2026-12-25' }, '2026-12-25')).toBe(4)
  })
  it('counts up to yesterday when today is not done yet', () => {
    expect(displayStreak(s, '2026-12-25')).toBe(4)
  })
  it('is 0 after a gap of a whole day, and with no history', () => {
    expect(displayStreak(s, '2026-12-26')).toBe(0)
    expect(displayStreak(empty, '2026-12-26')).toBe(0)
  })
  it('midnight: 23:59 and 00:01 the next day still show it, two days later it is gone', () => {
    const done: StreakState = { current: 2, longest: 2, lastCompletedDate: '2026-12-24' }
    expect(displayStreakAt(done, new Date(2026, 11, 24, 23, 59))).toBe(2)
    expect(displayStreakAt(done, new Date(2026, 11, 25, 0, 1))).toBe(2)
    expect(displayStreakAt(done, new Date(2026, 11, 26, 0, 1))).toBe(0)
  })
  it('a session finished just after midnight is recorded on the new local date', () => {
    const before = recordCompletion(empty, '2026-12-24')
    expect(recordCompletion(before, '2026-12-25').current).toBe(2)
  })
})
