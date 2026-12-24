/**
 * Move explanations from verified facts only (T-207: explanation engine v2).
 *
 * An explanation is a list of sentences, each rendered from a fixed template
 * in src/coach/templates.ts with structured inputs and a provenance:
 * - book data (explorer): in book / out of book / no book data;
 * - what the move does (detector): the first fact by priority from
 *   src/coach/detectors.ts, or an honest "no simple pattern" sentence;
 * - why it lost value (board fact / engine), for an inaccuracy or worse:
 *   allowed or missed mate, a piece left capturable, a missed capture;
 * - engine data: the top move, or at most one better alternative with a
 *   line of at most SHORT_LINE_MAX moves. A longer engine line is placed
 *   only in `engineDetails`, never in the main text.
 * No freeform text, no LLM and no hand-written opening claims.
 */
import { Chess } from 'chess.js'
import type { Color, PieceSymbol, Square } from 'chess.js'
import { classify, toPov, type BookInfo, type EngineView, type MoveClass } from './classify'
import { detectMoveFacts, DETECTOR_PRIORITY, type DetectorFact, type PreviousMove } from './detectors'
import { hangingPieces, mateInOneMoves, PIECE_VALUE, winnableCaptures } from './facts'
import { joinSentences, sentence, SHORT_LINE_MAX, type Sentence } from './templates'

export type { PreviousMove }

export type Fact =
  | { kind: 'book'; name: string | null }
  | { kind: 'left-book'; bookMoves: string[] }
  | { kind: 'no-book-data' }
  | { kind: 'theory-played'; percent: number; database: string }
  | { kind: 'theory-deviation'; theoryMove: string; percent: number; played: string; database: string }
  | DetectorFact
  | { kind: 'no-pattern' }
  | { kind: 'allows-mate'; moves: number; mateMove: string | null }
  | { kind: 'misses-mate'; moves: number }
  | { kind: 'hanging'; piece: PieceSymbol; square: Square; captureSan: string; undefended: boolean }
  | { kind: 'missed-capture'; piece: PieceSymbol; square: Square; captureSan: string; undefended: boolean }
  | { kind: 'top-move' }
  | { kind: 'alternative'; san: string; line: string[] }
  | { kind: 'no-tactic' }
  | { kind: 'not-evaluated' }

/** Facts that explain why a move lost value. */
export const REASON_KINDS: ReadonlySet<Fact['kind']> = new Set(['allows-mate', 'misses-mate', 'hanging', 'missed-capture'])

const DETECTOR_KINDS: ReadonlySet<string> = new Set(DETECTOR_PRIORITY)

export function isDetectorFact(f: Fact): f is DetectorFact {
  return DETECTOR_KINDS.has(f.kind)
}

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
  /** The opponent's previous move (optional; tells a recapture from a capture). */
  previous?: PreviousMove
}

/** The rendered card content. */
export interface Composed {
  /** Sentences shown in the main text, in order. */
  sentences: Sentence[]
  /** `sentences` joined with spaces. */
  text: string
  /** The full engine line when it is longer than SHORT_LINE_MAX moves (collapsed "engine details"); else null. */
  engineDetails: Sentence | null
}

export interface MoveExplanation extends Composed {
  label: MoveClass
  playedSan: string
  /** Every verified fact, including detector facts not chosen for the text. */
  facts: Fact[]
}

const BAD: ReadonlySet<MoveClass> = new Set(['inaccuracy', 'mistake', 'blunder'])

/** Book facts for a move's BookInfo. */
export function bookFacts(book: BookInfo, playedSan?: string): Fact[] {
  const th = book.theory
  if (book.status === 'in-book') {
    const facts: Fact[] = [{ kind: 'book', name: book.name }]
    if (th && th.playedPercent !== null) facts.push({ kind: 'theory-played', percent: th.playedPercent, database: th.database })
    return facts
  }
  if (th && th.playedPercent !== null) return [{ kind: 'theory-played', percent: th.playedPercent, database: th.database }]
  if (th && playedSan) {
    return [{ kind: 'theory-deviation', theoryMove: th.top.san, percent: th.top.percent, played: playedSan, database: th.database }]
  }
  if (book.status === 'left-book' && book.bookMoves.length > 0) {
    return [{ kind: 'left-book', bookMoves: book.bookMoves }, { kind: 'no-book-data' }]
  }
  return [{ kind: 'no-book-data' }]
}

/** Detector facts for a move, or a single `no-pattern` fact when none fired. */
export function moveFacts(fenBefore: string, move: MoveExplanationInput['move'], previous?: PreviousMove): Fact[] {
  const found = detectMoveFacts(fenBefore, move, previous)
  return found.length > 0 ? found : [{ kind: 'no-pattern' }]
}

/** Render one detector fact. */
function detectorSentence(f: DetectorFact): Sentence {
  const p = { kind: 'detector', ref: f.kind } as const
  switch (f.kind) {
    case 'checkmate':
      return sentence('detect.checkmate', {}, p)
    case 'check':
      return sentence('detect.check', {}, p)
    case 'castles':
      return sentence('detect.castles', { side: f.side }, p)
    case 'recaptures':
      return sentence('detect.recaptures', { piece: f.piece, square: f.square }, p)
    case 'captures':
      return sentence('detect.captures', { piece: f.piece, square: f.square, enPassant: f.enPassant }, p)
    case 'threat':
      return sentence('detect.threat', { piece: f.piece, square: f.square, undefended: f.undefended, captureSan: f.captureSan }, p)
    case 'pawn-break':
      return sentence('detect.pawn-break', { targets: f.targets }, p)
    case 'develops':
      return sentence('detect.develops', { piece: f.piece, square: f.square }, p)
    case 'attacks':
      return sentence('detect.attacks', { targets: f.targets }, p)
    case 'defends':
      return sentence('detect.defends', { targets: f.targets }, p)
    case 'centre':
      return sentence('detect.centre', { occupies: f.occupies, attacks: f.attacks }, p)
    case 'opens-line':
      return sentence('detect.opens-line', { lines: f.lines }, p)
  }
}

