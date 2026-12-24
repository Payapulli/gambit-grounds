/**
 * Board-fact detectors: what a move DOES, checked on the board with chess.js
 * (T-207). Each detector looks at the position before and after one move
 * and reports a structured fact; nothing here is opening theory or a
 * positional judgement. Detection is conservative: when a pattern is not
 * certain it is not reported (a missed fact is acceptable, a false one is
 * not). The text for each fact lives in src/coach/templates.ts.
 *
 * Terms (as computed here, not as theory):
 * - develops: a knight or bishop leaves its starting square.
 * - centre: the squares d4, e4, d5, e5. "Attacks" a centre square = the moved
 *   piece now attacks it (and did not from its old square), and it is empty
 *   or holds an opponent piece.
 * - attacks / defends: chess.js `attackers()` from the moved piece's new
 *   square, counting only targets it did not already attack before moving.
 *   A defended piece is reported only when the opponent attacks it.
 *   "Undefended" = no piece of the owner attacks the target's square.
 * - opens a line: a friendly bishop, rook or queen (not the moved piece) now
 *   sees past the square the moved piece left, and the moved piece did not
 *   stay on that line.
 * - threat: check, or a capture the mover could make next move (if it were
 *   its turn again) that wins a piece in the sense of facts.ts
 *   `winnableCaptures` (undefended, or taken by a lower-value piece) and was
 *   not available before the move.
 * - pawn break: a non-capturing pawn move after which that pawn attacks an
 *   opponent pawn.
 */
import { Chess } from 'chess.js'
import type { Color, Move, PieceSymbol, Square } from 'chess.js'
import { PIECE_VALUE, winnableCaptures } from './facts'
import type { OpenedLine, PieceOn, Target } from './templates'

export type DetectorFact =
  | { kind: 'checkmate' }
  | { kind: 'check' }
  | { kind: 'castles'; side: 'kingside' | 'queenside' }
  | { kind: 'recaptures'; piece: PieceSymbol; square: Square }
  | { kind: 'captures'; piece: PieceSymbol; square: Square; enPassant: boolean }
  | { kind: 'threat'; piece: PieceSymbol; square: Square; undefended: boolean; captureSan: string }
  | { kind: 'pawn-break'; targets: Square[] }
  | { kind: 'develops'; piece: PieceSymbol; square: Square }
  | { kind: 'attacks'; targets: Target[] }
  | { kind: 'defends'; targets: PieceOn[] }
  | { kind: 'centre'; occupies: Square | null; attacks: Square[] }
  | { kind: 'opens-line'; lines: OpenedLine[] }

export type DetectorId = DetectorFact['kind']

/**
 * Detector order = priority when one fact is chosen as the move's main
 * reason (the first fact in this order that fired).
 */
export const DETECTOR_PRIORITY: readonly DetectorId[] = [
  'checkmate',
  'castles',
  'recaptures',
  'captures',
  'check',
  'threat',
  'pawn-break',
  'develops',
  'attacks',
  'defends',
  'centre',
  'opens-line',
]

/** The opponent's previous move, needed only to tell a recapture from a capture. */
export interface PreviousMove {
  to: string
  captured?: string | null
}

export const CENTRE: readonly Square[] = ['d4', 'e4', 'd5', 'e5']

const HOME: Record<Color, Partial<Record<PieceSymbol, readonly Square[]>>> = {
  w: { n: ['b1', 'g1'], b: ['c1', 'f1'] },
  b: { n: ['b8', 'g8'], b: ['c8', 'f8'] },
}

const FILES = 'abcdefgh'
const MAX_TARGETS = 2
const MAX_LINES = 2

function opposite(c: Color): Color {
  return c === 'w' ? 'b' : 'w'
}

function coords(s: Square): [number, number] {
  return [FILES.indexOf(s[0]), Number(s[1]) - 1]
}

function squareAt(x: number, y: number): Square | null {
  if (x < 0 || x > 7 || y < 0 || y > 7) return null
  return `${FILES[x]}${y + 1}` as Square
}

function allSquares(): Square[] {
  const out: Square[] = []
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) out.push(squareAt(x, y)!)
  return out
}
const SQUARES = allSquares()

/** Context shared by the detectors. */
interface Ctx {
  before: Chess
  after: Chess
  move: Move
  mover: Color
  opp: Color
  previous?: PreviousMove
}

/** True when the piece standing on `from` in `before` attacked `sq`. */
function attackedFrom(c: Chess, sq: Square, color: Color, from: Square): boolean {
  return c.attackers(sq, color).includes(from)
}

function isCastle(m: Move): boolean {
  return m.isKingsideCastle() || m.isQueensideCastle()
}

