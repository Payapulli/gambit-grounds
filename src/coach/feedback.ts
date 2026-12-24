/**
 * Move feedback for the UI: the guard layer between engine analyses and the
 * classifier/explainer (T-107).
 *
 * - A move that keeps the game in book gets `book` feedback straight from the
 *   book data; no engine analysis is needed.
 * - classify/explain are never called when either Analysis has no usable
 *   score (`score === null`, or `mate 0` that the game status does not
 *   confirm): the move is shown as "not evaluated" instead.
 * - Search depth check: `Analysis.depth` can differ between the search before
 *   and the one after the move (see pickInfo in src/engine/engine.ts). When
 *   the search after the move is shallower, the two searches' mate claims
 *   cannot be trusted against each other, so "Misses mate" and engine-only
 *   "Allows mate" facts are dropped. An "Allows mate in 1" whose mating move
 *   chess.js confirms (facts.ts) does not depend on search depth and is kept.
 *   If the label itself rests on an engine mate score that is not verified
 *   that way, it is withheld ("not evaluated"), never kept from a dropped
 *   mate claim (T-202).
 * - A book position whose name is null is shown as "book, unnamed".
 *
 * All text comes from the fixed templates in explain.ts plus the two fixed
 * sentences below; nothing is invented.
 */
import type { Analysis } from '../engine/engine'
import { engineView, type BookInfo, type Eval, type MoveClass } from './classify'
import { explainMove, renderFact, type Fact, type MoveExplanation, type MoveExplanationInput } from './explain'

/** Shown for a book position whose book data has no name. */
export const UNNAMED_BOOK = 'book, unnamed'
export const NOT_EVALUATED_TEXT = 'Not evaluated: the engine returned no usable score for this move.'

export type MoveFeedback =
  | {
      kind: 'evaluated'
      label: MoveClass
      playedSan: string
      facts: Fact[]
      text: string
      /** Opening name for a book move (`UNNAMED_BOOK` when the book has none); null otherwise. */
      opening: string | null
      book: BookInfo
    }
  | { kind: 'not-evaluated'; playedSan: string; text: string; book: BookInfo }

export interface FeedbackInput {
  fenBefore: string
  playedSan: string
  move: MoveExplanationInput['move']
  book: BookInfo
  /** Analysis of the position before the move; null if unavailable. */
  before: Analysis | null
  /** Analysis of the position after the move; null if unavailable. */
  after: Analysis | null
}

export type ExplainFn = (input: MoveExplanationInput) => MoveExplanation

/** Display name of a book position. */
export function openingLabel(name: string | null): string {
  return name ?? UNNAMED_BOOK
}

/** Feedback for a move that keeps the game in book (no engine needed). */
export function bookFeedback(playedSan: string, book: BookInfo): MoveFeedback {
  const facts: Fact[] = [{ kind: 'book', name: book.name }]
  return {
    kind: 'evaluated',
    label: 'book',
    playedSan,
    facts,
    text: facts.map(renderFact).join(' '),
    opening: openingLabel(book.name),
    book,
  }
}

function notEvaluated(input: FeedbackInput): MoveFeedback {
  const bookFact: Fact =
    input.book.status === 'in-book'
      ? { kind: 'book', name: input.book.name }
      : { kind: 'no-book-data', bookMoves: input.book.bookMoves }
  return {
    kind: 'not-evaluated',
    playedSan: input.playedSan,
    text: `${renderFact(bookFact)} ${NOT_EVALUATED_TEXT}`,
    book: input.book,
  }
}

/** Mate facts that compare the two searches (see the module comment). */
function dependsOnBothSearches(f: Fact): boolean {
  if (f.kind === 'misses-mate') return true
  // Kept only when chess.js named the mating move (a verified mate in 1).
  if (f.kind === 'allows-mate') return !(f.moves === 1 && f.mateMove !== null)
  return false
}

const REASON_KINDS: ReadonlySet<Fact['kind']> = new Set(['allows-mate', 'misses-mate', 'hanging', 'missed-capture'])

/**
 * Drop mate claims the two searches disagree on (the search after the move
 * was shallower). If no concrete reason is left, the text falls back to the
 * plain "reason not determined" template.
 */
export function dropUnreliableMateFacts(facts: readonly Fact[]): Fact[] {
  if (!facts.some(dependsOnBothSearches)) return [...facts]
  const kept = facts.filter((f) => !dependsOnBothSearches(f))
  if (kept.some((f) => REASON_KINDS.has(f.kind))) return kept
  const better = kept.find((f): f is Extract<Fact, { kind: 'better' }> => f.kind === 'better')
  const out = kept.filter((f) => f.kind !== 'better')
  if (!out.some((f) => f.kind === 'reason-not-determined')) {
    out.push(
      out.some((f) => f.kind === 'top-move')
        ? { kind: 'reason-not-determined', engineMove: null, line: [] }
        : { kind: 'reason-not-determined', engineMove: better?.san ?? null, line: better?.line ?? [] },
    )
  }
  return out
}

/**
 * True when the engine judgement for these evaluations is not a pure cp
 * comparison (one side is an engine `mate` score, so lila's MateAdvice rules
 * decide the label) and no kept fact verifies that mate on the board. A
 * `mated` evaluation is the game status (chess.js), not a search result, and
 * a kept "Allows mate in 1 (move)" fact is chess.js-verified, so neither
 * counts as an unconfirmed engine claim.
 */
function labelRestsOnEngineMate(before: Eval, after: Eval, keptFacts: readonly Fact[]): boolean {
  if (!('mate' in before) && !('mate' in after)) return false
  const verifiedMateInOne = keptFacts.some((f) => f.kind === 'allows-mate' && f.moves === 1 && f.mateMove !== null)
  if (verifiedMateInOne && !('mate' in before)) return false
  return true
}

/**
 * Feedback for one played move. Never calls `explain` (and so never
 * classifies) unless both analyses have a usable score. When the search after
 * the move is shallower and the label rests on an engine mate score, the
 * label is withheld (T-202): never kept from a dropped mate claim.
 */
export function moveFeedback(input: FeedbackInput, explain: ExplainFn = explainMove): MoveFeedback {
  if (input.book.status === 'in-book') return bookFeedback(input.playedSan, input.book)
  const { before, after } = input
  if (!before || !after || before.score === null || after.score === null) return notEvaluated(input)
  const vb = engineView(before)
  const va = engineView(after)
  if (!vb || !va) return notEvaluated(input)
  const e = explain({ fenBefore: input.fenBefore, move: input.move, before: vb, after: va, book: input.book })
  const shallower = after.depth < before.depth
  const facts = shallower ? dropUnreliableMateFacts(e.facts) : e.facts
  if (shallower && labelRestsOnEngineMate(vb.eval, va.eval, facts)) {
    // T-202: the label came from the Lichess mate rules on an engine mate
    // score that the two searches cannot confirm against each other. There
    // is no cp score on the mate side to recompute it from, so the label is
    // withheld (shown as "Not evaluated"); the remaining verified facts stay.
    return {
      kind: 'not-evaluated',
      playedSan: e.playedSan,
      text: facts.map(renderFact).join(' '),
      book: input.book,
    }
  }
  return {
    kind: 'evaluated',
    label: e.label,
    playedSan: e.playedSan,
    facts,
    text: facts.map(renderFact).join(' '),
    opening: null,
    book: input.book,
  }
}
