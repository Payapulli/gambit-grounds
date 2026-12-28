import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { InMemoryProgressStore } from '../progress/memory'
import { REPERTOIRE_OPENINGS } from '../repertoire/openings'
import type { LineTree } from '../repertoire/types'
import { computeRealGameSignal } from './realSignal'

const loadTree = (id: string): LineTree =>
  JSON.parse(readFileSync(new URL(`../../data/repertoire/${id}.tree.json`, import.meta.url), 'utf8')) as LineTree

/** T-702 follow-ups of the T-701 review: a partial tree set does not throw, and the evaluator is not called when there is nothing to evaluate. */
describe('computeRealGameSignal', () => {
  it('returns no signal (instead of throwing) when not all trees are passed', async () => {
    const store = new InMemoryProgressStore()
    store.mergeImportedGames(
      'synthetic',
      [{ url: 'https://www.chess.com/game/live/1', userColor: 'white', result: 'win', timeClass: 'rapid', date: '2026-12-20', opponentRating: null, sanPlies: ['e4', 'e5', 'Nc3'] }],
      '2026-12-20T00:00:00Z',
    )
    let calls = 0
    const out = await computeRealGameSignal(store, [loadTree('vienna')], async () => {
      calls++
      return null
    })
    expect(out).toEqual({})
    expect(calls).toBe(0)
  })

  it('with no imported games the engine is never asked', async () => {
    const trees = REPERTOIRE_OPENINGS.map((o) => loadTree(o.id))
    let calls = 0
    await computeRealGameSignal(new InMemoryProgressStore(), trees, async () => {
      calls++
      return null
    })
    expect(calls).toBe(0)
  })
})
