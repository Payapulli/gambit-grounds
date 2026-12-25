/**
 * Why a move lost value (T-313, D46): board-confirmed reason facts for an
 * Inaccuracy, Mistake or Blunder. The label itself always comes from the
 * engine classification (classify.ts) and is never changed here.
 *
 * A reason is reported ONLY when a board check confirms it on the position
 * after the move (or, for a missed capture or mate, the position before it),
 * using chess.js and the T-305 detectors in coachDetectors.ts, together with
 * the engine's own best move / principal variation that the session already
 * computed. Nothing is guessed: when no rule below holds, there is no reason
 * fact and the card shows only the engine's evaluation swing and better move.
 *
 * Rules (mover = the side that played the move; reply = the engine's best
 * move in the position after it; best = the engine's best move before it):
 * - allows-mate: chess.js finds a mate in one after the move, or the engine
 *   scores a mate against the mover AND replaying the engine line after the
 *   move (2N-1 plies) ends in checkmate on the board.
 * - misses-mate: the engine scored a mate in N for the mover before the move,
 *   the played move was not the engine's best and keeps no mate, AND
 *   replaying the engine line before the move (2N-1 plies) ends in checkmate.
 * - hanging: the reply captures a mover's piece that coachDetectors
 *   `hangingPieces` lists after the move (undefended, or the reply uses a
 *   lower-value piece), and the move was not itself a capture of a piece worth
 *   at least as much (a trade).
 * - only-defender: the reply goes to (or captures on) a square S that, before
 *   the move, exactly one mover's piece controlled (coachDetectors
 *   `controllers`): the moved piece, from its old square; after the move no
 *   mover's piece controls S; and the reply is not quiet (`replyIsToThePoint`,
 *   D45 addendum T-412).
 * - pinned-defender: the reply goes to (or captures on) a square S that
 *   exactly one mover's piece D controls after the move; coachDetectors
 *   `pins` reports D pinned to its own king by an opponent piece; after
 *   the reply D cannot legally move to S; and the reply is not quiet
 *   (`replyIsToThePoint`, D45 addendum T-412).
 * - allows-mate wording (T-412): a chess.js mate in one that is not the
 *   engine's best reply is marked `engineReply: false` and worded as
 *   available, not as the reply.
 * - capture-threat: the reply newly threatens to capture mover's pieces
 *   (coachDetectors `captureThreats`) and the engine line after the move goes
 *   on to capture one of those threatened pieces with the same piece two plies
 *   later.
 * - missed-capture: the engine's best move (not played) captures an opponent
 *   piece that coachDetectors `hangingPieces` lists before the move
 *   (undefended, or the best move takes it with a lower-value piece).
 *
 * Only ONE reason is shown (REASON_ORDER, highest first; recorded in
 * docs/DECISIONS.md D46 addendum T-313). Every applicable fact is still kept
 * in the move's facts, so dropping an unreliable mate fact (feedback.ts)
 * falls back to the next one.
 */
import { Chess } from 'chess.js'
import type { Color, Move, PieceSymbol, Square } from 'chess.js'
import { toPov, type EngineView } from './classify'
import { captureThreats, controllers, hangingPieces, pins } from './coachDetectors'
import { mateInOneMoves, PIECE_VALUE } from './facts'

export type ReasonFact =
  /**
   * `mateMove`: the chess.js-verified mating reply (mate in 1); `firstMove`: the first move of a
   * board-verified longer mate (always the engine's reply). `engineReply` (T-412): whether `mateMove`
   * is the engine's best reply to the move; false = the mate is available but the engine's reply is
   * another move or missing, so the text must not present it as the reply.
   */
  | { kind: 'allows-mate'; moves: number; mateMove: string | null; firstMove?: string | null; engineReply?: boolean }
  /** `firstMove`: the engine's best move, the start of the board-verified mating line. */
  | { kind: 'misses-mate'; moves: number; firstMove?: string | null }
  /** `by`: the piece type of the engine reply that captures it. */
  | { kind: 'hanging'; piece: PieceSymbol; square: Square; captureSan: string; undefended: boolean; by?: PieceSymbol }
  | { kind: 'only-defender'; piece: PieceSymbol; from: Square; square: Square; target: PieceSymbol | null; captureSan: string }
  | { kind: 'pinned-defender'; piece: PieceSymbol; from: Square; square: Square; target: PieceSymbol | null; captureSan: string }
  | { kind: 'capture-threat'; reply: string; targets: Array<{ piece: PieceSymbol; square: Square }> }
  | { kind: 'missed-capture'; piece: PieceSymbol; square: Square; captureSan: string; undefended: boolean }

