/**
 * Coach-grade board detectors (T-305). Pure functions over a FEN, built on
 * chess.js; they are the verifiers behind the coach-note claim kinds (M3
 * brief, D45). Nothing here is opening theory or a judgement: each function
 * reports what the board shows. Detection is conservative (a missed fact is
 * acceptable, a false one is not). Existing src/coach/detectors.ts is
 * untouched; this module only adds new functions.
 *
 * Terms (as computed here):
 * - attacks(piece, from, target): the piece of type `piece` standing on `from`
 *   is one of chess.js `attackers(target, colour)`. This is the board meaning
 *   of "attacks": a pinned piece still attacks; x-rays through another piece
 *   do not count.
 * - defends: attacks a square that holds a piece of the same colour.
 * - defenders(square): the owner's pieces that defend the piece on `square`.
 * - only-defender: exactly one defender.
 * - pin: a bishop, rook or queen, along one of its own lines, sees first an
 *   opponent piece (the pinned piece) and directly behind it another opponent
 *   piece. Absolute when the piece behind is the king; relative when the piece
 *   behind is worth more than the pinned piece (values from facts.ts).
 * - hanging: a piece (not the king) attacked by the opponent and either not
 *   defended, or attacked by a piece of lower value.
 * - controls-square: the side has at least one attacker of the square.
 * - open file: no pawn of either colour; half-open for a side: no pawn of
 *   that side and at least one opponent pawn.
 * - pawn break: a legal non-capturing pawn move after which that pawn
 *   attacks an opponent pawn (same rule as detectors.ts detectPawnBreak).
 * - can-capture: a legal capture of the side to move.
 * - threatens-capture: after a legal move, the moved piece attacks an
 *   opponent piece (not the king) it did not attack from its old square, and
 *   that piece is undefended or worth more than the moved piece.
 * - castled: board shape only (king g1 + rook f1, or king c1 + rook d1; g8/f8,
 *   c8/d8 for Black); castling rights come from the FEN.
 * - development count: the side's knights and bishops on the board that are
 *   not on their starting squares.
 * - king safety: the up to three squares directly in front of the king (one
 *   rank towards the opponent, king file and the files next to it), which of
 *   them hold an own pawn, and those three files that have no own pawn
 *   (open or half-open).
 * - pressure on a square: attackers of one colour, defenders of the other.
 * - sharp: see SHARP_MIN_FORCING_MOVES / SHARP_MIN_GAP_CP (recorded in D45).
 */
import { Chess } from 'chess.js'
import type { Color, PieceSymbol, Square } from 'chess.js'
import type { Score } from '../engine/uci'
import { PIECE_VALUE } from './facts'
import { stmValue } from './topLines'

const FILES = 'abcdefgh'

function coords(s: Square): [number, number] {
  return [FILES.indexOf(s[0]), Number(s[1]) - 1]
}

function squareAt(x: number, y: number): Square | null {
  if (x < 0 || x > 7 || y < 0 || y > 7) return null
  return `${FILES[x]}${y + 1}` as Square
}

const SQUARES: Square[] = (() => {
  const out: Square[] = []
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) out.push(squareAt(x, y)!)
  return out
})()

function opposite(c: Color): Color {
  return c === 'w' ? 'b' : 'w'
}

function sorted(squares: Square[]): Square[] {
  return [...squares].sort()
}

/**
 * A board for `fen` with `color` to move, or null when that is not a legal
 * position (the other side would be in check). En passant is cleared when
 * the turn is swapped.
 */
function boardFor(fen: string, color: Color): Chess | null {
  const c = new Chess(fen)
  if (c.turn() === color) return c
  if (c.inCheck()) return null
  const parts = fen.split(' ')
  parts[1] = color
  parts[3] = '-'
  try {
    return new Chess(parts.join(' '))
  } catch {
    return null
  }
}

// ---- attacks / defends -------------------------------------------------------

/** The piece of type `piece` on `from` attacks `target`. */
export function attacks(fen: string, piece: PieceSymbol, from: Square, target: Square): boolean {
  const c = new Chess(fen)
  const p = c.get(from)
  if (!p || p.type !== piece || from === target) return false
  return c.attackers(target, p.color).includes(from)
}

/** The piece of type `piece` on `from` defends the own piece on `target`. */
export function defends(fen: string, piece: PieceSymbol, from: Square, target: Square): boolean {
  const c = new Chess(fen)
  const p = c.get(from)
  const t = c.get(target)
  if (!p || !t || p.type !== piece || p.color !== t.color || from === target) return false
  return c.attackers(target, p.color).includes(from)
}

