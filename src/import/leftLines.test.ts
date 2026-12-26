import { describe, expect, it } from 'vitest'
import { leftLines, movesText } from './leftLines'
import type { MatchedGame } from './match'

const left = (colour: 'white' | 'black', key: string, moves: string[], played: string, expected: string[]): MatchedGame =>
  ({
    summary: { userColor: colour, result: 'win', sanPlies: [] },
    outcome: { kind: 'userLeft', openingId: 'vienna', ply: moves.length + 1, positionKey: key, fen: '', moves, played, expected },
  }) as unknown as MatchedGame

describe('leftLines', () => {
  it('groups by position and played move, counts, and sorts by times then line', () => {
    const rows = leftLines([
      left('white', 'k1', ['e4', 'e5'], 'Nf3', ['Nc3']),
      left('white', 'k2', ['d4'], 'c4', ['e4']),
      left('white', 'k1', ['e4', 'e5'], 'Nf3', ['Nc3']),
      left('white', 'k1', ['e4', 'e5'], 'Bc4', ['Nc3']),
      { summary: { userColor: 'white', result: 'win', sanPlies: [] }, outcome: { kind: 'inBook', openingId: 'vienna', plies: 3 } } as unknown as MatchedGame,
    ])
    expect(rows.map((r) => [r.played, r.times])).toEqual([['Nf3', 2], ['c4', 1], ['Bc4', 1]])
  })

  it('writes moves with numbers', () => {
    expect(movesText(['e4', 'e5', 'Nf3'])).toBe('1.e4 e5 2.Nf3')
    expect(movesText([])).toBe('the starting position')
  })
})
