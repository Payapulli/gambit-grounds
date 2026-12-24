/**
 * Pure game-state module (no React). Wraps chess.js for rules and move
 * generation, and adds: a ply cursor (jump to any earlier ply), undo with
 * truncation of future moves, captured pieces, resignation, and a single
 * game-end status with a reason.
 *
 * Model: a starting FEN plus a list of played moves. `ply` is how many of
 * those moves are currently applied (0 = starting position). Playing a move
 * while viewing an earlier ply discards the moves after that ply.
 *
 * Rules for the UI (T-103 onward):
 * - "Game over" is evaluated at the current ply only. After checkmate or
 *   resignation the user can jump back and play a new move, which discards
 *   the ending (like analysis mode). Lock the board in the UI if that is not
 *   wanted.
 * - Resigning while viewing an earlier ply discards the later moves.
 * - Undo after a resignation (at the final ply) takes back only the
 *   resignation; any undo that truncates history also clears it.
 * - A pawn move to the last rank needs `promotion`; without it chess.js
 *   rejects the move and `move()` returns null (the UI shows a picker).
 * - A promoted piece that is later captured is reported as its promoted type
 *   (e.g. 'q'), not as 'p'.
 * - Threefold repetition and the fifty-move rule end the game automatically
 *   (Lichess/Chess.com behaviour; under FIDE they must be claimed). See
 *   docs/DECISIONS.md.
 */
import { Chess, DEFAULT_POSITION } from 'chess.js'
import type { Color, Move, PieceSymbol, Square } from 'chess.js'

export type { Color, PieceSymbol, Square }

export const START_FEN: string = DEFAULT_POSITION

export type PromotionPiece = 'q' | 'r' | 'b' | 'n'

export interface MoveInput {
  from: string
  to: string
  promotion?: PromotionPiece
}

/** A played move, as recorded in the game history. */
export interface MoveRecord {
  color: Color
  piece: PieceSymbol
  from: Square
  to: Square
  san: string
  lan: string
  /** Piece type captured by this move (en passant reports 'p'). */
  captured?: PieceSymbol
  promotion?: PieceSymbol
  /** chess.js flags: n, b (double push), e (en passant), c, p, k, q. */
  flags: string
  before: string
  after: string
}

/** A legal move from a square in the current position. */
export interface LegalMove {
  from: Square
  to: Square
  san: string
  promotion?: PieceSymbol
  captured?: PieceSymbol
  flags: string
}

export type GameEndReason =
  | 'checkmate'
  | 'stalemate'
  | 'threefold'
  | 'fifty-move'
  | 'insufficient-material'
  | 'resignation'

export type GameStatus =
  | { over: false }
  | { over: true; reason: GameEndReason; winner: Color | null }

/** Captured pieces, keyed by the side that made the capture. */
export interface CapturedPieces {
  /** Black pieces captured by White. */
  w: PieceSymbol[]
  /** White pieces captured by Black. */
  b: PieceSymbol[]
}

const SQUARE_RE = /^[a-h][1-8]$/

function isSquare(s: string): s is Square {
  return SQUARE_RE.test(s)
}

function opposite(c: Color): Color {
  return c === 'w' ? 'b' : 'w'
}

function toRecord(m: Move): MoveRecord {
  const rec: MoveRecord = {
    color: m.color,
    piece: m.piece,
    from: m.from,
    to: m.to,
    san: m.san,
    lan: m.lan,
    flags: m.flags,
    before: m.before,
    after: m.after,
  }
  if (m.captured) rec.captured = m.captured
  if (m.promotion) rec.promotion = m.promotion
  return rec
}

export class Game {
  readonly startFen: string
  private played: MoveRecord[] = []
  private cursor = 0
  private chess: Chess
  /** Side that resigned; only meaningful at the final ply. */
  private resignedBy: Color | null = null

  constructor(startFen: string = START_FEN) {
    // chess.js validates the FEN and throws on invalid input.
    this.chess = new Chess(startFen)
    this.startFen = this.chess.fen()
  }

  /** Number of moves currently applied (0 = starting position). */
  get ply(): number {
    return this.cursor
  }

  /** Total number of moves in the history, including any after the cursor. */
  get length(): number {
    return this.played.length
  }

  fen(): string {
    return this.chess.fen()
  }

  turn(): Color {
    return this.chess.turn()
  }

  inCheck(): boolean {
    return this.chess.inCheck()
  }

  /** SAN of every move in the history (including moves after the cursor). */
  sanHistory(): string[] {
    return this.played.map((m) => m.san)
  }

  /** Full move records (copies) for the whole history. */
  moves(): MoveRecord[] {
    return this.played.map((m) => ({ ...m }))
  }