/** Squares of the owner's pieces that defend the piece on `square` (empty square: []). */
export function defenders(fen: string, square: Square): Square[] {
  const c = new Chess(fen)
  const t = c.get(square)
  if (!t) return []
  return sorted(c.attackers(square, t.color))
}

/** The single defender of the piece on `square`, or null when it has none or more than one. */
export function onlyDefender(fen: string, square: Square): { piece: PieceSymbol; square: Square } | null {
  const d = defenders(fen, square)
  if (d.length !== 1) return null
  const p = new Chess(fen).get(d[0])!
  return { piece: p.type, square: d[0] }
}

/** Squares of `color`'s pieces that attack `square` (controls-square when non-empty). */
export function controllers(fen: string, square: Square, color: Color): Square[] {
  return sorted(new Chess(fen).attackers(square, color))
}

export function controlsSquare(fen: string, square: Square, color: Color): boolean {
  return controllers(fen, square, color).length > 0
}

// ---- pins ----------------------------------------------------------------------

export interface Pin {
  pinner: { piece: PieceSymbol; square: Square; color: Color }
  pinned: { piece: PieceSymbol; square: Square }
  behind: { piece: PieceSymbol; square: Square }
  absolute: boolean
}

const DIAGONALS: ReadonlyArray<[number, number]> = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
]
const STRAIGHTS: ReadonlyArray<[number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
]

/** Every absolute and relative pin on the board (both colours), sorted by pinner square. */
export function pins(fen: string): Pin[] {
  const c = new Chess(fen)
  const out: Pin[] = []
  for (const s of SQUARES) {
    const p = c.get(s)
    if (!p || (p.type !== 'b' && p.type !== 'r' && p.type !== 'q')) continue
    const dirs = p.type === 'b' ? DIAGONALS : p.type === 'r' ? STRAIGHTS : [...DIAGONALS, ...STRAIGHTS]
    const [sx, sy] = coords(s)
    for (const [dx, dy] of dirs) {
      const found: Array<{ piece: PieceSymbol; color: Color; square: Square }> = []
      let x = sx + dx
      let y = sy + dy
      while (found.length < 2) {
        const sq = squareAt(x, y)
        if (!sq) break
        const q = c.get(sq)
        if (q) found.push({ piece: q.type, color: q.color, square: sq })
        x += dx
        y += dy
      }
      if (found.length < 2) continue
      const [first, second] = found
      if (first.color === p.color || second.color === p.color) continue
      if (first.piece === 'k') continue
      const absolute = second.piece === 'k'
      if (!absolute && !(PIECE_VALUE[second.piece] > PIECE_VALUE[first.piece])) continue
      out.push({
        pinner: { piece: p.type, square: s, color: p.color },
        pinned: { piece: first.piece, square: first.square },
        behind: { piece: second.piece, square: second.square },
        absolute,
      })
    }
  }
  return out.sort((a, b) => a.pinner.square.localeCompare(b.pinner.square) || a.pinned.square.localeCompare(b.pinned.square))
}

// ---- hanging pieces ------------------------------------------------------------

export interface Hanging {
  piece: PieceSymbol
  square: Square
  undefended: boolean
  /** Squares of attackers worth less than the piece. */
  lowerValueAttackers: Square[]
}

/** `color`'s pieces (not the king) that are hanging, highest value first. */
export function hangingPieces(fen: string, color: Color): Hanging[] {
  const c = new Chess(fen)
  const opp = opposite(color)
  const out: Hanging[] = []
  for (const s of SQUARES) {
    const p = c.get(s)
    if (!p || p.color !== color || p.type === 'k') continue
    const attackers = c.attackers(s, opp)
    if (attackers.length === 0) continue
    const undefended = c.attackers(s, color).length === 0
    const lower = sorted(attackers.filter((a) => PIECE_VALUE[c.get(a)!.type] < PIECE_VALUE[p.type]))
    if (!undefended && lower.length === 0) continue
    out.push({ piece: p.type, square: s, undefended, lowerValueAttackers: lower })
  }
  return out.sort((a, b) => PIECE_VALUE[b.piece] - PIECE_VALUE[a.piece] || a.square.localeCompare(b.square))
}

// ---- files ---------------------------------------------------------------------

export type FileStatus = 'closed' | 'open' | 'half-open-white' | 'half-open-black'

/** 'open': no pawns; 'half-open-white': no white pawn, some black pawn (open for White's rooks); likewise black. */
export function fileStatus(fen: string, file: string): FileStatus {
  const c = new Chess(fen)
  let w = 0
  let b = 0
  for (let r = 1; r <= 8; r++) {
    const p = c.get(`${file}${r}` as Square)
    if (p && p.type === 'p') {
      if (p.color === 'w') w++
      else b++
    }
  }
  if (w === 0 && b === 0) return 'open'
  if (w === 0) return 'half-open-white'
  if (b === 0) return 'half-open-black'
  return 'closed'
}

