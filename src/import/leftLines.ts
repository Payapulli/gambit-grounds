/**
 * "Where you left your lines" (T-507): imported games where YOUR move left the
 * repertoire (outcome userLeft), grouped by position and the move you played.
 * Pure; sorted by times desc, then SAN line, then played move (code-unit order).
 */
import type { Colour } from '../repertoire/types'
import type { MatchedGame, MatchOpeningId } from './match'

export interface LeftLine {
  /** `${colour} ${positionKey} ${played}` */
  id: string
  userColour: Colour
  openingId: MatchOpeningId
  /** SAN moves from the initial position to the position BEFORE your move. */
  moves: string[]
  played: string
  expected: string[]
  times: number
}

export function leftLines(results: readonly MatchedGame[]): LeftLine[] {
  const byId = new Map<string, LeftLine>()
  for (const { summary, outcome } of results) {
    if (outcome.kind !== 'userLeft') continue
    const id = `${summary.userColor} ${outcome.positionKey} ${outcome.played}`
    const existing = byId.get(id)
    if (existing) existing.times++
    else {
      byId.set(id, {
        id,
        userColour: summary.userColor,
        openingId: outcome.openingId,
        moves: outcome.moves,
        played: outcome.played,
        expected: outcome.expected,
        times: 1,
      })
    }
  }
  const text = (l: LeftLine) => l.moves.join(' ')
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
  return [...byId.values()].sort((a, b) => b.times - a.times || cmp(text(a), text(b)) || cmp(a.played, b.played) || cmp(a.userColour, b.userColour))
}

/** "1.e4 e5 2.Nf3" style text for a SAN list. */
export function movesText(moves: readonly string[]): string {
  if (moves.length === 0) return 'the starting position'
  return moves.map((m, i) => (i % 2 === 0 ? `${i / 2 + 1}.${m}` : m)).join(' ')
}
