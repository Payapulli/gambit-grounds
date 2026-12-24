import { describe, expect, it } from 'vitest'
import { loadLineNotes } from './load'
import { ideasForPanel, lineNoteFor, PANEL_MAX_IDEAS } from './panel'

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const VIENNA_3 = 'rnbqkb1r/pppp1ppp/5n2/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR w KQkq - 2 3'

describe('ideasForPanel', () => {
  it('is empty where nothing is known', () => {
    expect(ideasForPanel(START)).toEqual([])
  })
  it('returns 1 to 3 ideas with sources for a Vienna position', () => {
    const ideas = ideasForPanel(VIENNA_3)
    expect(ideas.length).toBeGreaterThanOrEqual(1)
    expect(ideas.length).toBeLessThanOrEqual(PANEL_MAX_IDEAS)
    for (const i of ideas) {
      expect(i.sources.length).toBeGreaterThan(0)
      expect(i.sources.every((s) => s.licence.length > 0 && s.url.startsWith('https://'))).toBe(true)
    }
  })
})

describe('lineNoteFor', () => {
  it('finds every line note by its own position, ignoring move counters', () => {
    for (const n of loadLineNotes()) {
      const parts = n.fen.split(' ').slice(0, 4)
      const found = lineNoteFor(parts.join(' ') + ' 0 1')
      expect(found?.fen.split(' ').slice(0, 4)).toEqual(parts)
    }
  })
  it('is null in the start position', () => {
    expect(lineNoteFor(START)).toBeNull()
  })
})
