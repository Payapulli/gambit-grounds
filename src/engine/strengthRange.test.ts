import { describe, expect, it } from 'vitest'
import { clampElo, ENGINE_ELO_MAX, ENGINE_ELO_MIN, FALLBACK_ELO_RANGE, resolveEloRange } from './strength'

describe('slider range from the engine (T-203)', () => {
  it('uses the reported range when it is usable', () => {
    expect(resolveEloRange({ min: 800, max: 2800 })).toEqual({ min: 800, max: 2800 })
  })

  it('falls back to the recorded 1320..3190 when nothing or nonsense is reported', () => {
    expect(FALLBACK_ELO_RANGE).toEqual({ min: ENGINE_ELO_MIN, max: ENGINE_ELO_MAX })
    expect(resolveEloRange(null)).toEqual(FALLBACK_ELO_RANGE)
    expect(resolveEloRange(undefined)).toEqual(FALLBACK_ELO_RANGE)
    expect(resolveEloRange({ min: 3000, max: 1000 })).toEqual(FALLBACK_ELO_RANGE)
    expect(resolveEloRange({ min: Number.NaN, max: 2000 })).toEqual(FALLBACK_ELO_RANGE)
  })

  it('clampElo clamps and steps inside a given range', () => {
    const r = { min: 800, max: 2800 }
    expect(clampElo(100, r)).toBe(800)
    expect(clampElo(5000, r)).toBe(2800)
    expect(clampElo(1504, r)).toBe(1500)
    expect(clampElo(Number.NaN, r)).toBe(1500)
    expect(clampElo(1400, { min: 1600, max: 2000 })).toBe(1600)
  })
})
