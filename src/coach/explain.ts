/**
 * Move explanations from verified facts only.
 *
 * Every sentence comes from a fixed template filled with values computed
 * from the position (chess.js, src/coach/facts.ts), the engine output
 * (EngineView) or the book data (BookInfo). No freeform text, no LLM and no
 * hand-written opening claims. When no concrete reason is found the text
 * says so plainly.
 */
import { Chess } from 'chess.js'
import type { Color, PieceSymbol, Square } from 'chess.js'
import { classify, toPov, type BookInfo, type EngineView, type MoveClass } from './classify'
import { hangingPieces, mateInOneMoves, PIECE_NAME, PIECE_VALUE, winnableCaptures } from './facts'

export type Fact =
  | { kind: 'book'; name: string | null }
  | { kind: 'no-book-data'; bookMoves: string[] }
  | { kind: 'allows-mate'; moves: number; mateMove: string | null }
  | { kind: 'misses-mate'; moves: number; line: string[] }
  | { kind: 'hanging'; piece: PieceSymbol; square: Square; captureSan: string; undefended: boolean }
  | { kind: 'missed-capture'; piece: PieceSymbol; square: Square; captureSan: string; undefended: boolean }
  | { kind: 'better'; san: string; line: string[] }
  | { kind: 'top-move' }
  | { kind: 'no-significant-loss' }
  | { kind: 'reason-not-determined'; engineMove: string | null; line: string[] }

export interface MoveExplanationInput {
  /** Position before the move. */
  fenBefore: string
  /** The move played (SAN, or from/to as accepted by chess.js). */
  move: string | { from: string; to: string; promotion?: string }
  /** Engine view of the position before the move (mover to move). */
  before: EngineView
  /** Engine view of the position after the move (opponent to move). */
  after: EngineView
  book: BookInfo
}

export interface MoveExplanation {
  label: MoveClass
  playedSan: string
  facts: Fact[]
  /** Facts rendered with fixed templates, joined by spaces. */
  text: string
}

const BAD: ReadonlySet<MoveClass> = new Set(['inaccuracy', 'mistake', 'blunder'])

/** Render one fact with its fixed template. */
export function renderFact(f: Fact): string {
  switch (f.kind) {
    case 'book':
      return f.name ? `Book move: ${f.name}.` : 'Book move.'
    case 'no-book-data':
      return f.bookMoves.length > 0
        ? `Out of book (book moves here: ${f.bookMoves.join(', ')}). No book data for this line; judged by engine evaluation only.`
        : 'No book data for this line; judged by engine evaluation only.'
    case 'allows-mate':
      return `Allows mate in ${f.moves}${f.mateMove ? ` (${f.mateMove})` : ''}.`
    case 'misses-mate':
      return `Misses mate in ${f.moves}${f.line.length ? ` (engine line: ${f.line.join(' ')})` : ''}.`
    case 'hanging':
      return f.undefended
        ? `Leaves the ${PIECE_NAME[f.piece]} on ${f.square} undefended and it can be captured (${f.captureSan}).`
        : `Leaves the ${PIECE_NAME[f.piece]} on ${f.square} attacked by a lower-value piece (${f.captureSan}).`
    case 'missed-capture':
      return f.undefended
        ? `Misses winning the ${PIECE_NAME[f.piece]} on ${f.square} (${f.captureSan}).`
        : `Misses ${f.captureSan}, capturing the ${PIECE_NAME[f.piece]} on ${f.square} with a lower-value piece.`
    case 'better':
      return `Better was ${f.san}${f.line.length ? ` (engine line: ${f.line.join(' ')})` : ''}.`
    case 'top-move':
      return "This is the engine's top move."
    case 'no-significant-loss':
      return 'No significant loss by engine evaluation.'
    case 'reason-not-determined':
      return f.engineMove
        ? `Engine prefers ${f.engineMove}${f.line.length ? ` (engine line: ${f.line.join(' ')})` : ''}; reason not determined.`
        : 'Evaluation dropped after this move; reason not determined.'
  }
}

function moverOf(fen: string): Color {
  return new Chess(fen).turn()
}

