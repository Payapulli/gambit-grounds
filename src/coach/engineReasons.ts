/**
 * Engine-and-detector-grounded reasons for an inaccuracy, mistake or blunder
 * (T-313, D46, D48). Each function looks at the board after the move (and,
 * where it says so, before it) with the T-305 detectors in ./coachDetectors.ts
 * and at the engine data the caller passes in (the engine's best reply after
 * the move, or the engine's line before it). It returns a fact only when the
 * board confirms it; otherwise null. Nothing here guesses: a missed reason is
 * acceptable, a false one is not. The text for each fact is a template in
 * ./templates.ts; the classification (label) is never touched here.
 *
 * Rules (recorded in docs/DECISIONS.md D48):
 * - mate along a line: the line, replayed with chess.js from the position,
 *   ends in checkmate given by the side to move there, after exactly the
 *   number of moves the engine score says (`mateAlongLine`).
 * - only defender removed: the engine's best reply lands on square S (a
 *   capture of one of the mover's pieces, or a check / mate on an empty
 *   square); before the move the moved piece was the ONLY piece of the mover
 *   that attacked S (`pressureOn`), and after the move no piece of the mover
 *   attacks S. S is not the moved piece's own new square (that case is a
 *   hanging piece).
 * - only defender pinned: same reply condition; after the move exactly one
 *   piece of the mover attacks S, it is pinned to its own king by an opponent
 *   piece (`pins`, absolute), and S is not on the pin line (so that defender
 *   cannot take on S); and this was not already the case before the move.
 * - capture threat allowed: the engine's best reply is not a capture and, by
 *   `captureThreats`, the replying piece then threatens to take a piece of the
 *   mover (undefended, or worth more than the replying piece); only targets
 *   that the same reply did NOT already threaten in the position before the
 *   move (with the opponent to move) count. When the position before the move
 *   cannot be given to the opponent (the mover was in check) no claim is made.
 */
import { Chess } from 'chess.js'
import type { Color, Move, PieceSymbol, Square } from 'chess.js'
import { captureThreats, pins, pressureOn } from './coachDetectors'

export interface EngineReply {
  uci: string
  san: string
}

export interface SquareTarget {
  /** The mover's piece on the square, or null for an empty square (the reply then gives check or mate there). */
  piece: PieceSymbol | null
  square: Square
}

export type OnlyDefenderFact = {
  kind: 'only-defender'
  /** The moved piece and the square it left. */
  defender: { piece: PieceSymbol; square: Square }
  target: SquareTarget
  /** The move played (SAN). */
  played: string
  /** The engine's best reply (SAN), landing on the target square. */
  reply: string
}

export type OnlyDefenderPinnedFact = {
  kind: 'only-defender-pinned'
  defender: { piece: PieceSymbol; square: Square }
  pinner: { piece: PieceSymbol; square: Square }
  target: SquareTarget
  reply: string
}

export type ThreatAllowedFact = {
  kind: 'threat-allowed'
  /** The engine's best reply (SAN). */
  reply: string
  /** The piece that replies (after a promotion: the promoted piece). */
  piece: PieceSymbol
  /** The mover's pieces the reply newly threatens, highest value first. */
  targets: Array<{ piece: PieceSymbol; square: Square }>
}

const opposite = (c: Color): Color => (c === 'w' ? 'b' : 'w')

/**
 * Moves of the side to move in `fen` until checkmate along `line`, when the
 * line (SAN, replayed with chess.js) ends in a checkmate given by that side;
 * null when it does not (illegal move, no mate, or the other side mates).
 */
export function mateAlongLine(fen: string, line: readonly string[]): number | null {
  const c = new Chess(fen)
  for (let i = 0; i < line.length; i++) {
    try {
      c.move(line[i])
    } catch {
      return null
    }
    if (c.isCheckmate()) return i % 2 === 0 ? i / 2 + 1 : null
  }
  return null
}

/** The reply as a chess.js move in `fenAfter`, or null when it is not legal there. */
function replyMove(fenAfter: string, reply: EngineReply | null): Move | null {
  if (!reply) return null
  try {
    return new Chess(fenAfter).move({ from: reply.uci.slice(0, 2), to: reply.uci.slice(2, 4), promotion: reply.uci[4] })
  } catch {
    return null
  }
}

/** The reply lands on S: it captures a piece of the mover there, or (empty S) gives check or mate. Returns the target or null. */
function replyTarget(fenAfter: string, mover: Color, rm: Move): SquareTarget | null {
  const p = new Chess(fenAfter).get(rm.to)
  if (p) return p.color === mover && rm.captured ? { piece: p.type, square: rm.to } : null
  if (rm.isEnPassant()) return null
  return rm.san.endsWith('+') || rm.san.endsWith('#') ? { piece: null, square: rm.to } : null
}

