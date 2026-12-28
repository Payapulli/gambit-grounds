/**
 * The production EvaluateFn for the real-game signal (T-702, D49 T-701
 * addendum): one search per position at the D44 top-3 budget (depth 16, 1.5M
 * nodes, MultiPV 3; the engine clears its hash before every analysis), the
 * best line's score turned into the side-to-move view realSignal.ts expects.
 * No React; the engine is injected (tests pass a fake).
 */
import type { Analysis, AnalyseOptions, Budget } from '../engine/engine'
import type { Score } from '../engine/uci'
import { REPERTOIRE_ENGINE_BUDGET } from '../repertoire/tree'
import type { EvaluateFn } from './realSignal'

/** The part of Engine this needs. */
export interface EvalEngine {
  analyse(fen: string, budget?: Budget, options?: AnalyseOptions): Promise<Analysis>
  dispose(): void
}

/** The exact budget and MultiPV of every search (checked by a test). */
export const EVALUATE_BUDGET: Budget = { depth: REPERTOIRE_ENGINE_BUDGET.depth, nodes: REPERTOIRE_ENGINE_BUDGET.nodes }
export const EVALUATE_OPTIONS: AnalyseOptions = { multiPv: REPERTOIRE_ENGINE_BUDGET.multiPv }

/** A White-view score as the side to move sees it. */
export function toSideToMove(score: Score, fen: string): Score {
  const blackToMove = fen.split(' ')[1] === 'b'
  if (!blackToMove) return score
  return 'mate' in score ? { mate: -score.mate } : { cp: -score.cp }
}

export interface Evaluator {
  evaluate: EvaluateFn
  dispose(): void
}

/** The engine is created on the first evaluation and released by dispose(). A failed search gives null (never stored, tried again later). */
export function createEvaluator(createEngine: () => EvalEngine): Evaluator {
  let engine: EvalEngine | null = null
  let disposed = false
  return {
    async evaluate(fen: string): Promise<Score | null> {
      if (disposed) return null
      try {
        engine ??= createEngine()
        const a = await engine.analyse(fen, EVALUATE_BUDGET, EVALUATE_OPTIONS)
        return a.score === null ? null : toSideToMove(a.score, fen)
      } catch {
        return null
      }
    },
    dispose() {
      disposed = true
      engine?.dispose()
      engine = null
    },
  }
}
