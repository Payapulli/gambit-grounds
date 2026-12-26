import { readFileSync } from 'node:fs'
import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import type { Score } from '../engine/uci'
import { normaliseFen } from '../openings/book'
import { alternativeLabel, otherPlayableMoves, withinEngineLimit } from './alternatives'
import { expectedMoves } from './drill'
import { judgeMove } from './strength'
import type { Candidate, LineTree, RepertoireEngineRecord } from './types'

const cand = (san: string, share: number, games: number): Candidate => ({ san, uci: san, games, share, engineRank: null, scoreStm: null, accepted: false })
/** A White-to-move line: stm view = White view. */
const line = (san: string, s: Score) => ({ uci: san, san, scoreStm: s, score: s, pv: [san] })

describe('otherPlayableMoves (T-601)', () => {
  it('engine lines within 50 cp first (engine order), then explorer-only candidates by share; correct and played moves excluded; no duplicates', () => {
    const out = otherPlayableMoves({
      correct: ['Nc3'],
      played: 'h4',
      candidates: [cand('Nc3', 0.6, 600), cand('Bc4', 0.1, 100), cand('d4', 0.2, 200), cand('f4', 0.1, 100), cand('h4', 0.05, 50)],
      engine: { lines: [line('Nc3', { cp: 30 }), line('Bc4', { cp: -20 }), line('Nf3', { cp: -21 })] },
    })
    expect(out.map((a) => a.san)).toEqual(['Bc4', 'd4', 'f4'])
    expect(out[0]).toMatchObject({ source: 'both', evalLabel: '-0.2', sharePct: 10, games: 100 })
    expect(out[1]).toMatchObject({ source: 'explorer', evalLabel: null, sharePct: 20 })
    // Nf3 is 51 cp worse than the best line: not listed (it is no candidate either)
    expect(out.some((a) => a.san === 'Nf3')).toBe(false)
  })

  it('an explorer candidate that is also a worse engine line keeps its engine eval in the label', () => {
    const out = otherPlayableMoves({
      correct: ['e4'],
      played: 'a3',
      candidates: [cand('g3', 0.08, 80)],
      engine: { lines: [line('e4', { cp: 50 }), line('d4', { cp: 45 }), line('g3', { cp: -40 })] },
    })
    expect(out.map((a) => [a.san, a.source, a.evalLabel, a.sharePct])).toEqual([
      ['d4', 'engine', '+0.5', null],
      ['g3', 'explorer', '-0.4', 8],
    ])
  })

  it('without engine data only explorer candidates are listed', () => {
    const out = otherPlayableMoves({ correct: ['c6'], played: 'a6', candidates: [cand('c6', 0.7, 7), cand('e6', 0.3, 3)], engine: null })
    expect(out.map((a) => a.san)).toEqual(['e6'])
  })

  it('mate rules: a mating best line keeps only mating lines; a line that gets mated is never playable', () => {
    expect(withinEngineLimit({ mate: 3 }, { mate: 7 })).toBe(true)
    expect(withinEngineLimit({ mate: 3 }, { cp: 900 })).toBe(false)
    expect(withinEngineLimit({ cp: 20 }, { mate: -5 })).toBe(false)
    expect(withinEngineLimit({ cp: 20 }, { mate: 4 })).toBe(true)
    expect(withinEngineLimit({ cp: 20 }, { cp: -30 })).toBe(true)
    expect(withinEngineLimit({ cp: 20 }, { cp: -31 })).toBe(false)
  })

  it('a preferred move (Vienna Gambit 3.f4, T-606) is listed as a correct move and never as an other playable move (real tree and engine data)', () => {
    const tree = JSON.parse(readFileSync(new URL('../../data/repertoire/vienna.tree.json', import.meta.url), 'utf8')) as LineTree
    const record = JSON.parse(readFileSync(new URL('../../data/repertoire/vienna.engine.json', import.meta.url), 'utf8')) as Pick<RepertoireEngineRecord, 'positions'>
    const c = new Chess()
    for (const s of ['e4', 'e5', 'Nc3', 'Nf6']) c.move(s)
    const item = tree.items.find((i) => i.key === normaliseFen(c.fen()))!
    expect(item.preferred?.some((p) => p.san === 'f4')).toBe(true)
    const node = tree.nodes[item.key]
    expect(node.candidates.some((x) => x.san === 'f4')).toBe(true)
    const correct = expectedMoves(item)
    expect(correct).toContain('f4')
    expect(judgeMove(item, 'f2f4', 'good').result).toBe('correct')
    const out = otherPlayableMoves({ correct, played: 'a3', candidates: node.candidates, engine: record.positions[item.key] ?? null })
    expect(out.map((a) => a.san)).not.toContain('f4')
    // non-vacuous: f4 IS a candidate, so without it in the correct list it would be listed
    const without = otherPlayableMoves({ correct: [item.main], played: 'a3', candidates: node.candidates, engine: record.positions[item.key] ?? null })
    expect(without.map((a) => a.san)).toContain('f4')
  })

  it('labels show only engine eval and explorer share', () => {
    expect(alternativeLabel({ evalLabel: '+0.3', sharePct: null })).toBe('engine +0.3')
    expect(alternativeLabel({ evalLabel: null, sharePct: 12.5 })).toBe('12.5% of games')
    expect(alternativeLabel({ evalLabel: '-0.1', sharePct: 7 })).toBe('engine -0.1 \u00b7 7% of games')
  })
})
