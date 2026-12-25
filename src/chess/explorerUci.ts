/**
 * Lichess explorer UCI -> chess.js UCI (T-420).
 *
 * The Lichess explorer writes castling as king-takes-rook (e1h1, e1a1, e8h8,
 * e8a8); chess.js wants the king's destination (e1g1, e1c1, e8g8, e8c8). The
 * translation applies ONLY when the piece on the from-square is that side's
 * king on its start square: e1h1 by a rook standing on e1 is a rook move and
 * stays e1h1. Every other move is returned unchanged.
 */

const CASTLING: Readonly<Record<string, { to: string; king: 'K' | 'k' }>> = {
  e1h1: { to: 'e1g1', king: 'K' },
  e1a1: { to: 'e1c1', king: 'K' },
  e8h8: { to: 'e8g8', king: 'k' },
  e8a8: { to: 'e8c8', king: 'k' },
}

/** The FEN piece letter on `square` (e.g. 'K', 'r'), or null when empty. */
export function pieceOnFenSquare(fen: string, square: string): string | null {
  const file = square.charCodeAt(0) - 97
  const rank = Number(square[1])
  const rows = fen.trim().split(/\s+/)[0].split('/')
  const row = rows[8 - rank]
  if (row === undefined || file < 0 || file > 7) return null
  let f = 0
  for (const ch of row) {
    if (ch >= '1' && ch <= '8') {
      f += Number(ch)
      if (f > file) return null
    } else {
      if (f === file) return ch
      f++
    }
  }
  return null
}

/**
 * The chess.js UCI for an explorer UCI `raw` played in `position` (a FEN, or
 * anything with `fen()`, such as a chess.js instance; read only when `raw` is
 * one of the four king-takes-rook strings).
 */
export function explorerUciToStandard(position: string | { fen(): string }, raw: string): string {
  const c = Object.prototype.hasOwnProperty.call(CASTLING, raw) ? CASTLING[raw] : undefined
  if (!c) return raw
  const fen = typeof position === 'string' ? position : position.fen()
  return pieceOnFenSquare(fen, raw.slice(0, 2)) === c.king ? c.to : raw
}