// ---- individual detectors (exported for unit tests) -------------------------

export function detectCheck(ctx: Ctx): DetectorFact[] {
  if (ctx.after.isCheckmate()) return [{ kind: 'checkmate' }]
  if (ctx.after.inCheck()) return [{ kind: 'check' }]
  return []
}

export function detectCastles(ctx: Ctx): DetectorFact[] {
  if (ctx.move.isKingsideCastle()) return [{ kind: 'castles', side: 'kingside' }]
  if (ctx.move.isQueensideCastle()) return [{ kind: 'castles', side: 'queenside' }]
  return []
}

export function detectCapture(ctx: Ctx): DetectorFact[] {
  const { move, previous } = ctx
  if (!move.captured) return []
  const enPassant = move.isEnPassant()
  if (!enPassant && previous && previous.captured && previous.to === move.to) {
    return [{ kind: 'recaptures', piece: move.captured, square: move.to }]
  }
  return [{ kind: 'captures', piece: move.captured, square: move.to, enPassant }]
}

/** FEN of `fen` with the other side to move (en passant cleared); null if that is not a legal position. */
function withOtherSideToMove(fen: string): Chess | null {
  const parts = fen.split(' ')
  parts[1] = parts[1] === 'w' ? 'b' : 'w'
  parts[3] = '-'
  try {
    // Callers only use this when the side that did not move is not in check,
    // so the swapped position is legal.
    return new Chess(parts.join(' '))
  } catch {
    return null
  }
}

export function detectThreat(ctx: Ctx): DetectorFact[] {
  if (ctx.after.inCheck()) return [] // check is reported by detectCheck
  const again = withOtherSideToMove(ctx.after.fen())
  if (!again) return []
  const before = new Set(winnableCaptures(ctx.before.fen()).map((w) => `${w.piece}@${w.square}`))
  const fresh = winnableCaptures(again.fen()).filter((w) => !before.has(`${w.piece}@${w.square}`))
  if (fresh.length === 0) return []
  const w = fresh[0] // highest value first
  return [{ kind: 'threat', piece: w.piece, square: w.square, undefended: w.undefended, captureSan: w.captureSan }]
}

export function detectPawnBreak(ctx: Ctx): DetectorFact[] {
  const { move, after, opp } = ctx
  if (move.piece !== 'p' || move.captured || move.promotion) return []
  const [x, y] = coords(move.to)
  const dy = ctx.mover === 'w' ? 1 : -1
  const targets: Square[] = []
  for (const dx of [-1, 1]) {
    const s = squareAt(x + dx, y + dy)
    if (!s) continue
    const p = after.get(s)
    if (p && p.color === opp && p.type === 'p') targets.push(s)
  }
  return targets.length > 0 ? [{ kind: 'pawn-break', targets: targets.sort() }] : []
}

export function detectDevelops(ctx: Ctx): DetectorFact[] {
  const { move, mover } = ctx
  const homes = HOME[mover][move.piece]
  if (!homes || !homes.includes(move.from)) return []
  return [{ kind: 'develops', piece: move.piece, square: move.to }]
}

/** Opponent pieces (not the king) the moved piece newly attacks from its new square. */
export function detectAttacks(ctx: Ctx): DetectorFact[] {
  const { move, before, after, mover, opp } = ctx
  if (move.piece === 'k' || isCastle(move)) return []
  const targets: Target[] = []
  for (const s of SQUARES) {
    const p = after.get(s)
    if (!p || p.color !== opp || p.type === 'k') continue
    if (move.piece === 'p' && p.type === 'p') continue // pawn against pawn: detectPawnBreak
    if (!attackedFrom(after, s, mover, move.to)) continue
    if (attackedFrom(before, s, mover, move.from)) continue
    targets.push({ piece: p.type, square: s, undefended: after.attackers(s, opp).length === 0 })
  }
  if (targets.length === 0) return []
  targets.sort((a, b) => PIECE_VALUE[b.piece] - PIECE_VALUE[a.piece] || a.square.localeCompare(b.square))
  return [{ kind: 'attacks', targets: targets.slice(0, MAX_TARGETS) }]
}