export type ReasonKind = ReasonFact['kind']

/** One reason is shown: the first kind in this order that has a fact (D46 addendum, T-313). */
export const REASON_ORDER: readonly ReasonKind[] = [
  'allows-mate',
  'misses-mate',
  'hanging',
  'only-defender',
  'pinned-defender',
  'capture-threat',
  'missed-capture',
]

export interface ReasonInput {
  fenBefore: string
  /** The played move (chess.js verbose move from fenBefore). */
  played: Move
  /** Engine view of the position before the move (mover to move). */
  before: EngineView
  /** Engine view of the position after the move (opponent to move). */
  after: EngineView
}

function opposite(c: Color): Color {
  return c === 'w' ? 'b' : 'w'
}

function moveFromUci(fen: string, uci: string): Move | null {
  try {
    return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), ...(uci.length > 4 ? { promotion: uci[4] } : {}) })
  } catch {
    return null
  }
}

/** Replays the first `plies` SAN moves of `line` from `fen`; true when all are legal and the last one gives checkmate. */
export function lineEndsInMate(fen: string, line: readonly string[], plies: number): boolean {
  if (plies < 1 || line.length < plies) return false
  const c = new Chess(fen)
  try {
    for (const san of line.slice(0, plies)) c.move(san)
  } catch {
    return false
  }
  return c.isCheckmate()
}

/**
 * D45 addendum T-412: is the engine's reply to the guarded square S (= `reply.to`) to the point, so
 * that an only-defender / pinned-defender reason about S is worth showing? The defended piece is the
 * mover's piece on S. The reply is NOT quiet when:
 * - it captures on S (takes the defended piece); or, when S was empty, the piece that lands on S
 * - gives check, or
 * - newly threatens to capture a mover's piece (coachDetectors `captureThreats`: undefended or worth
 *   more than the moved piece), or
 * - threatens checkmate in one from S (were the mover to pass, that piece on S has a mating move).
 * Otherwise the reply is quiet and the reason is beside the point. Capturing the defender itself is
 * not a separate case: the reply goes to S, never to the defender's square.
 */
export function replyIsToThePoint(reply: Move): boolean {
  if (reply.captured) return true
  const after = new Chess(reply.after)
  if (after.inCheck()) return true
  if (captureThreats(reply.before, reply.san).length > 0) return true
  const parts = reply.after.split(' ')
  parts[1] = reply.color // the mover passes: the replying side moves again
  parts[3] = '-'
  try {
    return new Chess(parts.join(' ')).moves({ square: reply.to, verbose: true }).some((m) => m.san.endsWith('#'))
  } catch {
    return false
  }
}

