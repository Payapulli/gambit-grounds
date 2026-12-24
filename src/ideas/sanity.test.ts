import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import badMove from './fixtures/bad-move.test-only.json'
import sample from './fixtures/sample.test-only.json'
import { judgeTarget, MATE_CP, moverCp, SANITY_BUDGET, SANITY_MAX_LOSS_CP, sanityTargets, type EngineResult } from './sanity'
import type { IdeasFile } from './schema'

/** Pure logic only; the real-engine run is e2e/ideas-sanity.spec.ts. Scores here are made-up test inputs. */
const targets = sanityTargets(sample as IdeasFile, 'sample')
const t = targets[0]
const res = (score: EngineResult['score'], bestMoveSan: string | null = 'd3', extra: Partial<EngineResult> = {}): EngineResult => ({
  score,
  bestMoveSan,
  depth: 18,
  ...extra,
})

describe('sanity setting', () => {
  it('is fixed at depth 18 with a time cap, threshold 50 cp', () => {
    expect(SANITY_BUDGET).toEqual({ depth: 18, maxTimeMs: 20_000 })
    expect(SANITY_MAX_LOSS_CP).toBe(50)
  })
})

describe('sanityTargets', () => {
  it('lists each legal on-plan move of each positive example with the position after it', () => {
    expect(targets).toHaveLength(1)
    expect(t).toMatchObject({ ideaId: 'test-only-castle-kingside', exampleIndex: 0, san: 'O-O' })
    const g = new Chess(t.fen)
    g.move('O-O')
    expect(t.fenAfter).toBe(g.fen())
    expect(sanityTargets(badMove as IdeasFile, 'bad')[0].san).toBe('Qg4')
  })
})

describe('moverCp', () => {
  it('flips White-view scores for Black and maps mates beyond any cp', () => {
    expect(moverCp({ cp: 30 }, 'w', t.fen)).toBe(30)
    expect(moverCp({ cp: 30 }, 'b', t.fen)).toBe(-30)
    expect(moverCp({ mate: 3 }, 'w', t.fen)).toBe(MATE_CP - 3)
    expect(moverCp({ mate: -2 }, 'w', t.fen)).toBe(-(MATE_CP - 2))
  })
  it('resolves mate 0 from the side to move (it is checkmated)', () => {
    const mated = new Chess()
    for (const m of ['f3', 'e5', 'g4', 'Qh4#']) mated.move(m)
    expect(moverCp({ mate: 0 }, 'b', mated.fen())).toBe(MATE_CP)
    expect(moverCp({ mate: 0 }, 'w', mated.fen())).toBe(-MATE_CP)
  })
})

describe('judgeTarget', () => {
  it('passes at exactly 50 cp loss and fails at 51', () => {
    expect(judgeTarget(t, res({ cp: 40 }), res({ cp: -10 }))).toMatchObject({ pass: true, loss: 50 })
    expect(judgeTarget(t, res({ cp: 40 }), res({ cp: -11 }))).toMatchObject({ pass: false, loss: 51 })
  })
  it('passes the engine best move with loss 0', () => {
    expect(judgeTarget(t, res({ cp: 40 }, 'O-O'), res({ cp: -500 }))).toMatchObject({ pass: true, loss: 0 })
  })
  it('fails when a search stopped before the target depth or gave no score', () => {
    expect(judgeTarget(t, res({ cp: 40 }, 'O-O', { depth: 12, targetDepth: 18 }), res({ cp: 40 })).pass).toBe(false)
    expect(judgeTarget(t, res({ cp: 40 }), res({ cp: 40 }, null, { depth: 12, targetDepth: 18 })).pass).toBe(false)
    expect(judgeTarget(t, res(null), res({ cp: 0 })).pass).toBe(false)
  })
  it('fails a move that allows a forced mate', () => {
    expect(judgeTarget(t, res({ cp: 40 }), res({ mate: -5 })).pass).toBe(false)
  })
})
