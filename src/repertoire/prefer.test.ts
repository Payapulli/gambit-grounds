import { describe, expect, it } from 'vitest'
import { normaliseFen } from '../openings/book'
import { isPreferredMove, parseOpenings, preferredLineMoves } from './openings'
import { buildLineTree, engineFensNeeded } from './tree'
import { configOf, engineOf, fenAfter, snapshotOf } from './testFixtures'

/*
 * T-606 owner-preferred moves. Fixture snapshots and engine scores are
 * invented test inputs (testFixtures.ts), not analysis.
 */
const key = (sans: string[]): string => normaliseFen(fenAfter(sans))

// You are White at the initial position. b3 is played in 4.9 % (below the candidate share).
const SNAP = snapshotOf(
  [],
  [
    [[], 1000, [['e4', 500], ['d4', 300], ['Nf3', 101], ['c4', 50], ['b3', 49]]],
    [['b3'], 49, [['e5', 29], ['d5', 20]]],
    [['b3', 'e5'], 29, [['Bb2', 29]]],
  ],
)
const TOP3: [string, { cp: number }][] = [['e4', { cp: 30 }], ['d4', { cp: 20 }], ['Nf3', { cp: 10 }]]
const config = (prefer: string[]) => ({ ...configOf('white', []), prefer })

describe('preferred moves in the line tree', () => {
  const record = engineOf([
    [[], TOP3],
    // the position after 1.b3 (Black to move): Black's best line is +40 for Black, so b3 is -40 for White
    [['b3'], [['e5', { cp: 40 }], ['d5', { cp: 35 }], ['c5', { cp: 30 }]]],
    [['b3', 'e5'], [['Bb2', { cp: -10 }], ['e3', { cp: -20 }], ['c4', { cp: -30 }]]],
  ])

  it('a preferred move outside the top 3 and below 5 % is accepted and followed; main stays the engine choice', () => {
    const t = buildLineTree(config(['b3 e5 Bb2']), SNAP, null, record)
    const root = t.nodes[t.rootKey]
    expect(root.main).toBe('e4')
    expect(root.engineDisagrees).toBe(false)
    const b3 = root.candidates.find((c) => c.san === 'b3')
    expect(b3).toMatchObject({ preferred: true, accepted: true, engineRank: null, scoreStm: { cp: -40 }, games: 49 })
    expect(root.moves.map((m) => m.san)).toEqual(['e4', 'd4', 'Nf3', 'b3'])
    expect(t.items[0].accepted).toContain('b3')
    expect(t.items[0].preferred).toEqual([
      {
        san: 'b3',
        engineAccepted: false,
        engineRank: null,
        scoreStm: { cp: -40 },
        engineTop: TOP3.map(([san, scoreStm]) => ({ san, scoreStm })),
        games: 49,
        share: 0.049,
        name: null,
      },
    ])
    // the subtree after the preferred move is built from the snapshot like any other branch
    expect(t.nodes[key(['b3'])].moves.map((m) => m.san)).toEqual(['e5', 'd5'])
    expect(t.items.map((i) => i.key)).toContain(key(['b3', 'e5']))
    // items reached only through a non-main accepted move have reach weight 0 (D47)
    expect(t.items.find((i) => i.key === key(['b3', 'e5']))?.w).toBe(0)
  })

  it('without a prefer list the tree is unchanged (no preferred fields)', () => {
    const t = buildLineTree(configOf('white', []), SNAP, null, record)
    expect(t.items[0].accepted).toEqual(['e4', 'd4', 'Nf3'])
    expect(t.items[0].preferred).toBeUndefined()
    expect(t.nodes[t.rootKey].candidates.some((c) => 'preferred' in c)).toBe(false)
  })

  it('a preferred move the engine also accepts keeps its engine score and is flagged engineAccepted', () => {
    const t = buildLineTree(config(['d4']), SNAP, null, record)
    expect(t.items[0].preferred?.[0]).toMatchObject({ san: 'd4', engineAccepted: true, engineRank: 2, scoreStm: { cp: 20 } })
    expect(t.items[0].main).toBe('e4')
  })

  it('when the engine accepts no candidate the preferred move is the main move (not engineDisagrees)', () => {
    const rec = engineOf([[[], [['g3', { cp: 40 }], ['a3', { cp: 35 }], ['h3', { cp: 30 }]]], [['b3'], [['e5', { cp: 40 }], ['d5', { cp: 35 }], ['c5', { cp: 30 }]]], [['b3', 'e5'], [['Bb2', { cp: -10 }], ['e3', { cp: -20 }], ['c4', { cp: -30 }]]]])
    const t = buildLineTree(config(['b3']), SNAP, null, rec)
    expect(t.items[0]).toMatchObject({ main: 'b3', accepted: ['b3'], engineDisagrees: false, w: 1 })
  })

  it('the search of the position after a preferred move is required: listed by engineFensNeeded, else the build throws', () => {
    const partial = engineOf([[[], TOP3]])
    expect(engineFensNeeded(config(['b3']), SNAP, partial)).toContain(fenAfter(['b3']))
    expect(() => buildLineTree(config(['b3']), SNAP, null, partial)).toThrow(/after the preferred move b3/)
  })

  it('a prefer line the tree cannot follow throws (opponent move that is not a snapshot reply)', () => {
    expect(() => buildLineTree(config(['b3 c5 Bb2']), SNAP, null, record)).toThrow(/leaves the tree at c5/)
  })
})

describe('openings.json prefer validation', () => {
  const ok = { id: 'x', name: 'X', colour: 'white', start: ['e4', 'e5', 'Nc3'], snapshot: 's' }

  it('accepts a legal line inside the opening and keeps it; configs without prefer stay without the key', () => {
    const [o] = parseOpenings({ version: 1, openings: [{ ...ok, prefer: ['e4 e5 Nc3 Nf6 f4'] }] })
    expect(o.prefer).toEqual(['e4 e5 Nc3 Nf6 f4'])
    const [p] = parseOpenings({ version: 1, openings: [ok] })
    expect('prefer' in p).toBe(false)
  })

  it('rejects bad prefer data', () => {
    const bad = (prefer: unknown) => () => parseOpenings({ version: 1, openings: [{ ...ok, prefer }] })
    expect(bad('e4 e5 Nc3 Nf6 f4')).toThrow(/list of SAN lines/)
    expect(bad(['d4 d5 c4'])).toThrow(/must begin with the opening start/)
    expect(bad(['e4 e5 Nc3'])).toThrow(/go beyond it/)
    expect(bad(['e4 e5 Nc3 Nf6 f5'])).toThrow(/illegal move f5/)
    expect(bad(['e4 e5 Nc3 Nf6'])).toThrow(/no move of yours/)
    expect(bad([42])).toThrow(/non-empty SAN string/)
  })

  it('preferredLineMoves lists the plies after the start with whose move it is', () => {
    expect(preferredLineMoves({ id: 'x', colour: 'white', start: ['e4', 'e5', 'Nc3'] }, 'e4 e5 Nc3 Nf6 f4').map((p) => [p.san, p.yours])).toEqual([
      ['Nf6', false],
      ['f4', true],
    ])
  })

  it('the committed repertoire marks 3.f4 after 1.e4 e5 2.Nc3 Nf6 as a preferred move (Explorer book), not 3.g3', () => {
    const fen = fenAfter(['e4', 'e5', 'Nc3', 'Nf6'])
    expect(isPreferredMove(fen, 'f4')).toBe(true)
    expect(isPreferredMove(fen, 'g3')).toBe(false)
  })
})
