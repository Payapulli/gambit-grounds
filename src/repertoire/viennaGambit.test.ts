import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { normaliseFen } from '../openings/book'
import { formatScore, preferredNote, withPreferredBook } from './preferredNote'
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

  it('honesty: 3.f4 carries the recorded depth-16 verdict and a plain note with the real numbers', () => {
    const item = itemAt(falkbeer)!
    const p = item.preferred?.find((x) => x.san === 'f4')
    expect(p).toBeDefined()
    expect(p?.engineAccepted).toBe(false)
    expect(p?.engineTop.map((l) => l.san)).toEqual(['Nf3', 'Bc4', 'd4'])
    const best = p!.engineTop[0].scoreStm as { cp: number }
    const mine = p!.scoreStm as { cp: number }
    const note = preferredNote(item, 'f4')
    expect(note).toContain('3.f4 is your repertoire choice (Vienna Game: Vienna Gambit, played in 18% of Lichess masters games here).')
    expect(note).toContain(`Stockfish at depth 16 prefers Nf3, Bc4 or d4 by about ${best.cp - mine.cp} cp`)
    expect(note).toContain(`after 3.f4: ${formatScore(mine)} for you; its best line: ${formatScore(best)}`)
    // no note for a main move or a preferred move the engine accepts anyway
    expect(preferredNote(item, 'Bc4')).toBeNull()
    expect(preferredNote(itemAt([...falkbeer, 'f4', 'd5'])!, 'fxe5')).toBeNull()
  })

  it('Explorer: a move on a preferred line shows as book; other moves are unchanged', () => {
    const fen = fenAfter([...falkbeer, 'f4', 'd5', 'fxe5', 'Nxe4'])
    const left = { status: 'left-book' as const, name: null, bookMoves: ['Nf3'] }
    expect(withPreferredBook(left, fen, 'd3').status).toBe('in-book')
    expect(withPreferredBook(left, fen, 'Qe2')).toBe(left)
    expect(withPreferredBook({ status: 'no-book-data', name: null, bookMoves: [] }, fenAfter(['d4']), 'd5').status).toBe('no-book-data')
  })

  it('the Max Lange Vienna Gambit 2...Nc6 3.f4 is accepted and continues (3...exf4)', () => {
    const item = itemAt(['e4', 'e5', 'Nc3', 'Nc6'])
    expect(item?.accepted).toContain('f4')
    expect(tree.nodes[key(['e4', 'e5', 'Nc3', 'Nc6', 'f4'])]?.moves.map((m) => m.san)).toContain('exf4')
    expect(itemAt(['e4', 'e5', 'Nc3', 'Nc6', 'f4', 'exf4'])?.accepted).toEqual(expect.arrayContaining(['Nf3', 'd4']))
  })
})