/** Friendly pieces under attack that the moved piece newly defends. */
export function detectDefends(ctx: Ctx): DetectorFact[] {
  const { move, before, after, mover, opp } = ctx
  if (move.piece === 'k' || isCastle(move)) return []
  const targets: PieceOn[] = []
  for (const s of SQUARES) {
    if (s === move.to) continue
    const p = after.get(s)
    if (!p || p.color !== mover || p.type === 'k') continue
    if (after.attackers(s, opp).length === 0) continue
    if (!attackedFrom(after, s, mover, move.to)) continue
    if (attackedFrom(before, s, mover, move.from)) continue
    targets.push({ piece: p.type, square: s })
  }
  if (targets.length === 0) return []
  targets.sort((a, b) => PIECE_VALUE[b.piece] - PIECE_VALUE[a.piece] || a.square.localeCompare(b.square))
  return [{ kind: 'defends', targets: targets.slice(0, MAX_TARGETS) }]
}

export function detectCentre(ctx: Ctx): DetectorFact[] {
  const { move, before, after, mover } = ctx
  if (move.piece === 'k' || isCastle(move)) return []
  const occupies = CENTRE.includes(move.to) ? move.to : null
  const attacks = CENTRE.filter((s) => {
    if (s === move.to) return false
    const p = after.get(s)
    if (p && p.color === mover) return false
    return attackedFrom(after, s, mover, move.to) && !attackedFrom(before, s, mover, move.from)
  })
  if (!occupies && attacks.length === 0) return []
  return [{ kind: 'centre', occupies, attacks }]
}

const LINE_PIECES: Record<'b' | 'r' | 'q', ReadonlyArray<'diagonal' | 'straight'>> = {
  b: ['diagonal'],
  r: ['straight'],
  q: ['diagonal', 'straight'],
}

/** Friendly bishops, rooks and queens whose line now runs past the square the moved piece left. */
export function detectOpensLine(ctx: Ctx): DetectorFact[] {
  const { move, after, mover } = ctx
  if (isCastle(move)) return []
  const [fx, fy] = coords(move.from)
  const [tx, ty] = coords(move.to)
  const lines: OpenedLine[] = []
  for (const s of SQUARES) {
    if (s === move.to) continue
    const p = after.get(s)
    if (!p || p.color !== mover || (p.type !== 'b' && p.type !== 'r' && p.type !== 'q')) continue
    const [sx, sy] = coords(s)
    const dx = fx - sx
    const dy = fy - sy
    const diagonal = dx !== 0 && Math.abs(dx) === Math.abs(dy)
    const straight = (dx === 0) !== (dy === 0)
    if (!(diagonal && LINE_PIECES[p.type].includes('diagonal')) && !(straight && LINE_PIECES[p.type].includes('straight'))) continue
    const ux = Math.sign(dx)
    const uy = Math.sign(dy)
    // The moved piece must have left this line.
    const tdx = tx - sx
    const tdy = ty - sy
    if (tdx * uy === tdy * ux && Math.sign(tdx) === ux && Math.sign(tdy) === uy) continue
    // Every square from the piece up to and including `from` is now empty.
    let x = sx + ux
    let y = sy + uy
    let clear = true
    while (x !== fx + ux || y !== fy + uy) {
      if (after.get(squareAt(x, y)!)) {
        clear = false
        break
      }
      x += ux
      y += uy
    }
    // At least one square beyond `from` is now seen (empty, or the first piece).
    if (!clear || squareAt(fx + ux, fy + uy) === null) continue
    lines.push({ piece: p.type, square: s, line: diagonal ? 'diagonal' : dx === 0 ? 'file' : 'rank' })
  }
  if (lines.length === 0) return []
  lines.sort((a, b) => PIECE_VALUE[a.piece] - PIECE_VALUE[b.piece] || a.square.localeCompare(b.square))
  return [{ kind: 'opens-line', lines: lines.slice(0, MAX_LINES) }]
}

const DETECTORS: ReadonlyArray<(ctx: Ctx) => DetectorFact[]> = [
  detectCheck,
  detectCastles,
  detectCapture,
  detectThreat,
  detectPawnBreak,
  detectDevelops,
  detectAttacks,
  detectDefends,
  detectCentre,
  detectOpensLine,
]

/**
 * All detector facts for one move, in `DETECTOR_PRIORITY` order. `move` is
 * any move chess.js accepts in `fenBefore`; throws on an illegal move.
 */
export function detectMoveFacts(
  fenBefore: string,
  move: string | { from: string; to: string; promotion?: string },
  previous?: PreviousMove,
): DetectorFact[] {
  const before = new Chess(fenBefore)
  const played = new Chess(fenBefore).move(move)
  const after = new Chess(played.after)
  const mover = before.turn()
  const ctx: Ctx = { before, after, move: played, mover, opp: opposite(mover), previous }
  const facts = DETECTORS.flatMap((d) => d(ctx))
  return facts.sort((a, b) => DETECTOR_PRIORITY.indexOf(a.kind) - DETECTOR_PRIORITY.indexOf(b.kind))
}
