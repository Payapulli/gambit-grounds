import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { normaliseFen } from '../openings/book'
import { judgeMove } from './strength'
import { fenAfter } from './testFixtures'
import type { LineTree } from './types'

/*
 * T-606 fail-first: the owner played 1.e4 e5 2.Nc3 Nf6 3.f4 (the Vienna
 * Gambit) in Daily Lines. Before T-606 the committed tree's item there
 * accepted only [Bc4, Nf3] (the engine top 3 at depth 16 is Nf3, Bc4, d4), so
 * 3.f4 was never `correct` and the drill did not continue into the gambit.
 * After T-606 f4 is a preferred move (data/repertoire/openings.json `prefer`)
 * and the committed tree continues along the masters snapshot.
 */
const tree = JSON.parse(readFileSync(new URL('../../data/repertoire/vienna.tree.json', import.meta.url), 'utf8')) as LineTree
const key = (sans: string[]): string => normaliseFen(fenAfter(sans))
const itemAt = (sans: string[]) => tree.items.find((i) => i.key === key(sans))

describe('T-606: the Vienna Gambit 3.f4 is a repertoire move', () => {
  const falkbeer = ['e4', 'e5', 'Nc3', 'Nf6']

  it('after 1.e4 e5 2.Nc3 Nf6 the item accepts 3.f4 (main stays the engine choice)', () => {
    const item = itemAt(falkbeer)
    expect(item).toBeDefined()
    expect(item?.accepted).toContain('f4')
    expect(item?.accepted).toEqual(expect.arrayContaining(['Bc4', 'Nf3']))
    expect(['Bc4', 'Nf3']).toContain(item?.main)
  })

  it('3.f4 is judged correct in a drill whatever the engine class', () => {
    const item = itemAt(falkbeer)
    expect(item).toBeDefined()
    for (const cls of ['book', 'inaccuracy', 'mistake', 'blunder'] as const) {
      expect(judgeMove(item!, 'f2f4', cls).result).toBe('correct')
    }
  })

  it('the tree continues into the Vienna Gambit along the snapshot (3...d5 4.fxe5 Nxe4)', () => {
    const afterF4 = tree.nodes[key([...falkbeer, 'f4'])]
    expect(afterF4?.moves.map((m) => m.san)).toContain('d5')
    expect(itemAt([...falkbeer, 'f4', 'd5'])?.accepted).toContain('fxe5')
    const fifth = itemAt([...falkbeer, 'f4', 'd5', 'fxe5', 'Nxe4'])
    expect(fifth).toBeDefined()
    expect(fifth?.accepted).toEqual(expect.arrayContaining(['Nf3', 'Qf3', 'd3']))
  })

  it('the Max Lange Vienna Gambit 2...Nc6 3.f4 is accepted and continues (3...exf4)', () => {
    const item = itemAt(['e4', 'e5', 'Nc3', 'Nc6'])
    expect(item?.accepted).toContain('f4')
    expect(tree.nodes[key(['e4', 'e5', 'Nc3', 'Nc6', 'f4'])]?.moves.map((m) => m.san)).toContain('exf4')
    expect(itemAt(['e4', 'e5', 'Nc3', 'Nc6', 'f4', 'exf4'])?.accepted).toEqual(expect.arrayContaining(['Nf3', 'd4']))
  })
})
