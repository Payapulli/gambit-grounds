import { describe, expect, it } from 'vitest'
import { buildMoveRows } from './moveList'

describe('buildMoveRows', () => {
  it('is empty for no moves', () => {
    expect(buildMoveRows([])).toEqual([])
    expect(buildMoveRows([], undefined, 'b')).toEqual([])
  })

  it('pairs an even number of moves', () => {
    expect(buildMoveRows(['e4', 'e5', 'Nf3', 'Nc6'])).toEqual([
      {
        moveNumber: 1,
        white: { ply: 1, san: 'e4', label: null },
        black: { ply: 2, san: 'e5', label: null },
      },
      {
        moveNumber: 2,
        white: { ply: 3, san: 'Nf3', label: null },
        black: { ply: 4, san: 'Nc6', label: null },
      },
    ])
  })

  it('leaves Black empty when the history ends on White', () => {
    const rows = buildMoveRows(['e4', 'e5', 'Nf3'])
    expect(rows).toHaveLength(2)
    expect(rows[1].white?.san).toBe('Nf3')
    expect(rows[1].black).toBeNull()
  })

  it('handles a single move', () => {
    expect(buildMoveRows(['d4'])).toEqual([
      { moveNumber: 1, white: { ply: 1, san: 'd4', label: null }, black: null },
    ])
  })

  it('handles a game that starts with Black to move', () => {
    const rows = buildMoveRows(['e5', 'Nf3', 'Nc6'], undefined, 'b')
    expect(rows).toEqual([
      { moveNumber: 1, white: null, black: { ply: 1, san: 'e5', label: null } },
      {
        moveNumber: 2,
        white: { ply: 2, san: 'Nf3', label: null },
        black: { ply: 3, san: 'Nc6', label: null },
      },
    ])
  })

  it('attaches the ply and the label of each half-move', () => {
    const labels: Record<number, 'book' | 'blunder' | 'good'> = { 1: 'book', 2: 'blunder', 3: 'good' }
    const rows = buildMoveRows(['e4', 'e5', 'Qh5'], (p) => labels[p] ?? null)
    expect(rows[0].white).toEqual({ ply: 1, san: 'e4', label: 'book' })
    expect(rows[0].black).toEqual({ ply: 2, san: 'e5', label: 'blunder' })
    expect(rows[1].white).toEqual({ ply: 3, san: 'Qh5', label: 'good' })
  })
})
