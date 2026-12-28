import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import type { Score } from '../engine/uci'
import { normaliseFen } from '../openings/book'
import { InMemoryProgressStore } from '../progress/memory'
import { LocalStorageProgressStore } from '../progress/localStorage'
import { FakeStorage } from '../progress/testSupport'
import type { GameResult, GameSummary } from '../progress/types'
import { REPERTOIRE_ENGINE_BUDGET } from '../repertoire/tree'
import type { LineTree, TreeMove, TreeNode } from '../repertoire/types'
import {
  DEVIATION_ENGINE_BUDGET,
  DEVIATION_EVAL_LIMIT,
  EVAL_CAP_CP,
  REAL_HEALTH_MIN_GAMES,
  aggregateHealth,
  cappedCp,
  collectNodeStats,
  computeRealGameSignal,
  deviationCacheKey,
  evaluateDeviationLosses,
  moveLossCp,
  realGameSignal,
  realHealth,
  recentDeviations,
  storeDeviationCache,
  type DeviationLossCache,
  type GameStatsByOpening,
} from './realSignal'

// Synthetic trees and games only (fake urls with short ids, no names). The trees
// are structure for rule tests, not chess advice; every SAN is checked legal.

function keyAfter(sans: string[]): string {
  const c = new Chess()
  for (const s of sans) c.move(s)
  return normaliseFen(c.fen())
}

function syntheticTree(id: string, colour: 'white' | 'black', start: string[], lines: string[][]): LineTree {
  const nodes: Record<string, TreeNode> = {}
  const nodeAt = (c: Chess, line: string[]): TreeNode => {
    const key = normaliseFen(c.fen())
    if (!nodes[key]) {
      const sideToMove = c.turn() === 'w' ? 'white' : 'black'
      nodes[key] = {
        key,
        fen: c.fen(),
        line: [...line],
        sideToMove,
        yours: sideToMove === colour,
        inSnapshot: true,
        total: 100,
        name: null,
        eco: null,
        end: 'no-moves',
        moves: [],
        candidates: [],
        main: null,
        engineDisagrees: false,
        w: 0,
      }
    }
    return nodes[key]
  }
  const root = new Chess()
  for (const s of start) root.move(s)
  nodeAt(root, start)
  for (const line of lines) {
    const c = new Chess()
    line.forEach((san, i) => {
      if (i < start.length) {
        expect(san).toBe(start[i])
        c.move(san)
        return
      }
      const from = nodeAt(c, line.slice(0, i))
      const m = c.move(san)
      const to = nodeAt(c, line.slice(0, i + 1))
      if (!from.moves.some((e) => e.san === m.san)) {
        const edge: TreeMove = {
          san: m.san,
          uci: m.lan,
          games: 50,
          share: 0.5,
          weight: from.yours ? null : 1,
          accepted: from.yours ? true : null,
          main: from.yours && from.moves.length === 0,
          to: to.key,
          repeats: false,
        }
        from.moves.push(edge)
        from.end = null
        if (from.yours && from.main === null) from.main = m.san
      }
    })
  }
  return { opening: { id, name: id, colour, start: [...start], snapshot: 'synthetic' }, rootKey: normaliseFen(root.fen()), nodes, items: [] }
}

const STEM = ['e4', 'e5', 'Nc3']
const L1 = [...STEM, 'Nf6', 'Bc4', 'Nc6', 'd3']
const L2 = [...STEM, 'Nc6', 'Bc4', 'Nf6', 'd3'] // transposes into L1 after 3...Nf6

function makeTrees(extraVienna: string[][] = []): LineTree[] {
  return [
    syntheticTree('vienna', 'white', STEM, [L1, L2, ...extraVienna]),
    syntheticTree('caro-kann', 'black', ['e4', 'c6'], []),
    syntheticTree('kings-indian', 'black', ['d4', 'Nf6', 'c4', 'g6'], []),
  ]
}

const K = {
  R: keyAfter(STEM),
  A: keyAfter(L1.slice(0, 4)),
  A1: keyAfter(L1.slice(0, 5)),
  T: keyAfter(L1.slice(0, 6)),
  T1: keyAfter(L1),
  B: keyAfter(L2.slice(0, 4)),
  B1: keyAfter(L2.slice(0, 5)),
}

