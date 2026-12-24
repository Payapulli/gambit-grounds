/**
 * Pure helpers for the board UI (no React, no DOM), so they can be unit tested.
 */
import type { Color, GameStatus, PieceSymbol, Square } from '../chess/game'

export interface BoardPiece {
  color: Color
  type: PieceSymbol
}

export const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const
export const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'] as const

const PIECE_NAMES: Record<PieceSymbol, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
}

/** Unicode chess glyphs. The solid (black) shapes are used for both colours and tinted by CSS. */
const GLYPHS: Record<PieceSymbol, string> = {
  k: '\u265A',
  q: '\u265B',
  r: '\u265C',
  b: '\u265D',
  n: '\u265E',
  p: '\u265F',
}

export function pieceGlyph(type: PieceSymbol): string {
  // U+FE0E forces text (not emoji) presentation for the pawn.
  return GLYPHS[type] + '\uFE0E'
}

export function pieceName(p: BoardPiece): string {
  return `${p.color === 'w' ? 'white' : 'black'} ${PIECE_NAMES[p.type]}`
}

/** Parse the piece-placement field of a FEN into a square -> piece map. */
export function parsePlacement(fen: string): Map<Square, BoardPiece> {
  const out = new Map<Square, BoardPiece>()
  const rows = fen.split(' ')[0].split('/')
  rows.forEach((row, r) => {
    let f = 0
    for (const ch of row) {
      if (/[1-8]/.test(ch)) {
        f += Number(ch)
      } else {
        const color: Color = ch === ch.toUpperCase() ? 'w' : 'b'
        out.set(`${FILES[f]}${RANKS[r]}` as Square, { color, type: ch.toLowerCase() as PieceSymbol })
        f += 1
      }
    }
  })
  return out
}

/** Square of `color`'s king, or null if there is none. */
export function kingSquare(placement: Map<Square, BoardPiece>, color: Color): Square | null {
  for (const [sq, p] of placement) if (p.type === 'k' && p.color === color) return sq
  return null
}

/** The 64 squares in display order (top-left first) for the given bottom colour. */
export function displaySquares(bottom: Color): Square[] {
  const ranks = bottom === 'w' ? [...RANKS] : [...RANKS].reverse()
  const files = bottom === 'w' ? [...FILES] : [...FILES].reverse()
  const out: Square[] = []
  for (const r of ranks) for (const f of files) out.push(`${f}${r}` as Square)
  return out
}

/** Map a point to a square given the board's bounding box; null if outside. */
export function squareFromPoint(
  x: number,
  y: number,
  rect: { left: number; top: number; width: number; height: number },
  bottom: Color,
): Square | null {
  const col = Math.floor(((x - rect.left) / rect.width) * 8)
  const row = Math.floor(((y - rect.top) / rect.height) * 8)
  if (col < 0 || col > 7 || row < 0 || row > 7) return null
  return displaySquares(bottom)[row * 8 + col]
}

export function isLightSquare(sq: Square): boolean {
  const f = sq.charCodeAt(0) - 97
  const r = Number(sq[1]) - 1
  return (f + r) % 2 === 1
}

export interface MovePair {
  number: number
  white?: { ply: number; san: string }
  black?: { ply: number; san: string }
}

/** Group a SAN list (starting from the standard position, White first) into numbered pairs. */
export function movePairs(sans: string[]): MovePair[] {
  const rows: MovePair[] = []
  sans.forEach((san, i) => {
    const ply = i + 1
    const n = Math.ceil(ply / 2)
    if (ply % 2 === 1) rows.push({ number: n, white: { ply, san } })
    else rows[rows.length - 1].black = { ply, san }
  })
  return rows
}

const REASON_TEXT: Record<string, string> = {
  checkmate: 'checkmate',
  resignation: 'resignation',
  stalemate: 'stalemate',
  threefold: 'threefold repetition',
  'fifty-move': 'the fifty-move rule',
  'insufficient-material': 'insufficient material',
}

/** Banner text for a finished game; null while the game is on. */
export function describeResult(
  status: GameStatus,
): { result: string; reason: string; headline: string } | null {
  if (!status.over) return null
  const reason = REASON_TEXT[status.reason]
  if (status.winner === null) {
    return { result: '1/2-1/2', reason, headline: `Draw by ${reason}` }
  }
  const side = status.winner === 'w' ? 'White' : 'Black'
  return {
    result: status.winner === 'w' ? '1-0' : '0-1',
    reason,
    headline: `${side} wins by ${reason}`,
  }
}
