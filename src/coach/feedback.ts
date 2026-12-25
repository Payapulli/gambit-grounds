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
 * All explanation text comes from the templates in templates.ts (via
 * explain.ts composeExplanation); nothing is invented.
 */
import type { Analysis } from '../engine/engine'
import { engineView, type BookInfo, type Eval, type MoveClass } from './classify'
import {
  bookFacts,
  composeExplanation,
  explainMove,
  moveFacts,
  REASON_KINDS,
  type Fact,
  type MoveExplanation,
  type MoveExplanationInput,
  type PreviousMove,
} from './explain'
import { isOffPlanCandidate, lossCp, OFF_PLAN_MIN_LOSS_CP, planTag, type PlanEngineData, type PlanTag } from './plan'
import { joinSentences, renderTemplate, type Sentence } from './templates'

/** Shown for a book position whose book data has no name. */
export const UNNAMED_BOOK = 'book, unnamed'
export const NOT_EVALUATED_TEXT = renderTemplate('status.not-evaluated', {})

interface CardContent {
  /** Sentences of the main text, each with template ID, inputs and provenance. */
  sentences: Sentence[]
  text: string
  /** Long engine line for the collapsed "engine details" section; null when none. */
  engineDetails: Sentence | null
  /**
   * Plan tag from the sourced ideas (T-212, src/coach/plan.ts), independent
   * of the label; null when no idea matches the position. Its sentence is the
   * last entry of `sentences` (the card's "Idea" slot).
   */
  plan: PlanTag | null
}

/** Add the plan tag (if any) to composed card content. */
function withPlan<T extends { sentences: Sentence[]; text: string; engineDetails: Sentence | null }>(
  content: T,
  plan: PlanTag | null,
): T & { plan: PlanTag | null } {
  if (!plan) return { ...content, plan: null }
  const sentences = [...content.sentences, plan.sentence]
  return { ...content, sentences, text: joinSentences(sentences), plan }
}

export type MoveFeedback =
  | ({
      kind: 'evaluated'
      label: MoveClass
      playedSan: string
      facts: Fact[]
      /** Opening name for a book move (`UNNAMED_BOOK` when the book has none); null otherwise. */
      opening: string | null
      book: BookInfo
    } & CardContent)
  | ({ kind: 'not-evaluated'; playedSan: string; book: BookInfo } & CardContent)

export interface FeedbackInput {
  fenBefore: string
  playedSan: string
  move: MoveExplanationInput['move']
  book: BookInfo
  /** Analysis of the position before the move; null if unavailable. */
  before: Analysis | null
  /** Analysis of the position after the move; null if unavailable. */
  after: Analysis | null
  /** The opponent's previous move, if any (recapture detection). */
  previous?: PreviousMove
  /**
   * The engine's top moves (SAN, best first) in the position before the move,
   * from a MultiPV search; only needed for the plan tag's off-plan safety
   * rule (see `needsTopMoves`). Missing/null = not known (soft wording).
   */
  topMoves?: readonly string[] | null
}

/** Where a book move was played, so its board facts can be detected (optional). */
export interface MovePosition {
  fenBefore: string
  move: MoveExplanationInput['move']
  previous?: PreviousMove
}

export type ExplainFn = (input: MoveExplanationInput) => MoveExplanation

/** Display name of a book position. */
export function openingLabel(name: string | null): string {
  return name ?? UNNAMED_BOOK
}

/** Feedback for a move that keeps the game in book (no engine needed). */
export function bookFeedback(playedSan: string, book: BookInfo, position?: MovePosition): MoveFeedback {
  const facts: Fact[] = bookFacts(book, playedSan)
  if (position) facts.push(...moveFacts(position.fenBefore, position.move, position.previous))
  // No engine data for a book move: the plan tag can only use soft off-plan wording.
  const plan = position ? planTag(position.fenBefore, position.move, null) : null
  return {
    kind: 'evaluated',
    label: 'book',
    playedSan,
    facts,
    ...withPlan(composeExplanation(facts), plan),
    opening: openingLabel(book.name),
    book,
  }
}

function notEvaluated(input: FeedbackInput): MoveFeedback {
  const facts: Fact[] = [...bookFacts(input.book, input.playedSan), ...moveFacts(input.fenBefore, input.move, input.previous), { kind: 'not-evaluated' }]
  const plan = planTag(input.fenBefore, input.move, null)
  return { kind: 'not-evaluated', playedSan: input.playedSan, book: input.book, ...withPlan(composeExplanation(facts), plan) }
}