let gameNo = 0
function game(userColor: 'white' | 'black', sanPlies: string[], result: GameResult = 'win', date = '2026-01-01', id?: number): GameSummary {
  const c = new Chess()
  for (const san of sanPlies) c.move(san) // throws on an illegal move
  gameNo++
  return { url: `https://www.chess.com/game/live/${id ?? 100 + gameNo}`, userColor, result, timeClass: 'blitz', date, opponentRating: null, sanPlies }
}

/** A call-counting fake engine: scores by position key (side-to-move view), default 0. */
function fakeEngine(table: Record<string, Score | null> = {}) {
  const calls: string[] = []
  const evaluate = async (fen: string): Promise<Score | null> => {
    calls.push(fen)
    const key = normaliseFen(fen)
    return key in table ? table[key] : { cp: 0 }
  }
  return { evaluate, calls }
}

function mapCache(): DeviationLossCache & { data: Map<string, number> } {
  const data = new Map<string, number>()
  return { data, get: (k) => data.get(k), set: (k, v) => void data.set(k, v) }
}

describe('constants', () => {
  it('match the brief and the D44 budget', () => {
    expect(REAL_HEALTH_MIN_GAMES).toBe(3)
    expect(DEVIATION_EVAL_LIMIT).toBe(3)
    expect(EVAL_CAP_CP).toBe(1000)
    expect(DEVIATION_ENGINE_BUDGET).toEqual({ depth: 16, nodes: 1_500_000, multiPv: 3, clearHash: true, go: 'go depth 16 nodes 1500000' })
    expect(DEVIATION_ENGINE_BUDGET).toEqual(REPERTOIRE_ENGINE_BUDGET)
  })
})

