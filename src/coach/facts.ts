/**
 * Verified board facts used by move explanations. Every fact is computed
 * with chess.js from a concrete position; nothing is guessed. Detection is
 * deliberately conservative: when in doubt a fact is not reported (a missed
 * fact is acceptable, a false one is not).
 *
 * Piece values for the "lower-value attacker" test are the conventional
 * 1/3/3/5/9 (pawn/knight/bishop/rook/queen); the king never counts as a
 * lower-value attacker.
 */
import { Chess } from 'chess.js'
import type { Color, Move, PieceSymbol, Square } from 'chess.js'

export const PIECE_VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: Infinity }

export const PIECE_NAME: Record<PieceSymbol, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
}

export interface WinnableCapture {
  /** Square of the piece that can be taken. */
  square: Square
  piece: PieceSymbol
  /** Colour of the piece that can be taken. */
  owner: Color
  /** A legal capture of it (SAN), chosen as the cheapest capturer. */
  captureSan: string
  capturer: PieceSymbol
  /**
   * True when, after every legal capture on the square, no piece of the
   * owner attacks the square (so it cannot be recaptured).
   */
  undefended: boolean
  /** True when some legal capture uses a strictly lower-value piece. */
  lowerValueAttacker: boolean
}

function opposite(c: Color): Color {
  return c === 'w' ? 'b' : 'w'
}

/**
 * Pieces of the side NOT to move in `fen` that the side to move can legally
 * capture and that are either undefended or attacked by a lower-value piece.
 * En passant is ignored (conservative). Sorted by piece value, highest first.
 */
export function winnableCaptures(fen: string): WinnableCapture[] {
  const chess = new Chess(fen)
  const owner = opposite(chess.turn())
  const bySquare = new Map<Square, Move[]>()
  for (const m of chess.moves({ verbose: true })) {
    if (!m.captured || m.isEnPassant()) continue
    const list = bySquare.get(m.to) ?? []
    list.push(m)
    bySquare.set(m.to, list)
  }
  const out: WinnableCapture[] = []
  for (const [square, moves] of bySquare) {
    const target = chess.get(square)
    if (!target || target.color !== owner || target.type === 'k') continue
    const undefended = moves.every((m) => {
      const after = new Chess(m.after)
      return after.attackers(square, owner).length === 0
    })
    const lower = moves.filter((m) => PIECE_VALUE[m.piece] < PIECE_VALUE[target.type])
    if (!undefended && lower.length === 0) continue
    const pool = lower.length > 0 ? lower : moves
    const cheapest = [...pool].sort((a, b) => PIECE_VALUE[a.piece] - PIECE_VALUE[b.piece])[0]
    out.push({
      square,
      piece: target.type,
      owner,
      captureSan: cheapest.san,
      capturer: cheapest.piece,
      undefended,
      lowerValueAttacker: lower.length > 0,
    })
  }
  return out.sort((a, b) => PIECE_VALUE[b.piece] - PIECE_VALUE[a.piece])
}

/**
 * Pieces of `side` left hanging in `fen` (the other side must be to move):
 * pieces the opponent can legally capture that are undefended or attacked by
 * a lower-value piece. Empty when it is `side`'s turn.
 */
export function hangingPieces(fen: string, side: Color): WinnableCapture[] {
  if (new Chess(fen).turn() === side) return []
  return winnableCaptures(fen)
}

/** Legal moves (SAN) that give checkmate immediately for the side to move. */
export function mateInOneMoves(fen: string): string[] {
  const chess = new Chess(fen)
  const out: string[] = []
  for (const m of chess.moves({ verbose: true })) {
    if (new Chess(m.after).isCheckmate()) out.push(m.san)
  }
  return out
}