export function openFiles(fen: string): string[] {
  return [...FILES].filter((f) => fileStatus(fen, f) === 'open')
}

/** Files with no pawn of `color` and at least one opponent pawn. */
export function halfOpenFiles(fen: string, color: Color): string[] {
  const want: FileStatus = color === 'w' ? 'half-open-white' : 'half-open-black'
  return [...FILES].filter((f) => fileStatus(fen, f) === want)
}

// ---- pawn breaks, captures, capture threats ------------------------------------

export interface PawnBreak {
  san: string
  from: Square
  to: Square
  targets: Square[]
}

/** Pawn breaks available to `color` (default: side to move); [] when `color` cannot be given the move. */
export function pawnBreaks(fen: string, color?: Color): PawnBreak[] {
  const side = color ?? new Chess(fen).turn()
  const c = boardFor(fen, side)
  if (!c) return []
  const dy = side === 'w' ? 1 : -1
  const out: PawnBreak[] = []
  for (const m of c.moves({ verbose: true })) {
    if (m.piece !== 'p' || m.captured || m.promotion) continue
    const [x, y] = coords(m.to)
    const targets: Square[] = []
    for (const dx of [-1, 1]) {
      const s = squareAt(x + dx, y + dy)
      if (!s) continue
      const p = c.get(s)
      if (p && p.color !== side && p.type === 'p') targets.push(s)
    }
    if (targets.length > 0) out.push({ san: m.san, from: m.from, to: m.to, targets: sorted(targets) })
  }
  return out.sort((a, b) => a.san.localeCompare(b.san))
}

export interface Capture {
  san: string
  piece: PieceSymbol
  from: Square
  to: Square
  captured: PieceSymbol
}

/** Legal captures of the side to move, sorted by SAN. */
export function canCapture(fen: string): Capture[] {
  return new Chess(fen)
    .moves({ verbose: true })
    .filter((m) => m.captured)
    .map((m) => ({ san: m.san, piece: m.piece, from: m.from, to: m.to, captured: m.captured! }))
    .sort((a, b) => a.san.localeCompare(b.san))
}

export interface CaptureThreatTarget {
  piece: PieceSymbol
  square: Square
  undefended: boolean
  higherValue: boolean
}

/** Pieces the moved piece newly threatens after `move` (legal in `fen`; throws otherwise). */
export function captureThreats(fen: string, move: string): CaptureThreatTarget[] {
  const before = new Chess(fen)
  const played = new Chess(fen).move(move)
  const after = new Chess(played.after)
  const mover = played.color
  const opp = opposite(mover)
  const out: CaptureThreatTarget[] = []
  for (const s of SQUARES) {
    const p = after.get(s)
    if (!p || p.color !== opp || p.type === 'k') continue
    if (!after.attackers(s, mover).includes(played.to)) continue
    if (before.get(played.from) && before.attackers(s, mover).includes(played.from) && s !== played.to) continue
    const undefended = after.attackers(s, opp).length === 0
    const higherValue = PIECE_VALUE[p.type] > PIECE_VALUE[played.piece]
    if (undefended || higherValue) out.push({ piece: p.type, square: s, undefended, higherValue })
  }
  return out.sort((a, b) => PIECE_VALUE[b.piece] - PIECE_VALUE[a.piece] || a.square.localeCompare(b.square))
}

/** Legal moves of the side to move that threaten a capture, with their targets, sorted by SAN. */
export function threatensCapture(fen: string): Array<{ san: string; targets: CaptureThreatTarget[] }> {
  return new Chess(fen)
    .moves()
    .map((san) => ({ san, targets: captureThreats(fen, san) }))
    .filter((t) => t.targets.length > 0)
    .sort((a, b) => a.san.localeCompare(b.san))
}

// ---- castling, development, king safety ----------------------------------------

export interface CastlingState {
  castled: 'kingside' | 'queenside' | null
  kingsideRight: boolean
  queensideRight: boolean
}

export function castlingState(fen: string, color: Color): CastlingState {
  const c = new Chess(fen)
  const r = color === 'w' ? '1' : '8'
  const is = (sq: string, type: PieceSymbol) => {
    const p = c.get(sq as Square)
    return !!p && p.color === color && p.type === type
  }
  const castled = is(`g${r}`, 'k') && is(`f${r}`, 'r') ? 'kingside' : is(`c${r}`, 'k') && is(`d${r}`, 'r') ? 'queenside' : null
  const rights = c.getCastlingRights(color)
  return { castled, kingsideRight: rights.k, queensideRight: rights.q }
}

