import { describe, expect, it } from 'vitest'
import { Game } from './game'

describe('appendMove / latest (view-independent history)', () => {
  it('appends at the end without moving an earlier viewed position', () => {
    const g = new Game()
    g.move('e4')
    g.move('e5')
    g.jumpTo(1)
    expect(g.appendMove('Nf3')?.san).toBe('Nf3')
    expect(g.ply).toBe(1)
    expect(g.length).toBe(3)
    expect(g.sanHistory()).toEqual(['e4', 'e5', 'Nf3'])
    g.jumpTo(3)
    expect(g.ply).toBe(3)
  })

  it('follows the new move when the cursor was at the end, and rejects illegal moves', () => {
    const g = new Game()
    g.move('e4')
    expect(g.appendMove('e5')?.san).toBe('e5')
    expect(g.ply).toBe(2)
    expect(g.appendMove('Ke4')).toBeNull()
    expect(g.length).toBe(2)
  })

  it('latest() is an independent copy at the final ply', () => {
    const g = new Game()
    g.move('e4')
    g.move('e5')
    g.jumpTo(0)
    const live = g.latest()
    expect(live.ply).toBe(2)
    expect(g.ply).toBe(0)
  })
})
