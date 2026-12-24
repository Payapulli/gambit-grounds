/**
 * Plan tag (T-212, M2 section 3): On plan / Neutral / Against the plan for a
 * user move, from the sourced ideas in data/ideas. Independent of the engine
 * label: the tag comes only from the ideas data; the engine is used only for
 * the off-plan safety rule below, never to choose the tag's idea or text.
 *
 * Which ideas apply: every idea whose side is the mover and whose detector
 * fires on the position before the move (src/ideas/registry.ts). When none
 * applies there is no tag and no idea sentence. Ideas for a named variation
 * come before whole-opening ideas (more specific first), then data order.
 *
 * The tag:
 * - On plan: the move is in a matching idea's `onPlan` list.
 * - Against the plan: the move is in a matching idea's `offPlan` list (which
 *   a cited source must support, see src/ideas/validate.ts), it is not on
 *   plan for any matching idea, AND the safety rule holds.
 * - Neutral: every other move in a covered position, including an off-plan
 *   move that fails the safety rule. It gets the soft wording ("Another
 *   common idea here is ...").
 *
 * Safety rule (M2 "Off-plan claims are the riskiest output"): strong wording
 * only when the played move is outside the engine's top OFF_PLAN_TOP_N moves
 * AND more than OFF_PLAN_MIN_LOSS_CP below the best move. Unknown engine data
 * (book move, no score, no top-3 list) never satisfies it.
 *
 * Every sentence is a template from templates.ts filled with the idea's own
 * text, with provenance { kind: 'idea', ref: idea id, source: URL }.
 */
import { Chess } from 'chess.js'
import type { Color } from 'chess.js'
import { loadIdeas } from '../ideas/load'
import { runDetector } from '../ideas/registry'
import type { Idea, Source } from '../ideas/schema'
import type { Eval } from './classify'
import { sentence, type Sentence } from './templates'

/** Strong off-plan wording needs the move to be MORE than this many cp below the best move. */
export const OFF_PLAN_MIN_LOSS_CP = 30
/** Strong off-plan wording needs the move to be outside the engine's top this-many moves. */
export const OFF_PLAN_TOP_N = 3

export type PlanTagKind = 'on-plan' | 'neutral' | 'against'

/** Engine data for the safety rule; any null field means "not known". */
export interface PlanEngineData {
  /** How many cp the played move is below the engine's best move (mover's view). */
  lossCp: number | null
  /** The engine's best moves in SAN, best first (a MultiPV search); null when not known. */
  topMoves: readonly string[] | null
}

export interface PlanTag {
  tag: PlanTagKind
  /** The idea the sentence comes from. */
  ideaId: string
  /** URL of the cited source the sentence rests on (also in `sentence.provenance.source`). */
  source: string
  /** True when the move is off-plan for this idea but the safety rule did not hold (soft wording). */
  softened: boolean
  sentence: Sentence
}

