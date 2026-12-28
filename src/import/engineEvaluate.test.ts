import { describe, expect, it } from 'vitest'
import type { Analysis, AnalyseOptions, Budget } from '../engine/engine'
import type { Score } from '../engine/uci'
import { REPERTOIRE_ENGINE_BUDGET } from '../repertoire/tree'
import { createEvaluator, EVALUATE_BUDGET, EVALUATE_OPTIONS, toSideToMove, type EvalEngine } from './engineEvaluate'

const WHITE = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const BLACK = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'

function fake(score: Score | null, calls: { fen: string; budget?: Budget; options?: AnalyseOptions }[], fail = false): { engine: EvalEngine; disposed: () => boolean; created: () => number } {
  let disposed = false
  return {
    engine: {
      async analyse(fen, budget, options) {
        calls.push({ fen, budget, options })
        if (fail) throw new Error('boom')
        return { fen, score, bestMove: null, pv: [] } as unknown as Analysis
      },
      dispose() {
        disposed = true
      },
    },
    disposed: () => disposed,
    created: () => 1,
  }
}

describe('production EvaluateFn (T-702)', () => {
  it('sends exactly the D44 budget: depth 16, 1.5M nodes, MultiPV 3', () => {
    expect(EVALUATE_BUDGET).toEqual({ depth: REPERTOIRE_ENGINE_BUDGET.depth, nodes: REPERTOIRE_ENGINE_BUDGET.nodes })
    expect(EVALUATE_BUDGET).toEqual({ depth: 16, nodes: 1_500_000 })
    expect(EVALUATE_OPTIONS).toEqual({ multiPv: 3 })
    const calls: { fen: string; budget?: Budget; options?: AnalyseOptions }[] = []
    const f = fake({ cp: 30 }, calls)
    const ev = createEvaluator(() => f.engine)
    return ev.evaluate(WHITE).then(() => {
      expect(calls).toEqual([{ fen: WHITE, budget: { depth: 16, nodes: 1_500_000 }, options: { multiPv: 3 } }])
    })
  })

  it('turns the White-view score into the side-to-move view', async () => {
    expect(toSideToMove({ cp: 30 }, WHITE)).toEqual({ cp: 30 })
    expect(toSideToMove({ cp: 30 }, BLACK)).toEqual({ cp: -30 })
    expect(toSideToMove({ mate: 3 }, BLACK)).toEqual({ mate: -3 })
    const ev = createEvaluator(() => fake({ cp: 50 }, []).engine)
    expect(await ev.evaluate(BLACK)).toEqual({ cp: -50 })
  })

  it('gives null (never a guess) when the engine has no score or fails', async () => {
    expect(await createEvaluator(() => fake(null, []).engine).evaluate(WHITE)).toBeNull()
    expect(await createEvaluator(() => fake({ cp: 1 }, [], true).engine).evaluate(WHITE)).toBeNull()
  })

  it('creates the engine only when asked and disposes it once', async () => {
    let created = 0
    const f = fake({ cp: 0 }, [])
    const ev = createEvaluator(() => {
      created++
      return f.engine
    })
    ev.dispose()
    expect(created).toBe(0)
    expect(await ev.evaluate(WHITE)).toBeNull()
    expect(created).toBe(0)
    const g = fake({ cp: 0 }, [])
    const ev2 = createEvaluator(() => {
      created++
      return g.engine
    })
    await ev2.evaluate(WHITE)
    await ev2.evaluate(BLACK)
    expect(created).toBe(1)
    ev2.dispose()
    expect(g.disposed()).toBe(true)
  })
})