  /** Legal moves from `square` in the current position; [] if the game is over. */
  legalMoves(square: string): LegalMove[] {
    if (!isSquare(square) || this.status().over) return []
    return this.chess.moves({ square, verbose: true }).map((m) => {
      const lm: LegalMove = { from: m.from, to: m.to, san: m.san, flags: m.flags }
      if (m.promotion) lm.promotion = m.promotion
      if (m.captured) lm.captured = m.captured
      return lm
    })
  }

  /**
   * Play a move at the current ply. Accepts {from, to, promotion} or a SAN
   * string. Returns the recorded move, or null if illegal or the game is over.
   * Any moves after the current ply are discarded.
   */
  move(input: MoveInput | string): MoveRecord | null {
    if (this.status().over) return null
    let result: Move
    try {
      result =
        typeof input === 'string'
          ? this.chess.move(input)
          : this.chess.move({ from: input.from, to: input.to, promotion: input.promotion })
    } catch {
      return null
    }
    const rec = toRecord(result)
    this.played = this.played.slice(0, this.cursor)
    this.played.push(rec)
    this.cursor = this.played.length
    this.resignedBy = null
    return { ...rec }
  }

  /** An independent copy of the whole game with its cursor at the final ply (the live position). */
  latest(): Game {
    const g = new Game(this.startFen)
    for (const m of this.played) {
      g.move({ from: m.from, to: m.to, promotion: m.promotion as PromotionPiece | undefined })
    }
    g.resignedBy = this.resignedBy
    return g
  }

  /**
   * Play a move at the END of the history, whatever the cursor shows. If the
   * cursor was at the final ply it follows the new move; otherwise the viewed
   * position is unchanged. Returns null if illegal or the game is over.
   */
  appendMove(input: MoveInput | string): MoveRecord | null {
    const follow = this.cursor === this.played.length
    const live = this.latest()
    const rec = live.move(input)
    if (!rec) return null
    const keep = this.cursor
    this.played = live.played
    this.resignedBy = null
    this.rebuild(follow ? this.played.length : keep)
    return { ...rec }
  }

  /**
   * Take back the move before the cursor and discard it and everything after.
   * If the game ended by resignation, undo takes back only the resignation.
   * Returns false when there is nothing to undo.
   */
  undo(): boolean {
    if (this.resignedBy !== null && this.cursor === this.played.length) {
      this.resignedBy = null
      return true
    }
    if (this.cursor === 0) return false
    this.played = this.played.slice(0, this.cursor - 1)
    // Truncating history discards any resignation recorded at the old end.
    this.resignedBy = null
    this.rebuild(this.played.length)
    return true
  }

  /** Move the cursor to `ply` (0..length) without discarding history. */
  jumpTo(ply: number): void {
    if (!Number.isInteger(ply) || ply < 0 || ply > this.played.length) {
      throw new RangeError(`ply ${ply} out of range 0..${this.played.length}`)
    }
    this.rebuild(ply)
  }

  /**
   * Resign on behalf of `color`. Discards any moves after the cursor.
   * Returns false if the game is already over.
   */
  resign(color: Color): boolean {
    if (this.status().over) return false
    this.played = this.played.slice(0, this.cursor)
    this.resignedBy = color
    return true
  }

  /** Pieces captured up to the current ply, keyed by the capturing side. */
  captured(): CapturedPieces {
    const out: CapturedPieces = { w: [], b: [] }
    for (const m of this.played.slice(0, this.cursor)) {
      if (m.captured) out[m.color].push(m.captured)
    }
    return out
  }

  /** Halfmove clock from the current FEN (plies since last capture or pawn move). */
  halfmoveClock(): number {
    return Number(this.chess.fen().split(' ')[4])
  }

  /**
   * Game status at the current ply. Checkmate takes precedence over the
   * draw conditions (a mate delivered on the 100th halfmove is a mate).
   * Threefold and fifty-move are treated as ending the game automatically.
   */
  status(): GameStatus {
    const c = this.chess
    if (c.isCheckmate()) return { over: true, reason: 'checkmate', winner: opposite(c.turn()) }
    if (this.resignedBy !== null && this.cursor === this.played.length) {
      return { over: true, reason: 'resignation', winner: opposite(this.resignedBy) }
    }
    if (c.isStalemate()) return { over: true, reason: 'stalemate', winner: null }
    if (c.isInsufficientMaterial()) {
      return { over: true, reason: 'insufficient-material', winner: null }
    }
    if (c.isThreefoldRepetition()) return { over: true, reason: 'threefold', winner: null }
    if (this.halfmoveClock() >= 100) return { over: true, reason: 'fifty-move', winner: null }
    return { over: false }
  }

  /** Replay from the start FEN so chess.js repetition history matches `ply`. */
  private rebuild(ply: number): void {
    const c = new Chess(this.startFen)
    for (const m of this.played.slice(0, ply)) {
      c.move({ from: m.from, to: m.to, promotion: m.promotion })
    }
    this.chess = c
    this.cursor = ply
  }
}