/**
 * Render a list of facts as the card's sentences. Only the first detector
 * fact (by DETECTOR_PRIORITY) becomes the move's reason sentence; the rest
 * stay in the facts. At most one alternative is shown, with a short line.
 */
export function composeExplanation(facts: readonly Fact[]): Composed {
  const book: Sentence[] = []
  const reason: Sentence[] = []
  const tactics: Sentence[] = []
  const engine: Sentence[] = []
  const status: Sentence[] = []
  let engineDetails: Sentence | null = null
  let alternativeShown = false

  const detectors = facts.filter(isDetectorFact)
  const primary = [...detectors].sort((a, b) => DETECTOR_PRIORITY.indexOf(a.kind) - DETECTOR_PRIORITY.indexOf(b.kind))[0]
  if (primary) reason.push(detectorSentence(primary))

  for (const f of facts) {
    switch (f.kind) {
      case 'book':
        book.push(sentence('book.in', { name: f.name }, { kind: 'explorer', ref: 'book.name' }))
        break
      case 'left-book':
        book.push(sentence('book.left', { bookMoves: f.bookMoves }, { kind: 'explorer', ref: 'book.bookMoves' }))
        break
      case 'theory-played':
        book.push(sentence('book.share', { percent: f.percent, database: f.database }, { kind: 'explorer', ref: 'explorer.move.percent' }))
        break
      case 'theory-deviation':
        book.push(
          sentence(
            'book.deviation',
            { theoryMove: f.theoryMove, percent: f.percent, played: f.played, database: f.database },
            { kind: 'explorer', ref: 'explorer.top.percent' },
          ),
        )
        break
      case 'no-book-data':
        book.push(sentence('book.none', {}, { kind: 'explorer', ref: 'book.status' }))
        break
      case 'no-pattern':
        if (!primary) reason.push(sentence('reason.none', {}, { kind: 'detector', ref: 'none' }))
        break
      case 'allows-mate':
        tactics.push(
          sentence(
            'tactic.allows-mate',
            { moves: f.moves, mateMove: f.mateMove },
            f.mateMove ? { kind: 'board-fact', ref: 'facts.mateInOneMoves' } : { kind: 'engine', ref: 'after.eval' },
          ),
        )
        break
      case 'misses-mate':
        tactics.push(sentence('tactic.misses-mate', { moves: f.moves }, { kind: 'engine', ref: 'before.eval' }))
        break
      case 'hanging':
        tactics.push(
          sentence(
            'tactic.hanging',
            { piece: f.piece, square: f.square, undefended: f.undefended, captureSan: f.captureSan },
            { kind: 'board-fact', ref: 'facts.hangingPieces' },
          ),
        )
        break
      case 'missed-capture':
        tactics.push(
          sentence(
            'tactic.missed-capture',
            { piece: f.piece, square: f.square, undefended: f.undefended, captureSan: f.captureSan },
            { kind: 'board-fact', ref: 'facts.winnableCaptures' },
          ),
        )
        break
      case 'top-move':
        engine.push(sentence('engine.top', {}, { kind: 'engine', ref: 'before.bestMove' }))
        break
      case 'alternative':
        if (alternativeShown) break
        alternativeShown = true
        engine.push(
          sentence('engine.prefers', { san: f.san, line: f.line.slice(0, SHORT_LINE_MAX) },{ kind: 'engine', ref: 'before.bestMove' }),
        )
        if (f.line.length > SHORT_LINE_MAX) {
          engineDetails = sentence('engine.details', { line: f.line }, { kind: 'engine', ref: 'before.pv' })
        }
        break
      case 'no-tactic':
        engine.push(sentence('engine.no-tactic', {}, { kind: 'engine', ref: 'after.eval' }))
        break
      case 'not-evaluated':
        status.push(sentence('status.not-evaluated', {}, { kind: 'engine', ref: 'score' }))
        break
      default:
        break // detector facts: handled above
    }
  }
  const sentences = [...book, ...reason, ...tactics, ...engine, ...status]
  return { sentences, text: joinSentences(sentences), engineDetails }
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
  const facts: Fact[] = [...bookFacts(book, played.san), ...moveFacts(fenBefore, input.move, input.previous)]

  const best = before.bestMove
  const playedIsBest = best !== null && best.uci === played.lan

  if (label === 'book') {
    return finish(label, played.san, facts)
  }
  if (!BAD.has(label)) {
    if (playedIsBest) facts.push({ kind: 'top-move' })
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

  // Missed mate (Lichess "MateLost"). Never claimed when the engine's best
  // move was played (the lower evaluation after it then comes from the later
  // search, not from a miss).
  if (
    !playedIsBest &&
    'mate' in prev &&
    prev.mate > 0 &&
    !('mate' in cur && cur.mate > 0) &&
    !('mateGiven' in cur)
  ) {
    reasons.push({ kind: 'misses-mate', moves: prev.mate })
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
    // Never offer the played move as the better alternative.
    facts.push({ kind: 'top-move' }, ...reasons)
  } else {
    facts.push(...reasons)
    if (best) facts.push({ kind: 'alternative', san: best.san, line: before.pv })
  }
  if (reasons.length === 0) facts.push({ kind: 'no-tactic' })
  return finish(label, played.san, facts)
}

function finish(label: MoveClass, playedSan: string, facts: Fact[]): MoveExplanation {
  return { label, playedSan, facts, ...composeExplanation(facts) }
}