/** The moved piece was the only defender of the square the engine's reply lands on, and the move took it away. */
export function onlyDefenderRemoved(fenBefore: string, played: Move, reply: EngineReply | null): OnlyDefenderFact | null {
  const rm = replyMove(played.after, reply)
  if (!rm) return null
  const mover = played.color
  const target = replyTarget(played.after, mover, rm)
  if (!target || target.square === played.to) return null
  const before = pressureOn(fenBefore, target.square, opposite(mover))
  if (before.onlyDefender !== played.from) return null
  if (pressureOn(played.after, target.square, opposite(mover)).defenders.length !== 0) return null
  return { kind: 'only-defender', defender: { piece: played.piece, square: played.from }, target, played: played.san, reply: rm.san }
}

const FILES = 'abcdefgh'
const coords = (s: Square): [number, number] => [FILES.indexOf(s[0]), Number(s[1]) - 1]

/** `s` lies on the straight segment from `a` (exclusive) to `b` (inclusive). */
function onSegment(a: Square, b: Square, s: Square): boolean {
  const [ax, ay] = coords(a)
  const [bx, by] = coords(b)
  const [sx, sy] = coords(s)
  const dx = Math.sign(bx - ax)
  const dy = Math.sign(by - ay)
  for (let x = ax + dx, y = ay + dy; ; x += dx, y += dy) {
    if (x === sx && y === sy) return true
    if (x === bx && y === by) return false
  }
}

/** The single defender of `square` (for `owner`) and the absolute pin on it, or null. */
function pinnedOnlyDefender(fen: string, square: Square, owner: Color): { defender: Square; pin: ReturnType<typeof pins>[number] } | null {
  const defs = pressureOn(fen, square, opposite(owner)).defenders
  if (defs.length !== 1) return null
  const d = defs[0]
  const pin = pins(fen).find((p) => p.absolute && p.pinned.square === d && p.pinner.color !== owner)
  if (!pin) return null
  if (onSegment(pin.behind.square, pin.pinner.square, square)) return null // it can still take along the pin line
  return { defender: d, pin }
}

/** After the move, the only defender of the square the reply lands on is pinned to its king (and that is new). */
export function onlyDefenderPinned(fenBefore: string, played: Move, reply: EngineReply | null): OnlyDefenderPinnedFact | null {
  const rm = replyMove(played.after, reply)
  if (!rm) return null
  const mover = played.color
  const target = replyTarget(played.after, mover, rm)
  if (!target) return null
  const now = pinnedOnlyDefender(played.after, target.square, mover)
  if (!now) return null
  const was = pinnedOnlyDefender(fenBefore, target.square, mover)
  if (was && was.defender === now.defender && was.pin.pinner.square === now.pin.pinner.square) return null
  const board = new Chess(played.after)
  return {
    kind: 'only-defender-pinned',
    defender: { piece: board.get(now.defender)!.type, square: now.defender },
    pinner: { piece: now.pin.pinner.piece, square: now.pin.pinner.square },
    target,
    reply: rm.san,
  }
}

/** `fen` with the other side to move (en passant cleared), or null when the side that just got the move away is in check. */
function withOpponentToMove(fen: string): string | null {
  if (new Chess(fen).inCheck()) return null
  const parts = fen.split(' ')
  parts[1] = parts[1] === 'w' ? 'b' : 'w'
  parts[3] = '-'
  try {
    return new Chess(parts.join(' ')).fen()
  } catch {
    return null
  }
}

/** The engine's best reply (not a capture) newly threatens to take a piece of the mover. */
export function threatAllowed(fenBefore: string, played: Move, reply: EngineReply | null): ThreatAllowedFact | null {
  const rm = replyMove(played.after, reply)
  if (!rm || rm.captured) return null
  const threats = captureThreats(played.after, rm.san)
  if (threats.length === 0) return null
  const swapped = withOpponentToMove(fenBefore)
  if (!swapped) return null
  const old = new Set<string>()
  const pieceThen = new Chess(swapped).get(rm.from)
  if (pieceThen && pieceThen.type === rm.piece && pieceThen.color === rm.color) {
    try {
      const san = new Chess(swapped).move({ from: rm.from, to: rm.to, promotion: rm.promotion }).san
      for (const t of captureThreats(swapped, san)) old.add(`${t.piece}@${t.square}`)
    } catch {
      // the reply was not legal before the move: every threat is new
    }
  }
  const fresh = threats.filter((t) => !old.has(`${t.piece}@${t.square}`))
  if (fresh.length === 0) return null
  return { kind: 'threat-allowed', reply: rm.san, piece: rm.promotion ?? rm.piece, targets: fresh.map((t) => ({ piece: t.piece, square: t.square })) }
}
