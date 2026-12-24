/**
 * Pure pairing of a SAN history into move-list rows (T-221). No React, no DOM.
 */
import type { Color } from '../chess/game'
import type { MoveClass } from '../coach/classify'

export interface ListMove {
  /** 1-based ply within the history (the first listed half-move is ply 1). */
  ply: number
  san: string
  /** Quality label, or null when the move has none (not yet evaluated, opponent's move, ...). */
  label: MoveClass | null
}

export interface MoveRow {
  moveNumber: number
  white: ListMove | null
  black: ListMove | null
}

/**
 * Group SAN moves into {moveNumber, white, black} rows. `firstColor` is the side
 * that played ply 1 (Black when a game starts with Black to move: the first row
 * then has an empty White cell). `labelAt` supplies the quality label per ply.
 */
export function buildMoveRows(
  sans: readonly string[],
  labelAt: (ply: number) => MoveClass | null = () => null,
  firstColor: Color = 'w',
  firstMoveNumber = 1,
): MoveRow[] {
  const rows: MoveRow[] = []
  // Offset so that White always lands on an even slot.
  const offset = firstColor === 'w' ? 0 : 1
  sans.forEach((san, i) => {
    const ply = i + 1
    const slot = i + offset
    const move: ListMove = { ply, san, label: labelAt(ply) }
    if (slot % 2 === 0) {
      rows.push({ moveNumber: firstMoveNumber + slot / 2, white: move, black: null })
    } else if (rows.length > 0) {
      rows[rows.length - 1].black = move
    } else {
      rows.push({ moveNumber: firstMoveNumber, white: null, black: move })
    }
  })
  return rows
}