describe('collectNodeStats', () => {
  const trees = makeTrees()
  const games = [
    game('white', [...L1, 'Be7'], 'win'), // treeEnded at T1: reaches R A A1 T T1, follows at A and T
    game('white', [...STEM, 'Nf6', 'f4'], 'loss'), // userLeft at A
    game('white', L2, 'draw'), // transposition: R B B1 T T1, inBook
    game('white', [...STEM, 'd5'], 'win'), // opponentLeft after the root: reaches R only
    game('white', ['e4', 'e5', 'Nf3'], 'loss'), // userLeft on the stem: no tree node
    game('black', ['e4', 'c6', 'd4'], 'draw'), // Caro-Kann root, tree ends there
    game('white', ['d4'], 'win'), // noRepertoire
  ]
  const stats = collectNodeStats(games, trees)
  const v = stats.vienna

  it('has every node of every tree, zero when unreached', () => {
    expect(Object.keys(v).sort()).toEqual(Object.keys(trees[0].nodes).sort())
    expect(Object.keys(stats['kings-indian'])).toEqual([trees[2].rootKey])
    expect(stats['kings-indian'][trees[2].rootKey]).toMatchObject({ gamesReached: 0, scorePercent: null, followedCount: 0, deviatedCount: 0 })
  })

  it('counts games reached, results and score percent (wins + half draws)', () => {
    expect(v[K.R]).toMatchObject({ yours: false, gamesReached: 4, wins: 2, draws: 1, losses: 1, scorePercent: 62.5, followedCount: 0, deviatedCount: 0 })
    expect(v[K.A]).toMatchObject({ yours: true, gamesReached: 2, wins: 1, losses: 1, scorePercent: 50 })
    expect(v[K.A1].gamesReached).toBe(1)
    expect(v[K.B].gamesReached).toBe(1)
    expect(v[K.B1].gamesReached).toBe(1)
    expect(v[K.T]).toMatchObject({ gamesReached: 2, wins: 1, draws: 1, scorePercent: 75 })
    expect(v[K.T1].gamesReached).toBe(2)
    expect(stats['caro-kann'][trees[1].rootKey]).toMatchObject({ gamesReached: 1, draws: 1, scorePercent: 50 })
  })

  it('followed and deviated only at your nodes; a game ending at a node is neither', () => {
    expect(v[K.A]).toMatchObject({ followedCount: 1, deviatedCount: 1 })
    expect(v[K.A].deviations.map((d) => d.played)).toEqual(['f4'])
    expect(v[K.A].deviations[0].cacheKey).toBe(deviationCacheKey(K.A, 'f4'))
    expect(v[K.A].deviations[0].positionKey).toBe(K.A)
    expect(v[K.B]).toMatchObject({ followedCount: 1, deviatedCount: 0 })
    expect(v[K.T]).toMatchObject({ followedCount: 2, deviatedCount: 0 })
    // opponent nodes: never followed/deviated
    for (const k of [K.R, K.A1, K.B1, K.T1]) expect(v[k]).toMatchObject({ followedCount: 0, deviatedCount: 0, deviations: [] })
    const g = collectNodeStats([game('white', [...STEM, 'Nf6'])], trees).vienna[K.A]
    expect(g).toMatchObject({ gamesReached: 1, followedCount: 0, deviatedCount: 0 })
  })

  it('invariant: followed + deviated <= gamesReached on every node', () => {
    for (const nodes of Object.values(stats)) {
      for (const s of Object.values(nodes)) expect(s.followedCount + s.deviatedCount).toBeLessThanOrEqual(s.gamesReached)
    }
  })

  it('a move into another node of the same tree counts as followed (match.ts keeps it in book)', () => {
    const L3 = [...STEM, 'Nf6', 'g3', 'Nc6']
    const t = makeTrees([L3])
    const a = t[0].nodes[K.A]
    a.moves = a.moves.filter((m) => m.san !== 'g3') // g3 no longer an edge, but the position after it is a node
    const s = collectNodeStats([game('white', [...STEM, 'Nf6', 'g3', 'Nc6'])], t).vienna
    expect(s[K.A]).toMatchObject({ gamesReached: 1, followedCount: 1, deviatedCount: 0 })
  })

  it('a game passing a node twice counts once', () => {
    // 3.Nb1 Ng8 4.Nc3 returns to the root position R (a cycle in this synthetic tree)
    const t = makeTrees([[...STEM, 'Nf6', 'Nb1', 'Ng8', 'Nc3']])
    const s = collectNodeStats([game('white', [...STEM, 'Nf6', 'Nb1', 'Ng8', 'Nc3', 'Nf6', 'Bc4'])], t).vienna
    expect(s[K.R].gamesReached).toBe(1)
    expect(s[K.A]).toMatchObject({ gamesReached: 1, followedCount: 1, deviatedCount: 0 })
  })

  it('no games: all zero, no matching needed', () => {
    const s = collectNodeStats([], trees)
    expect(Object.values(s.vienna).every((n) => n.gamesReached === 0)).toBe(true)
  })

  it('orders deviations most recent first: date desc, then url id desc (numeric)', () => {
    const t = makeTrees()
    const s = collectNodeStats(
      [
        game('white', [...STEM, 'Nf6', 'h3'], 'win', '2026-01-02', 9),
        game('white', [...STEM, 'Nf6', 'a3'], 'win', '2026-01-02', 10),
        game('white', [...STEM, 'Nf6', 'f4'], 'win', '2026-01-03', 1),
        game('white', [...STEM, 'Nf6', 'd4'], 'win', '2026-01-01', 99),
      ],
      t,
    ).vienna[K.A]
    expect(s.deviations.map((d) => d.played)).toEqual(['f4', 'a3', 'h3', 'd4'])
    expect(recentDeviations(s).map((d) => d.played)).toEqual(['f4', 'a3', 'h3'])
  })
})

describe('centipawn loss', () => {
  it('caps cp and maps mates to +-EVAL_CAP_CP (side-to-move view)', () => {
    expect(cappedCp({ cp: 35 })).toBe(35)
    expect(cappedCp({ cp: 1500 })).toBe(1000)
    expect(cappedCp({ cp: -2500 })).toBe(-1000)
    expect(cappedCp({ mate: 3 })).toBe(1000)
    expect(cappedCp({ mate: -2 })).toBe(-1000)
    expect(cappedCp({ mate: 0 })).toBe(-1000)
  })

  it('loss = best before minus your eval after, clamped at 0, rounded', () => {
    expect(moveLossCp({ cp: 40 }, { cp: 60 })).toBe(100) // you +40 before, +60 for the opponent after = you -60
    expect(moveLossCp({ cp: 50 }, { cp: -80 })).toBe(0) // after is better for you than the search's best: 0, never negative
    expect(moveLossCp({ cp: 10.4 }, { cp: 0 })).toBe(10)
    expect(moveLossCp({ mate: 2 }, { mate: 1 })).toBe(2000) // from mating to being mated
    expect(moveLossCp({ mate: 3 }, { mate: -2 })).toBe(0) // still mating
    expect(moveLossCp({ cp: 300 }, { mate: 4 })).toBe(1300)
  })
})

