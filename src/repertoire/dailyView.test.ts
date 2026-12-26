import { describe, expect, it } from 'vitest'
import type { DailySession, DrillRecord } from '../progress/types'
import { hasProgress, nextOpeningId, openingStatus, progressDots, sessionProgress } from './dailyView'

const base = (): DailySession => ({
  date: '2026-12-25',
  openings: ['a', 'b', 'c'],
  plans: {},
  attemptCounters: {},
  completedOpenings: [],
  completed: false,
})
const record = (openingId: string, results: string[]): DrillRecord =>
  ({ openingId, attempt: 0, moves: results.map((result) => ({ result })), ratingBefore: 1000, ratingAfter: 1010, line: [] }) as unknown as DrillRecord

describe('daily start screen model (T-604)', () => {
  it('reports not started, in progress and done per opening', () => {
    const s = base()
    s.attemptCounters = { b: 1 }
    s.completedOpenings = ['c']
    expect(openingStatus(s, 'a')).toBe('not-started')
    expect(openingStatus(s, 'b')).toBe('in-progress')
    expect(openingStatus(s, 'c')).toBe('done')
  })

  it('saved moves count as in progress even without a counter', () => {
    const s = base()
    s.drillProgress = { a: { moves: [{ uci: 'e2e4', engineClass: 'best' }] } }
    expect(openingStatus(s, 'a')).toBe('in-progress')
  })

  it('summarises a finished opening by its correct moves', () => {
    const s = base()
    s.completedOpenings = ['a']
    s.drills = [record('a', ['correct', 'mistake', 'correct'])]
    expect(sessionProgress(s)[0]).toEqual({ openingId: 'a', status: 'done', total: 3, correct: 2 })
    expect(sessionProgress(s)[1]).toMatchObject({ status: 'not-started', total: 0 })
  })

  it('opens the first opening that is not done; Start becomes Continue once anything began', () => {
    const s = base()
    expect(nextOpeningId(s)).toBe('a')
    expect(hasProgress(s)).toBe(false)
    s.completedOpenings = ['a']
    expect(nextOpeningId(s)).toBe('b')
    expect(hasProgress(s)).toBe(true)
    s.completedOpenings = ['a', 'b', 'c']
    expect(nextOpeningId(s)).toBeUndefined()
  })

  it('draws done, current and upcoming dots', () => {
    expect(progressDots(2, 5, false)).toEqual(['done', 'done', 'current', 'upcoming', 'upcoming'])
    expect(progressDots(5, 5, true)).toEqual(['done', 'done', 'done', 'done', 'done'])
    expect(progressDots(0, 3, true)).toEqual(['upcoming', 'upcoming', 'upcoming'])
  })
})
