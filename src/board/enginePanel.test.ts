import { describe, expect, it } from 'vitest'
import { formatDepthHeader, nextTab, openingStripText, parseAnalysisPref } from './enginePanel'

describe('formatDepthHeader (T-302)', () => {
  it("formats like 'depth=18 | <engine name>'", () => {
    expect(formatDepthHeader(18, 'Stockfish 19 Lite WASM')).toBe('depth=18 | Stockfish 19 Lite WASM')
    expect(formatDepthHeader(16, 'Fake Engine 7')).toBe('depth=16 | Fake Engine 7')
  })
  it('leaves out what is not known', () => {
    expect(formatDepthHeader(null, 'Stockfish 19 Lite WASM')).toBe('Stockfish 19 Lite WASM')
    expect(formatDepthHeader(0, 'X')).toBe('X')
    expect(formatDepthHeader(18, null)).toBe('depth=18')
    expect(formatDepthHeader(null, null)).toBe('')
    expect(formatDepthHeader(18, '  ')).toBe('depth=18')
  })
})

describe('openingStripText', () => {
  it('is Starting Position at the start, else the ECO name', () => {
    expect(openingStripText(0, null)).toBe('Starting Position')
    expect(openingStripText(0, 'Ignored')).toBe('Starting Position')
    expect(openingStripText(3, 'Vienna Game')).toBe('Vienna Game')
    expect(openingStripText(3, null)).toBe('No named opening yet')
  })
})

describe('parseAnalysisPref', () => {
  it('is on unless stored as off', () => {
    expect(parseAnalysisPref(null)).toBe(true)
    expect(parseAnalysisPref('on')).toBe(true)
    expect(parseAnalysisPref('off')).toBe(false)
  })
})

describe('nextTab', () => {
  it('moves with the arrow keys, wrapping, and Home/End', () => {
    expect(nextTab('analysis', 'ArrowRight')).toBe('explore')
    expect(nextTab('explore', 'ArrowRight')).toBe('analysis')
    expect(nextTab('analysis', 'ArrowLeft')).toBe('explore')
    expect(nextTab('explore', 'ArrowLeft')).toBe('analysis')
    expect(nextTab('explore', 'Home')).toBe('analysis')
    expect(nextTab('analysis', 'End')).toBe('explore')
    expect(nextTab('analysis', 'a')).toBeNull()
  })
})
