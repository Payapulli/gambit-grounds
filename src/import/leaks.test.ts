import { describe, expect, it } from 'vitest'
import { coverageScore, leakWeight, rankLeaks } from './leaks'
import type { Gap } from './gaps'

const gap = (id: string, openingId: string | null, games: number, share: number | null = null): Gap =>
  ({ id, openingId, games, masterShare: share, moves: [id], positionKey: id, userColour: 'white' }) as unknown as Gap

describe('rankLeaks', () => {
  it('weights games by how unprepared the opening is', () => {
    const rows = rankLeaks([gap('a', 'vienna', 10), gap('b', 'caro-kann', 6)], { vienna: 0.8, 'caro-kann': 0.1 })
    expect(rows.map((r) => r.gap.id)).toEqual(['b', 'a'])
    expect(rows[0].weight).toBeCloseTo(5.4)
  })

  it('treats unknown coverage as unprepared and clamps odd values', () => {
    expect(leakWeight(gap('a', null, 4), {})).toBe(4)
    expect(leakWeight(gap('a', 'vienna', 4), { vienna: null })).toBe(4)
    expect(leakWeight(gap('a', 'vienna', 4), { vienna: 1.5 })).toBe(0)
  })

  it('drops gaps never faced, breaks ties by the gap order and keeps five', () => {
    const many = Array.from({ length: 8 }, (_, i) => gap(`g${i}`, 'vienna', 3, i / 10))
    const rows = rankLeaks([gap('never', 'vienna', 0), ...many], { vienna: 0 })
    expect(rows).toHaveLength(5)
    expect(rows.map((r) => r.gap.id)).toEqual(['g7', 'g6', 'g5', 'g4', 'g3'])
  })

  it('rounds the coverage score', () => {
    expect(coverageScore(0.456)).toBe(46)
    expect(coverageScore(null)).toBeNull()
  })
})