/** Every board-confirmed reason fact for the move, in REASON_ORDER. */
export function reasonFacts(input: ReasonInput): ReasonFact[] {
  const { fenBefore, played, before, after } = input
  const mover = played.color
  const opp = opposite(mover)
  const fenAfter = played.after
  const best = before.bestMove
  const playedIsBest = best !== null && best.uci === played.lan
  const prev = toPov(before.eval, mover)
  const cur = toPov(after.eval, mover)
  const out: ReasonFact[] = []

  // allows-mate
  const mates = mateInOneMoves(fenAfter)
  const replySan = after.bestMove?.san ?? null
  if (mates.length > 0) {
    const engineReply = replySan !== null && mates.includes(replySan)
    out.push({ kind: 'allows-mate', moves: 1, mateMove: engineReply ? replySan : mates[0], engineReply })
  } else if ('mate' in cur && cur.mate < 0) {
    const n = -cur.mate
    if (replySan !== null && lineEndsInMate(fenAfter, after.pv, 2 * n - 1)) {
      out.push({ kind: 'allows-mate', moves: n, mateMove: null, firstMove: replySan })
    }
  }

  // misses-mate (never when the engine's best move was played)
  if (
    best !== null &&
    !playedIsBest &&
    'mate' in prev &&
    prev.mate > 0 &&
    !('mate' in cur && cur.mate > 0) &&
    !('mateGiven' in cur) &&
    lineEndsInMate(fenBefore, before.pv, 2 * prev.mate - 1)
  ) {
    out.push({ kind: 'misses-mate', moves: prev.mate, firstMove: best.san })
  }

  const reply = after.bestMove ? moveFromUci(fenAfter, after.bestMove.uci) : null

  // hanging: the engine's reply captures a mover's piece that is hanging after the move.
  if (reply && reply.captured) {
    const h = hangingPieces(fenAfter, mover).find((x) => x.square === reply.to)
    const isTrade = h !== undefined && played.captured !== undefined && PIECE_VALUE[played.captured] >= PIECE_VALUE[h.piece]
    if (h && !isTrade && (h.undefended || PIECE_VALUE[reply.piece] < PIECE_VALUE[h.piece])) {
      out.push({ kind: 'hanging', piece: h.piece, square: h.square, captureSan: reply.san, undefended: h.undefended, by: reply.piece })
    }
  }

  const boardAfter = new Chess(fenAfter)
  const mine = (s: Square): PieceSymbol | null => {
    const p = boardAfter.get(s)
    return p && p.color === mover ? p.type : null
  }

  // only-defender: the moved piece was the one guard of the reply's square (and the reply is to the point, T-412).
  if (reply && reply.to !== played.to) {
    const s = reply.to
    const was = controllers(fenBefore, s, mover)
    if (was.length === 1 && was[0] === played.from && controllers(fenAfter, s, mover).length === 0 && replyIsToThePoint(reply)) {
      out.push({ kind: 'only-defender', piece: played.piece, from: played.from, square: s, target: mine(s), captureSan: reply.san })
    }
  }

  // pinned-defender: the one guard of the reply's square is pinned to its king and cannot take back there.
  if (reply) {
    const s = reply.to
    const guards = controllers(fenAfter, s, mover)
    if (guards.length === 1) {
      const d = guards[0]
      const pin = pins(fenAfter).find((p) => p.absolute && p.pinner.color === opp && p.pinned.square === d)
      const dPiece = boardAfter.get(d)
      const afterReply = new Chess(reply.after)
      const canTakeBack = afterReply.moves({ square: d, verbose: true }).some((m) => m.to === s)
      if (pin && dPiece && !canTakeBack && replyIsToThePoint(reply)) {
        out.push({ kind: 'pinned-defender', piece: dPiece.type, from: d, square: s, target: mine(s), captureSan: reply.san })
      }
    }
  }

  // capture-threat: the reply threatens mover's pieces and the engine line takes one of them with that piece.
  if (reply && after.pv.length >= 3 && after.pv[0] === reply.san) {
    const targets = captureThreats(fenAfter, reply.san)
    if (targets.length > 0) {
      const c = new Chess(fenAfter)
      let third: Move | null = null
      try {
        c.move(after.pv[0])
        c.move(after.pv[1])
        third = c.move(after.pv[2])
      } catch {
        third = null
      }
      if (third && third.captured && third.from === reply.to && targets.some((t) => t.square === third.to && t.piece === third.captured)) {
        out.push({ kind: 'capture-threat', reply: reply.san, targets: targets.map((t) => ({ piece: t.piece, square: t.square })) })
      }
    }
  }

  // missed-capture: the engine's best move wins a hanging opponent piece that the played move did not take.
  if (best && !playedIsBest && played.to !== best.uci.slice(2, 4)) {
    const bm = moveFromUci(fenBefore, best.uci)
    if (bm && bm.captured) {
      const h = hangingPieces(fenBefore, opp).find((x) => x.square === bm.to)
      if (h && (h.undefended || PIECE_VALUE[bm.piece] < PIECE_VALUE[h.piece])) {
        out.push({ kind: 'missed-capture', piece: h.piece, square: h.square, captureSan: best.san, undefended: h.undefended })
      }
    }
  }

  return out.sort((a, b) => REASON_ORDER.indexOf(a.kind) - REASON_ORDER.indexOf(b.kind))
}