const MINOR_HOMES: Record<Color, Record<'n' | 'b', readonly Square[]>> = {
  w: { n: ['b1', 'g1'], b: ['c1', 'f1'] },
  b: { n: ['b8', 'g8'], b: ['c8', 'f8'] },
}

/** Knights and bishops of `color` on the board that are not on their starting squares. */
export function developmentCount(fen: string, color: Color): number {
  const c = new Chess(fen)
  let n = 0
  for (const s of SQUARES) {
    const p = c.get(s)
    if (!p || p.color !== color || (p.type !== 'n' && p.type !== 'b')) continue
    if (!MINOR_HOMES[color][p.type].includes(s)) n++
  }
  return n
}

export interface KingSafety {
  king: Square
  shieldSquares: Square[]
  shieldPawns: Square[]
  /** Files of the king and next to it with no own pawn. */
  filesWithoutOwnPawn: Array<{ file: string; status: 'open' | 'half-open' }>
  inCheck: boolean
}

export function kingSafety(fen: string, color: Color): KingSafety {
  const c = new Chess(fen)
  const king = SQUARES.find((s) => {
    const p = c.get(s)
    return !!p && p.type === 'k' && p.color === color
  })!
  const [kx, ky] = coords(king)
  const dy = color === 'w' ? 1 : -1
  const shieldSquares: Square[] = []
  const filesWithoutOwnPawn: KingSafety['filesWithoutOwnPawn'] = []
  for (const dx of [-1, 0, 1]) {
    const s = squareAt(kx + dx, ky + dy)
    if (s) shieldSquares.push(s)
    if (kx + dx < 0 || kx + dx > 7) continue
    const file = FILES[kx + dx]
    const st = fileStatus(fen, file)
    if (st === 'open') filesWithoutOwnPawn.push({ file, status: 'open' })
    else if (st === (color === 'w' ? 'half-open-white' : 'half-open-black')) filesWithoutOwnPawn.push({ file, status: 'half-open' })
  }
  const shieldPawns = shieldSquares.filter((s) => {
    const p = c.get(s)
    return !!p && p.type === 'p' && p.color === color
  })
  return {
    king,
    shieldSquares: sorted(shieldSquares),
    shieldPawns: sorted(shieldPawns),
    filesWithoutOwnPawn,
    inCheck: c.turn() === color && c.inCheck(),
  }
}

// ---- pressure on a square (f7 / f2) ---------------------------------------------

export interface Pressure {
  square: Square
  attackers: Square[]
  defenders: Square[]
  onlyDefender: Square | null
}

/** `attacker`'s pieces attacking `square` and the other side's pieces defending it. */
export function pressureOn(fen: string, square: Square, attacker: Color): Pressure {
  const c = new Chess(fen)
  const attackersList = sorted(c.attackers(square, attacker))
  const defendersList = sorted(c.attackers(square, opposite(attacker)))
  return {
    square,
    attackers: attackersList,
    defenders: defendersList,
    onlyDefender: defendersList.length === 1 ? defendersList[0] : null,
  }
}

/** Pressure on f7 (by White) and f2 (by Black). */
export function f7f2Pressure(fen: string): { f7: Pressure; f2: Pressure } {
  return { f7: pressureOn(fen, 'f7', 'w'), f2: pressureOn(fen, 'f2', 'b') }
}

// ---- sharp ---------------------------------------------------------------------

/** At least this many legal captures or checks for the side to move (D45). */
export const SHARP_MIN_FORCING_MOVES = 2
/** At least this gap in centipawns between the best and second-best engine line, side to move's view (D45). */
export const SHARP_MIN_GAP_CP = 80

export interface SharpResult {
  sharp: boolean
  /** SAN of legal moves that capture or give check. */
  forcingMoves: string[]
  /** Best minus second-best line (stmValue units), null with fewer than two lines. */
  gapCp: number | null
}

/**
 * `lines` are the packet's top engine lines for this position (scores from
 * the side to move's view, e.g. TopLine.scoreStm). A forced mate counts
 * beyond any cp score (topLines.stmValue).
 */
export function sharp(fen: string, lines: ReadonlyArray<{ scoreStm: Score }>): SharpResult {
  const forcingMoves = new Chess(fen)
    .moves({ verbose: true })
    .filter((m) => m.captured || m.san.endsWith('+') || m.san.endsWith('#'))
    .map((m) => m.san)
    .sort()
  const values = lines.map((l) => stmValue(l.scoreStm)).sort((a, b) => b - a)
  const gapCp = values.length >= 2 ? values[0] - values[1] : null
  return {
    sharp: forcingMoves.length >= SHARP_MIN_FORCING_MOVES && gapCp !== null && gapCp >= SHARP_MIN_GAP_CP,
    forcingMoves,
    gapCp,
  }
}
