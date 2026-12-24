import { describe, expect, it } from 'vitest'
import { Game, START_FEN } from '../chess/game'
import {
  describeResult,
  displaySquares,
  isLightSquare,
  kingSquare,
  movePairs,
  parsePlacement,
  pieceGlyph,
  squareFromPoint,
} from './view'

describe('parsePlacement', () => {
  it('places all 32 pieces in the start position', () => {
    const p = parsePlacement(START_FEN)
    expect(p.size).toBe(32)
    expect(p.get('e1')).toEqual({ color: 'w', type: 'k' })
    expect(p.get('d8')).toEqual({ color: 'b', type: 'q' })
    expect(p.get('a2')).toEqual({ color: 'w', type: 'p' })
    expect(p.get('e4')).toBeUndefined()
  })

  it('follows the game after a move', () => {
    const g = new Game()
    g.move({ from: 'e2', to: 'e4' })
    const p = parsePlacement(g.fen())
    expect(p.get('e4')).toEqual({ color: 'w', type: 'p' })
    expect(p.has('e2')).toBe(false)
  })

  it('finds kings', () => {
    const p = parsePlacement(START_FEN)
    expect(kingSquare(p, 'w')).toBe('e1')
    expect(kingSquare(p, 'b')).toBe('e8')
  })
})

describe('board orientation', () => {
  it('lists a8 first for White at the bottom and h1 first for Black', () => {
    const w = displaySquares('w')
    const b = displaySquares('b')
    expect(w).toHaveLength(64)
    expect(w[0]).toBe('a8')
    expect(w[63]).toBe('h1')
    expect(b[0]).toBe('h1')
    expect(b[63]).toBe('a8')
  })

  it('maps points to squares in both orientations', () => {
    const rect = { left: 100, top: 50, width: 800, height: 800 }
    expect(squareFromPoint(150, 100, rect, 'w')).toBe('a8')
    expect(squareFromPoint(850, 800, rect, 'w')).toBe('h1')
    expect(squareFromPoint(150, 100, rect, 'b')).toBe('h1')
    expect(squareFromPoint(50, 100, rect, 'w')).toBeNull()
    expect(squareFromPoint(500, 900, rect, 'w')).toBeNull()
  })

  it('colours squares like a real board (a1 dark, h1 light)', () => {
    expect(isLightSquare('a1')).toBe(false)
    expect(isLightSquare('h1')).toBe(true)
    expect(isLightSquare('d8')).toBe(false)
  })
})

describe('movePairs', () => {
  it('groups SAN into numbered pairs, with a trailing white-only row', () => {
    expect(movePairs(['e4', 'e5', 'Nf3'])).toEqual([
      { number: 1, white: { ply: 1, san: 'e4' }, black: { ply: 2, san: 'e5' } },
      { number: 2, white: { ply: 3, san: 'Nf3' } },
    ])
    expect(movePairs([])).toEqual([])
  })
})

describe('describeResult', () => {
  it('is null while the game is on', () => {
    expect(describeResult(new Game().status())).toBeNull()
  })

  it('reports resignation with the winner', () => {
    const g = new Game()
    g.resign('w')
    expect(describeResult(g.status())?.headline).toBe('Black wins by resignation')
  })

  it('reports fool\u2019s mate and a draw', () => {
    const g = new Game()
    for (const s of ['f3', 'e5', 'g4', 'Qh4#']) g.move(s)
    const r = describeResult(g.status())
    expect(r).toMatchObject({ result: '0-1', reason: 'checkmate', headline: 'Black wins by checkmate' })
    const draw = new Game('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')
    expect(describeResult(draw.status())?.headline).toBe('Draw by stalemate')
  })
})

describe('pieceGlyph', () => {
  it('uses text presentation', () => {
    expect(pieceGlyph('p').endsWith('\uFE0E')).toBe(true)
  })
})
