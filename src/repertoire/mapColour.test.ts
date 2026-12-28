import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { bandOf, combine, drilledValue, nodeColour } from './mapColour'
import type { LineTree } from './types'

const VIENNA = JSON.parse(readFileSync(new URL('../../data/repertoire/vienna.tree.json', import.meta.url), 'utf8')) as LineTree

describe('bandOf (green >= 70, amber 40-69, red < 40, grey none)', () => {
  it('uses the thresholds at the edges', () => {
    expect(bandOf(100)).toBe('green')
    expect(bandOf(70)).toBe('green')
    expect(bandOf(69.9)).toBe('amber')
    expect(bandOf(40)).toBe('amber')
    expect(bandOf(39.9)).toBe('red')
    expect(bandOf(0)).toBe('red')
    expect(bandOf(null)).toBe('grey')
  })
})

describe('combine', () => {
  it('drilled and real modes take their own value', () => {
    expect(combine('drilled', 80, 20)).toBe(80)
    expect(combine('real', 80, 20)).toBe(20)
    expect(combine('real', 80, null)).toBeNull()
    expect(combine('drilled', null, 20)).toBeNull()
  })
  it('combined averages both, else the one that exists, else nothing', () => {
    expect(combine('combined', 80, 40)).toBe(60)
    expect(combine('combined', 80, null)).toBe(80)
    expect(combine('combined', null, 30)).toBe(30)
    expect(combine('combined', null, null)).toBeNull()
  })
  it('nodeColour gives the band of the combined value', () => {
    expect(nodeColour('combined', 80, 40)).toEqual({ value: 60, band: 'amber' })
    expect(nodeColour('combined', null, null)).toEqual({ value: null, band: 'grey' })
  })
})

describe('drilledValue', () => {
  const rootItems = VIENNA.items
  it('is null until something below the node has been drilled', () => {
    expect(drilledValue(VIENNA, VIENNA.rootKey, {}, '2026-12-25')).toBeNull()
  })
  it('is the reach-weighted strength of the subtree, never-drilled items counting 0', () => {
    const first = rootItems[0]
    const states = { [first.key]: { box: 5, lastSeen: '2026-12-22', nextDue: '2027-01-21' } }
    const v = drilledValue(VIENNA, VIENNA.rootKey, states, '2026-12-25')
    expect(v).not.toBeNull()
    expect(v as number).toBeGreaterThan(0)
    expect(v as number).toBeLessThan(100)
    // the drilled item itself is a leaf-like subtree member: its own value is at least its strength share
    expect(drilledValue(VIENNA, first.key, states, '2026-12-25')).toBeGreaterThan(v as number)
  })
})