/**
 * Engine data for the plan tag's safety rule, or null when the analyses
 * have no usable score. `lossCp` = best-line evaluation before the move minus
 * the evaluation after it (mover's view).
 */
export function planEngineData(input: FeedbackInput): PlanEngineData | null {
  const { before, after } = input
  if (!before || !after || before.score === null || after.score === null) return null
  const vb = engineView(before)
  const va = engineView(after)
  if (!vb || !va) return null
  const mover = input.fenBefore.split(' ')[1] === 'b' ? 'b' : 'w'
  return { lossCp: lossCp(vb.eval, va.eval, mover), topMoves: input.topMoves ?? null }
}

/**
 * True when the plan tag's safety rule depends on the engine's top moves:
 * the move is out of book, off-plan for a matching idea (and on-plan for
 * none), and more than OFF_PLAN_MIN_LOSS_CP below the best move. Only then
 * does the session run the extra MultiPV search (src/coach/session.ts).
 */
export function needsTopMoves(input: FeedbackInput): boolean {
  if (input.book.status === 'in-book') return false
  const e = planEngineData(input)
  if (!e || e.lossCp === null || !(e.lossCp > OFF_PLAN_MIN_LOSS_CP)) return false
  return isOffPlanCandidate(input.fenBefore, input.move)
}

/** Mate facts that compare the two searches (see the module comment). */
function dependsOnBothSearches(f: Fact): boolean {
  if (f.kind === 'misses-mate') return true
  // Kept only when chess.js named the mating move (a verified mate in 1).
  if (f.kind === 'allows-mate') return !(f.moves === 1 && f.mateMove !== null)
  return false
}

/**
 * Drop mate claims the two searches disagree on (the search after the move
 * was shallower). If no concrete reason is left, the plain "reason not
 * determined" sentence is added (the alternative move, if any, stays).
 */
export function dropUnreliableMateFacts(facts: readonly Fact[]): Fact[] {
  if (!facts.some(dependsOnBothSearches)) return [...facts]
  const kept = facts.filter((f) => !dependsOnBothSearches(f))
  if (kept.some((f) => REASON_KINDS.has(f.kind))) return kept
  if (!kept.some((f) => f.kind === 'no-tactic')) kept.push({ kind: 'no-tactic' })
  return kept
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
  if (input.book.status === 'in-book') {
    return bookFeedback(input.playedSan, input.book, { fenBefore: input.fenBefore, move: input.move, previous: input.previous })
  }
  const { before, after } = input
  if (!before || !after || before.score === null || after.score === null) return notEvaluated(input)
  const vb = engineView(before)
  const va = engineView(after)
  if (!vb || !va) return notEvaluated(input)
  const e = explain({
    fenBefore: input.fenBefore,
    move: input.move,
    before: vb,
    after: va,
    book: input.book,
    previous: input.previous,
  })
  const shallower = after.depth < before.depth
  const facts = shallower ? dropUnreliableMateFacts(e.facts) : e.facts
  if (shallower && labelRestsOnEngineMate(vb.eval, va.eval, facts)) {
    // T-202: the label came from the Lichess mate rules on an engine mate
    // score that the two searches cannot confirm against each other. There
    // is no cp score on the mate side to recompute it from, so the label is
    // withheld (shown as "Not evaluated"); the remaining verified facts stay.
    // No trusted engine data either: soft off-plan wording only.
    // T-412: with no label there is no "lower evaluation" to explain, so the
    // "reason not determined" fallback (and any eval swing) is not shown.
    const plan = planTag(input.fenBefore, input.move, null)
    const shown = facts.filter((f) => f.kind !== 'no-tactic')
    return { kind: 'not-evaluated', playedSan: e.playedSan, book: input.book, ...withPlan(composeExplanation(shown), plan) }
  }
  // The tag is computed from the ideas data, independent of e.label.
  const plan = planTag(input.fenBefore, input.move, planEngineData(input))
  return {
    kind: 'evaluated',
    label: e.label,
    playedSan: e.playedSan,
    facts,
    ...withPlan(composeExplanation(facts), plan),
    opening: null,
    book: input.book,
  }
}