describe('evaluateDeviationLosses: lazy, at most 3 most recent per node, never re-evaluated', () => {
  const after = (san: string) => keyAfter([...STEM, 'Nf6', san])
  const table: Record<string, Score> = {
    [K.A]: { cp: 40 },
    [after('f4')]: { cp: 60 }, // loss 100
    [after('Bb5')]: { cp: 200 }, // loss 240
    [after('d4')]: { cp: -10 }, // loss 30
    [after('h3')]: { cp: 0 }, // loss 40 (oldest: never evaluated)
    [after('a3')]: { cp: 20 }, // loss 60
  }
  const deviating = [
    game('white', [...STEM, 'Nf6', 'h3'], 'loss', '2026-02-01'),
    game('white', [...STEM, 'Nf6', 'd4'], 'win', '2026-02-02'),
    game('white', [...STEM, 'Nf6', 'Bb5'], 'draw', '2026-02-03'),
    game('white', [...STEM, 'Nf6', 'f4'], 'loss', '2026-02-04'),
  ]

  it('evaluates only the uncached recent ones, in a store, across runs (call-counting fake)', async () => {
    const trees = makeTrees()
    const store = new InMemoryProgressStore()
    const cache = storeDeviationCache(store)
    const engine = fakeEngine(table)
    const stored1 = await evaluateDeviationLosses(collectNodeStats(deviating, trees), cache, engine.evaluate)
    expect(stored1.sort()).toEqual([deviationCacheKey(K.A, 'Bb5'), deviationCacheKey(K.A, 'd4'), deviationCacheKey(K.A, 'f4')].sort())
    expect(engine.calls).toHaveLength(4) // one "before" search shared + three "after" searches
    expect(store.getDeviationLosses()).toEqual({
      [deviationCacheKey(K.A, 'f4')]: { lossCp: 100 },
      [deviationCacheKey(K.A, 'Bb5')]: { lossCp: 240 },
      [deviationCacheKey(K.A, 'd4')]: { lossCp: 30 },
    })

    // second run on the same store: nothing is evaluated again
    const stored2 = await evaluateDeviationLosses(collectNodeStats(deviating, trees), storeDeviationCache(store), engine.evaluate)
    expect(stored2).toEqual([])
    expect(engine.calls).toHaveLength(4)

    // a newer deviation pushes the oldest recent one out; only the new move is searched
    const more = [...deviating, game('white', [...STEM, 'Nf6', 'a3'], 'win', '2026-02-05')]
    const stored3 = await evaluateDeviationLosses(collectNodeStats(more, trees), storeDeviationCache(store), engine.evaluate)
    expect(stored3).toEqual([deviationCacheKey(K.A, 'a3')])
    expect(engine.calls).toHaveLength(6)
    expect(Object.keys(store.getDeviationLosses())).not.toContain(deviationCacheKey(K.A, 'h3'))
    expect(store.getDeviationLosses()[deviationCacheKey(K.A, 'a3')]).toEqual({ lossCp: 60 })
  })

  it('the same deviating move in several recent games is one cache entry and one search', async () => {
    const engine = fakeEngine(table)
    const cache = mapCache()
    const gs = [game('white', [...STEM, 'Nf6', 'f4'], 'win', '2026-03-01'), game('white', [...STEM, 'Nf6', 'f4'], 'win', '2026-03-02')]
    await evaluateDeviationLosses(collectNodeStats(gs, makeTrees()), cache, engine.evaluate)
    expect(engine.calls).toHaveLength(2)
    expect([...cache.data.entries()]).toEqual([[deviationCacheKey(K.A, 'f4'), 100]])
  })

  it('a null engine result stores nothing, so the next run tries again', async () => {
    const cache = mapCache()
    const gs = [game('white', [...STEM, 'Nf6', 'f4'])]
    const stats = collectNodeStats(gs, makeTrees())
    await evaluateDeviationLosses(stats, cache, fakeEngine({ [K.A]: null }).evaluate)
    expect(cache.data.size).toBe(0)
    await evaluateDeviationLosses(stats, cache, fakeEngine(table).evaluate)
    expect(cache.data.get(deviationCacheKey(K.A, 'f4'))).toBe(100)
  })

  it('a deviating move that mates is not searched after (mated = -cap for the opponent)', async () => {
    const c = new Chess()
    for (const s of ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6']) c.move(s)
    const fen = c.fen()
    const key = normaliseFen(fen)
    const stats: GameStatsByOpening = {
      x: {
        [key]: {
          key,
          yours: true,
          gamesReached: 1,
          wins: 1,
          draws: 0,
          losses: 0,
          scorePercent: 100,
          followedCount: 0,
          deviatedCount: 1,
          deviations: [{ url: 'synthetic://1', date: '2026-01-01', played: 'Qxf7#', fen, positionKey: key, cacheKey: deviationCacheKey(key, 'Qxf7#') }],
        },
      },
    }
    const engine = fakeEngine({ [key]: { mate: 1 } })
    const cache = mapCache()
    await evaluateDeviationLosses(stats, cache, engine.evaluate)
    expect(engine.calls).toEqual([fen])
    expect(cache.data.get(deviationCacheKey(key, 'Qxf7#'))).toBe(0)
  })

  it('persists in localStorage: a fresh store over the same storage runs no search', async () => {
    const trees = makeTrees()
    const storage = new FakeStorage()
    const s1 = new LocalStorageProgressStore(storage)
    s1.mergeImportedGames('test_user_a', deviating, '2026-02-05T00:00:00.000Z')
    const e1 = fakeEngine(table)
    const sig1 = await computeRealGameSignal(s1, trees, e1.evaluate)
    expect(e1.calls).toHaveLength(4)
    const s2 = new LocalStorageProgressStore(storage)
    const e2 = fakeEngine(table)
    const sig2 = await computeRealGameSignal(s2, trees, e2.evaluate)
    expect(e2.calls).toHaveLength(0)
    expect(sig2).toEqual(sig1)
  })
})

describe('realHealth', () => {
  const node = (over: Partial<Parameters<typeof realHealth>[0]>) => ({ yours: true, gamesReached: 5, followedCount: 3, deviatedCount: 2, avgDeviationLossCp: 100, ...over })

  it('= 50% followed share + 50% (100 - min(100, avg loss / 2))', () => {
    expect(realHealth(node({}))).toBe(0.5 * 60 + 0.5 * 50) // 55
    expect(realHealth(node({ followedCount: 3, deviatedCount: 0, avgDeviationLossCp: null }))).toBe(100)
    expect(realHealth(node({ followedCount: 1, deviatedCount: 3, gamesReached: 4, avgDeviationLossCp: 300 }))).toBe(12.5)
    expect(realHealth(node({ followedCount: 0, deviatedCount: 3, gamesReached: 3, avgDeviationLossCp: 0 }))).toBe(50)
  })

  it('stays within 0..100', () => {
    for (const f of [0, 1, 5]) for (const d of [0, 1, 5]) for (const l of [0, 50, 199, 200, 2000]) {
      const h = realHealth(node({ followedCount: f, deviatedCount: d, gamesReached: Math.max(3, f + d), avgDeviationLossCp: d ? l : null }))
      if (h !== null) {
        expect(h).toBeGreaterThanOrEqual(0)
        expect(h).toBeLessThanOrEqual(100)
      }
    }
  })

  it('is null below 3 games, with no decisions, while the engine is pending, and at opponent nodes', () => {
    expect(realHealth(node({ gamesReached: 2, followedCount: 2, deviatedCount: 0 }))).toBeNull()
    expect(realHealth(node({ gamesReached: 3, followedCount: 0, deviatedCount: 0 }))).toBeNull()
    expect(realHealth(node({ avgDeviationLossCp: null }))).toBeNull()
    expect(realHealth(node({ yours: false }))).toBeNull()
  })
})

describe('realGameSignal end to end (synthetic)', () => {
  const after = (san: string) => keyAfter([...STEM, 'Nf6', san])
  const table: Record<string, Score> = { [K.A]: { cp: 40 }, [after('f4')]: { cp: 60 }, [after('Bb5')]: { cp: 200 }, [after('d4')]: { cp: -10 }, [after('h3')]: { cp: 0 } }
  const results: GameResult[] = ['loss', 'win', 'draw', 'loss', 'win']
  const gamesWith = (res: GameResult[]) => [
    game('white', [...STEM, 'Nf6', 'h3'], res[0], '2026-02-01'),
    game('white', [...STEM, 'Nf6', 'd4'], res[1], '2026-02-02'),
    game('white', [...STEM, 'Nf6', 'Bb5'], res[2], '2026-02-03'),
    game('white', [...STEM, 'Nf6', 'f4'], res[3], '2026-02-04'),
    game('white', [...L1, 'Be7'], res[4], '2026-02-05'),
  ]

  it('own health uses the 3 most recent cached losses; score percent does not change it', async () => {
    const trees = makeTrees()
    const cache = mapCache()
    const gs = gamesWith(results)
    expect(realGameSignal(gs, trees, cache).vienna[K.A]).toMatchObject({ ownHealth: null, ownHealthReason: 'engine pending', recentLossesCp: [null, null, null] })
    await evaluateDeviationLosses(collectNodeStats(gs, trees), cache, fakeEngine(table).evaluate)
    const a = realGameSignal(gs, trees, cache).vienna[K.A]
    expect(a).toMatchObject({ gamesReached: 5, followedCount: 1, deviatedCount: 4, recentLossesCp: [100, 240, 30], ownHealthReason: null })
    expect(a.avgDeviationLossCp).toBeCloseTo(370 / 3, 10)
    expect(a.ownHealth).toBeCloseTo(0.5 * 20 + 0.5 * (100 - 370 / 3 / 2), 10)
    const flipped = realGameSignal(gamesWith(['win', 'win', 'win', 'win', 'win']), trees, cache).vienna[K.A]
    expect(flipped.scorePercent).toBe(100)
    expect(a.scorePercent).toBe(50) // 2 wins + 1 draw of 5
    expect(flipped.ownHealth).toBe(a.ownHealth)
    expect(flipped.health).toBe(a.health)
  })

  it('a node under 3 games is "not enough games"; an opponent node takes its children', async () => {
    const trees = makeTrees()
    const cache = mapCache()
    const gs = gamesWith(results)
    await evaluateDeviationLosses(collectNodeStats(gs, trees), cache, fakeEngine(table).evaluate)
    const v = realGameSignal(gs, trees, cache).vienna
    expect(v[K.T]).toMatchObject({ gamesReached: 1, ownHealth: null, ownHealthReason: 'not enough games', health: null })
    expect(v[K.R]).toMatchObject({ ownHealth: null, ownHealthReason: 'opponent move' })
    expect(v[K.R].health).toBe(v[K.A].health) // only child with a health
    expect(v[K.A].health).toBe(v[K.A].ownHealth) // its child A1 has no health
  })
})

describe('aggregateHealth (reach-weighted)', () => {
  const trees = makeTrees()
  const own = {
    [K.R]: { gamesReached: 10, ownHealth: null },
    [K.A]: { gamesReached: 6, ownHealth: 80 },
    [K.A1]: { gamesReached: 4, ownHealth: null },
    [K.T]: { gamesReached: 5, ownHealth: 40 },
    [K.T1]: { gamesReached: 3, ownHealth: null },
    [K.B]: { gamesReached: 2, ownHealth: null },
    [K.B1]: { gamesReached: 2, ownHealth: null },
  }

  it('own health (weight its games) plus children (weight their games), nulls excluded', () => {
    const h = aggregateHealth(trees[0], own)
    expect(h[K.T1]).toBeNull()
    expect(h[K.T]).toBe(40) // own only; T1 has none
    expect(h[K.A1]).toBe(40)
    expect(h[K.A]).toBe((80 * 6 + 40 * 4) / 10) // 64
    expect(h[K.B1]).toBe(40)
    expect(h[K.B]).toBe(40)
    expect(h[K.R]).toBe((64 * 6 + 40 * 2) / 8) // 58
  })

  it('children never reached (weight 0) or without health do not count', () => {
    const h = aggregateHealth(trees[0], { ...own, [K.B]: { gamesReached: 0, ownHealth: null }, [K.B1]: { gamesReached: 0, ownHealth: null } })
    expect(h[K.R]).toBe(64)
    const none = aggregateHealth(trees[0], {})
    expect(Object.values(none).every((x) => x === null)).toBe(true)
  })

  it('ignores repeating edges and terminates on a cycle', () => {
    const t = makeTrees()[0]
    const back = (repeats: boolean): TreeMove => ({ san: 'x', uci: 'x', games: 1, share: 1, weight: 1, accepted: null, main: false, to: K.R, repeats })
    t.nodes[K.T1].moves = [back(true)]
    expect(aggregateHealth(t, own)[K.R]).toBe(58)
    t.nodes[K.T1].moves = [back(false)]
    const h = aggregateHealth(t, own)
    for (const v of Object.values(h)) if (v !== null) expect(Number.isFinite(v)).toBe(true)
  })
})