/** Classify a move and explain it from verified facts. Throws on an illegal move. */
export function explainMove(input: MoveExplanationInput): MoveExplanation {
  const { fenBefore, before, after, book } = input
  const mover = moverOf(fenBefore)
  const chess = new Chess(fenBefore)
  const played = chess.move(input.move) // throws on an illegal move
  const fenAfter = played.after
  const label = classify(before.eval, after.eval, mover, book)
  const facts: Fact[] = []

  if (book.status === 'in-book') facts.push({ kind: 'book', name: book.name })
  else facts.push({ kind: 'no-book-data', bookMoves: book.bookMoves })

  const best = before.bestMove
  const playedIsBest = best !== null && best.uci === played.lan

  if (label === 'book') {
    return finish(label, played.san, facts)
  }
  if (!BAD.has(label)) {
    facts.push(playedIsBest ? { kind: 'top-move' } : { kind: 'no-significant-loss' })
    return finish(label, played.san, facts)
  }

  const reasons: Fact[] = []
  const prev = toPov(before.eval, mover)
  const cur = toPov(after.eval, mover)

  // Allowed mate: engine mate score against the mover, or a chess.js-verified mate in 1.
  const mates = mateInOneMoves(fenAfter)
  if ('mate' in cur && cur.mate < 0) {
    const n = -cur.mate
    const reply = after.bestMove && mates.includes(after.bestMove.san) ? after.bestMove.san : mates[0]
    reasons.push({ kind: 'allows-mate', moves: n, mateMove: n === 1 && reply ? reply : null })
  } else if (mates.length > 0) {
    reasons.push({ kind: 'allows-mate', moves: 1, mateMove: mates[0] })
  }

  // Missed mate (Lichess "MateLost"). Its line starts with the engine's best
  // move, so it is never claimed when that move was played (the lower
  // evaluation after it then comes from the later search, not from a miss).
  if (
    !playedIsBest &&
    'mate' in prev &&
    prev.mate > 0 &&
    !('mate' in cur && cur.mate > 0) &&
    !('mateGiven' in cur)
  ) {
    reasons.push({ kind: 'misses-mate', moves: prev.mate, line: before.pv })
  }

  // Hanging piece: only when the engine's reply actually captures it, and not
  // when the move itself captured a piece of equal or greater value (a trade).
  const reply = after.bestMove
  if (reply) {
    const h = hangingPieces(fenAfter, mover).find((x) => reply.uci.slice(2, 4) === x.square)
    const isTrade = h !== undefined && played.captured !== undefined && PIECE_VALUE[played.captured] >= PIECE_VALUE[h.piece]
    if (h && !isTrade) {
      // Name the engine's own reply when it satisfies the template's claim
      // (undefended, or the reply itself uses a lower-value piece).
      const replyPiece = new Chess(fenAfter).get(reply.uci.slice(0, 2) as Square)?.type
      const replyFits = replyPiece !== undefined && (h.undefended || PIECE_VALUE[replyPiece] < PIECE_VALUE[h.piece])
      reasons.push({
        kind: 'hanging',
        piece: h.piece,
        square: h.square,
        captureSan: replyFits ? reply.san : h.captureSan,
        undefended: h.undefended,
      })
    }
  }

  // Missed capture: the engine's best move wins a piece that the played move did not take.
  if (best && !playedIsBest && played.to !== best.uci.slice(2, 4)) {
    const w = winnableCaptures(fenBefore).find((x) => x.square === best.uci.slice(2, 4))
    if (w) {
      const bestMove = new Chess(fenBefore).move({ from: best.uci.slice(0, 2), to: best.uci.slice(2, 4), promotion: best.uci[4] })
      // "with a lower-value piece" must hold for the engine's own capture.
      const claimHolds = w.undefended || PIECE_VALUE[bestMove.piece] < PIECE_VALUE[w.piece]
      if (bestMove.captured && claimHolds) {
        reasons.push({
          kind: 'missed-capture',
          piece: w.piece,
          square: w.square,
          captureSan: best.san,
          undefended: w.undefended,
        })
      }
    }
  }

  if (playedIsBest) {
    // Never say "better was X" when X is the move played.
    facts.push({ kind: 'top-move' }, ...reasons)
    if (reasons.length === 0) facts.push({ kind: 'reason-not-determined', engineMove: null, line: [] })
  } else if (reasons.length > 0) {
    facts.push(...reasons)
    if (best) facts.push({ kind: 'better', san: best.san, line: before.pv })
  } else {
    facts.push({ kind: 'reason-not-determined', engineMove: best?.san ?? null, line: before.pv })
  }
  return finish(label, played.san, facts)
}

function finish(label: MoveClass, playedSan: string, facts: Fact[]): MoveExplanation {
  return { label, playedSan, facts, text: facts.map(renderFact).join(' ') }
}