const stripSan = (san: string): string => san.replace(/[+#]+$/, '')

function moverOf(fen: string): Color {
  return new Chess(fen).turn()
}

const SIDE: Record<Color, Idea['side']> = { w: 'white', b: 'black' }

/** Ideas for the side to move whose detector fires on `fen`, most specific first. */
export function matchingIdeas(fen: string, ideas: readonly Idea[] = loadIdeas()): Idea[] {
  const side = SIDE[moverOf(fen)]
  const hits = ideas.filter((i) => i.side === side && runDetector(i.detector, fen))
  return hits.map((idea, n) => ({ idea, n })).sort((a, b) => Number(a.idea.variation === null) - Number(b.idea.variation === null) || a.n - b.n).map((x) => x.idea)
}

const ON = (idea: Idea, san: string) => idea.onPlan.some((m) => stripSan(m.san) === san)
const OFF = (idea: Idea, san: string) => idea.offPlan.find((m) => stripSan(m.san) === san)

/**
 * The safety rule: true only when the played move is known to be outside the
 * engine's top OFF_PLAN_TOP_N moves AND known to be more than
 * OFF_PLAN_MIN_LOSS_CP below the best move.
 */
export function offPlanSafetyRule(playedSan: string, engine: PlanEngineData | null): boolean {
  if (!engine || engine.lossCp === null || engine.topMoves === null) return false
  if (!(engine.lossCp > OFF_PLAN_MIN_LOSS_CP)) return false
  const top = engine.topMoves.slice(0, OFF_PLAN_TOP_N).map(stripSan)
  // Fewer lines than asked for: the move cannot be shown to be outside the top N.
  if (top.length < OFF_PLAN_TOP_N) return false
  return !top.includes(stripSan(playedSan))
}

function sourceFor(idea: Idea, supports: Source['supports']): string {
  return (idea.sources.find((s) => s.supports === supports) ?? idea.sources[0]).url
}

/** SAN of `move` in `fenBefore`; throws on an illegal move. */
function playedSan(fenBefore: string, move: string | { from: string; to: string; promotion?: string }): string {
  return stripSan(new Chess(fenBefore).move(move).san)
}

/** True when the move is off-plan for a matching idea and on-plan for none (so the safety rule matters). */
export function isOffPlanCandidate(
  fenBefore: string,
  move: string | { from: string; to: string; promotion?: string },
  ideas: readonly Idea[] = loadIdeas(),
): boolean {
  const ideasHere = matchingIdeas(fenBefore, ideas)
  const san = playedSan(fenBefore, move)
  return !ideasHere.some((i) => ON(i, san)) && ideasHere.some((i) => OFF(i, san) !== undefined)
}

/**
 * The plan tag for a move, or null when no idea's detector matches the
 * position before it. `engine` is used only for the safety rule.
 */
export function planTag(
  fenBefore: string,
  move: string | { from: string; to: string; promotion?: string },
  engine: PlanEngineData | null,
  ideas: readonly Idea[] = loadIdeas(),
): PlanTag | null {
  const ideasHere = matchingIdeas(fenBefore, ideas)
  if (ideasHere.length === 0) return null
  const san = playedSan(fenBefore, move)

  const on = ideasHere.find((i) => ON(i, san))
  if (on) {
    const source = sourceFor(on, 'plan')
    return {
      tag: 'on-plan',
      ideaId: on.id,
      source,
      softened: false,
      sentence: sentence('plan.on', { plan: on.plan }, { kind: 'idea', ref: on.id, source }),
    }
  }

  const off = ideasHere.find((i) => OFF(i, san) !== undefined)
  if (off && offPlanSafetyRule(san, engine)) {
    const source = sourceFor(off, 'offPlan')
    return {
      tag: 'against',
      ideaId: off.id,
      source,
      softened: false,
      sentence: sentence('plan.against', { plan: off.plan, note: OFF(off, san)?.note ?? null }, { kind: 'idea', ref: off.id, source }),
    }
  }

  // Soft wording: the off-plan idea if there is one, else the most specific idea.
  const idea = off ?? ideasHere[0]
  const source = sourceFor(idea, 'plan')
  // Name only the idea's on-plan moves that are legal in this position.
  const legal = new Set(new Chess(fenBefore).moves().map(stripSan))
  const moves = idea.onPlan.map((m) => stripSan(m.san)).filter((s) => legal.has(s))
  return {
    tag: 'neutral',
    ideaId: idea.id,
    source,
    softened: off !== undefined,
    sentence: sentence('plan.neutral', { side: idea.side, moves, plan: idea.plan }, { kind: 'idea', ref: idea.id, source }),
  }
}

/** Mate scores count as +-(MATE_SCORE_CP - distance) for the cp loss. */
const MATE_SCORE_CP = 100_000

function moverCp(e: Eval, mover: Color): number {
  if ('mated' in e) return e.mated === mover ? -MATE_SCORE_CP : MATE_SCORE_CP
  const sign = mover === 'w' ? 1 : -1
  if ('cp' in e) return e.cp * sign
  return sign * Math.sign(e.mate) * (MATE_SCORE_CP - Math.abs(e.mate))
}

/**
 * How many cp the played move is below the engine's best move, from the
 * mover's view: the evaluation before the move (best line) minus the
 * evaluation after it. Both evaluations are White's view (classify.ts Eval).
 */
export function lossCp(before: Eval, after: Eval, mover: Color): number {
  return moverCp(before, mover) - moverCp(after, mover)
}
