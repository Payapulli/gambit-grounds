/**
 * Engine sanity check for ideas (T-209, M2 section 3): in every positive
 * example of an idea, every on-plan move that is legal there must be no worse
 * than SANITY_MAX_LOSS_CP below the engine's best move.
 *
 * This module is pure (no engine): it lists what to analyse
 * (`sanityTargets`) and judges the scores (`judgeTarget`). The real-engine
 * run is e2e/ideas-sanity.spec.ts (`npm run ideas:sanity`), which records the
 * fixed engine setting `SANITY_BUDGET` in its output.
 *
 * Method: analyse the example position (best move B, score S_best) and the
 * position after the on-plan move M (score S_after), both at the same fixed
 * depth. loss = S_best - S_after, both from the mover's point of view. When M
 * is the engine's best move B it passes with loss 0 (it is the best move by
 * definition at this setting).
 */
import { Chess } from 'chess.js'
import type { Budget } from '../engine/engine'
import type { IdeasFile } from './schema'

export const SANITY_MAX_LOSS_CP = 50

/**
 * Fixed analysis setting for the sanity harness: depth 18 (the classification
 * depth of ANALYSIS_BUDGET in src/coach/session.ts) with a generous time cap;
 * a search the cap stops before depth 18 fails the check rather than being
 * judged at a shallower depth.
 */
export const SANITY_BUDGET: Budget = { depth: 18, maxTimeMs: 20_000 }

/** Mate scores map to +-(MATE_CP - distance), far beyond any cp score. */
export const MATE_CP = 100_000

export interface SanityTarget {
  file: string
  ideaId: string
  exampleIndex: number
  fen: string
  san: string
  fenAfter: string
}

/** Every (positive example, legal on-plan move) pair of every idea in a file. */
export function sanityTargets(file: IdeasFile, fileName: string): SanityTarget[] {
  const out: SanityTarget[] = []
  for (const idea of file.ideas) {
    idea.examples.positive.forEach((ex, exampleIndex) => {
      for (const m of idea.onPlan) {
        const g = new Chess(ex.fen)
        try {
          g.move(m.san)
        } catch {
          continue // not legal in this example (the validator requires at least one that is)
        }
        out.push({ file: fileName, ideaId: idea.id, exampleIndex, fen: ex.fen, san: m.san, fenAfter: g.fen() })
      }
    })
  }
  return out
}

/** A White-view engine score as returned by src/engine/engine.ts. */
export type WhiteScore = { cp: number } | { mate: number }

/**
 * Score in centipawns from `mover`'s point of view. `fen` is the analysed
 * position; it resolves UCI `mate 0` (the side to move there is checkmated).
 */
export function moverCp(score: WhiteScore, mover: 'w' | 'b', fen: string): number {
  const sign = mover === 'w' ? 1 : -1
  if ('cp' in score) return score.cp * sign
  if (score.mate === 0) {
    const mated = new Chess(fen).turn()
    return mated === mover ? -MATE_CP : MATE_CP
  }
  const white = Math.sign(score.mate) * (MATE_CP - Math.abs(score.mate))
  return white * sign
}

export interface EngineResult {
  score: WhiteScore | null
  bestMoveSan: string | null
  depth: number
  /** Set when the search stopped before the requested depth. */
  targetDepth?: number
}

export interface SanityVerdict {
  pass: boolean
  /** cp below the best move, from the mover's view; null if not measurable. */
  loss: number | null
  reason: string
}

export function judgeTarget(t: SanityTarget, before: EngineResult, after: EngineResult): SanityVerdict {
  for (const [name, r] of [
    ['example position', before],
    ['position after the move', after],
  ] as const) {
    if (r.targetDepth !== undefined) return { pass: false, loss: null, reason: `${name}: search stopped at depth ${r.depth} before depth ${r.targetDepth}` }
  }
  if (before.bestMoveSan !== null && before.bestMoveSan === t.san) return { pass: true, loss: 0, reason: 'the engine best move' }
  if (before.score === null || after.score === null) return { pass: false, loss: null, reason: 'engine gave no score' }
  const mover = new Chess(t.fen).turn()
  const loss = moverCp(before.score, mover, t.fen) - moverCp(after.score, mover, t.fenAfter)
  return loss <= SANITY_MAX_LOSS_CP
    ? { pass: true, loss, reason: `loss ${loss} cp <= ${SANITY_MAX_LOSS_CP}` }
    : { pass: false, loss, reason: `loss ${loss} cp > ${SANITY_MAX_LOSS_CP} (best ${before.bestMoveSan ?? '?'})` }
}
