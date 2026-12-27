import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { normaliseFen } from '../openings/book'
import type { Score } from '../engine/uci'
import { toWhitePov } from '../engine/uci'
import { buildLineTree, REPERTOIRE_ENGINE_BUDGET, unusualFensNeeded } from './tree'
import { configOf, engineOf, fenAfter, snapshotOf, type FixtureEngine } from './testFixtures'
import type { RepertoireEnginePosition, RepertoireEngineRecord } from './types'
import {
  buildUnusualBranches,
  mainPathOpponentNodes,
  selectUnusualReplies,
  UNUSUAL_ENGINE_BUDGET,
  UNUSUAL_MAX_LOSS_CP,
  UNUSUAL_MAX_PER_NODE,
  UNUSUAL_MAX_YOUR_MOVES,
  UNUSUAL_MIN_LOSS_CP,
  UNUSUAL_MIN_YOUR_MOVES,
  type UnusualEngine,
} from './unusual'

/*
 * T-661 unit tests with a FAKE engine. Every score below is an invented test
 * input that exercises the selection and punishing-line rules; none of it is
 * engine analysis or chess content.
 */

const key = (sans: string[]): string => normaliseFen(fenAfter(sans))

/** A recorded position from SAN lines with side-to-move scores (fixture). */
function position(play: string[], lines: [string, Score][]): RepertoireEnginePosition {
  return engineOf([[play, lines]]).positions[key(play)]
}

/** Black's position after 1.e4 (20 legal moves). */
const AFTER_E4 = ['e4']
const FEN_E4 = fenAfter(AFTER_E4)
const uciOf = (fen: string, san: string): string => new Chess(fen).move(san).lan

describe('selectUnusualReplies (window, at most 3, no duplicates, no blunders)', () => {
  it('keeps only moves 80..350 cp worse than the best for the mover (both bounds inclusive)', () => {
    const wide = position(AFTER_E4, [
      ['e5', { cp: -30 }], // best
      ['c5', { cp: -70 }], // 40
      ['e6', { cp: -109 }], // 79: too close to the best
      ['c6', { cp: -110 }], // 80: in
      ['d6', { cp: -230 }], // 200: in
      ['g6', { cp: -380 }], // 350: in
      ['a6', { cp: -381 }], // 351: a blunder, out
      ['f6', { cp: -900 }], // out
      ['g5', { mate: -3 }], // the mover gets mated: out
      ['Na6', { cp: -500 }], // out
    ])
    const picks = selectUnusualReplies(FEN_E4, wide, new Set())
    expect(picks.map((p) => [p.san, p.evalLossCp])).toEqual([['c6', 80], ['d6', 200], ['g6', 350]])
    for (const p of picks) {
      expect(p.evalLossCp).toBeGreaterThanOrEqual(UNUSUAL_MIN_LOSS_CP)
      expect(p.evalLossCp).toBeLessThanOrEqual(UNUSUAL_MAX_LOSS_CP)
      expect(p.best).toEqual({ san: 'e5', scoreStm: { cp: -30 } })
      expect(new Chess(FEN_E4).move(p.san)).toBeTruthy()
    }
    expect(picks.map((p) => p.engineRank)).toEqual([4, 5, 6])
  })

  it(`takes at most ${UNUSUAL_MAX_PER_NODE}, the smallest losses first`, () => {
    const wide = position(AFTER_E4, [
      ['e5', { cp: 0 }],
      ['c5', { cp: -90 }],
      ['e6', { cp: -100 }],
      ['c6', { cp: -110 }],
      ['d6', { cp: -120 }],
      ['g6', { cp: -130 }],
    ])
    const picks = selectUnusualReplies(FEN_E4, wide, new Set())
    expect(picks).toHaveLength(3)
    expect(picks.map((p) => p.san)).toEqual(['c5', 'e6', 'c6'])
  })

  it('never duplicates a tree reply, and skips a move that transposes into a tree position', () => {
    const wide = position(AFTER_E4, [
      ['e5', { cp: 0 }],
      ['c5', { cp: -90 }],
      ['e6', { cp: -100 }],
      ['c6', { cp: -110 }],
      ['d6', { cp: -120 }],
    ])
    const exclude = new Set([uciOf(FEN_E4, 'c5')])
    const treeKeys = new Set([key(['e4', 'e6'])])
    const picks = selectUnusualReplies(FEN_E4, wide, exclude, treeKeys)
    expect(picks.map((p) => p.san)).toEqual(['c6', 'd6'])
  })

  it('a node whose best line is a mate gives no unusual reply; no move beyond 350 cp is ever picked', () => {
    expect(selectUnusualReplies(FEN_E4, position(AFTER_E4, [['e5', { mate: 5 }], ['c5', { cp: 200 }], ['e6', { cp: 100 }]]), new Set())).toEqual([])
    const blunders = position(AFTER_E4, [['e5', { cp: 20 }], ['c5', { cp: -10 }], ['f6', { cp: -331 }], ['g5', { cp: -800 }], ['Nh6', { mate: -2 }]])
    expect(selectUnusualReplies(FEN_E4, blunders, new Set())).toEqual([])
  })

  it('moves outside the MultiPV 10 lines are scored by the search after them (negated), same window and limits', () => {
    // Ten lines all within 80 cp: the MultiPV lines alone give nothing.
    const ten: [string, Score][] = ['e5', 'c5', 'e6', 'c6', 'd5', 'Nf6', 'd6', 'g6', 'Nc6', 'a6'].map((s, i) => [s, { cp: -10 - 5 * i }])
    const wide = position(AFTER_E4, ten)
    expect(selectUnusualReplies(FEN_E4, wide, new Set())).toEqual([])
    // After-move scores are from White's (side to move after) view: +100 => Black's move loses 90 vs -10.
    const after: Record<string, Score> = {
      [key(['e4', 'b6'])]: { cp: 100 }, // loss 90: in
      [key(['e4', 'f5'])]: { cp: 300 }, // loss 290: in
      [key(['e4', 'h5'])]: { cp: 70 }, // loss 60: out
      [key(['e4', 'g5'])]: { cp: 361 }, // loss 351: out
      [key(['e4', 'f6'])]: { mate: 4 }, // a mate against the mover: out
      [key(['e4', 'a5'])]: { cp: 340 }, // loss 330: in, but a fourth is cut by the limit below
      [key(['e4', 'Na6'])]: { cp: 150 }, // loss 140: in
    }
    const afterScore = (f: string): Score | null => after[normaliseFen(f)] ?? null
    const picks = selectUnusualReplies(FEN_E4, wide, new Set(), new Set(), afterScore)
    expect(picks.map((p) => [p.san, p.evalLossCp, p.engineRank])).toEqual([['b6', 90, null], ['Na6', 140, null], ['f5', 290, null]])
    expect(picks[0].scoreStm).toEqual({ cp: -100 })
    // a tree reply is never asked for or picked
    const exclude = new Set([uciOf(FEN_E4, 'b6')])
    expect(selectUnusualReplies(FEN_E4, wide, exclude, new Set(), afterScore).map((p) => p.san)).toEqual(['Na6', 'f5', 'a5'])
  })

  it('an illegal recorded move throws instead of being guessed', () => {
    const wide = position(AFTER_E4, [['e5', { cp: 0 }], ['c5', { cp: -100 }]])
    wide.lines[1] = { ...wide.lines[1], uci: 'e2e4' }
    expect(() => selectUnusualReplies(FEN_E4, wide, new Set())).toThrow(/illegal/)
  })

  it('the MultiPV 10 budget is the D44 budget with MultiPV 10', () => {
    expect(UNUSUAL_ENGINE_BUDGET).toEqual({ ...REPERTOIRE_ENGINE_BUDGET, multiPv: 10 })
  })
})

// ---- a small fixture tree: you are White, four opponent nodes on the main path --------------

const MAIN = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O']
const snap = snapshotOf(
  [],
  MAIN.map((san, i) => [MAIN.slice(0, i), 100, [[san, 100]]]),
)
/** Your positions: the main move first, two other legal moves 10 and 70 cp worse (fixture). */
const yourLines: FixtureEngine[] = MAIN.flatMap((san, i): FixtureEngine[] => {
  if (i % 2 === 1) return []
  const play = MAIN.slice(0, i)
  const others = new Chess(fenAfter(play)).moves().filter((m) => m !== san).sort().slice(0, 2)
  return [[play, [[san, { cp: 30 }], [others[0], { cp: 20 }], [others[1], { cp: -40 }]]]]
})
const config = configOf('white', [])
const baseRecord = engineOf(yourLines)
const tree = buildLineTree(config, snap, null, baseRecord)

/** Legal moves of a position, pawn moves first, then by SAN (the fake engine's move order; pawn moves never repeat a position). */
const sortedMoves = (fen: string): string[] => {
  const all = new Chess(fen).moves().sort()
  return [...all.filter((m) => /^[a-h]/.test(m)), ...all.filter((m) => !/^[a-h]/.test(m))]
}

/**
 * Fake engine. wide: the first ten legal moves by SAN, rank i scored -50*i cp
 * (losses 0, 50, 100, ...). top: the first three legal moves by SAN scored
 * `evalOf(fen)`, -10 and -60 below it.
 */
function fakeEngine(evalOf: (fen: string) => number): UnusualEngine & { calls: string[] } {
  const calls: string[] = []
  const make = (fen: string, n: number, score: (i: number) => number): RepertoireEnginePosition => {
    const stm = fen.split(' ')[1] as 'w' | 'b'
    return {
      fen,
      depth: 16,
      lines: sortedMoves(fen)
        .slice(0, n)
        .map((san, i) => {
          const m = new Chess(fen).move(san)
          const scoreStm = { cp: score(i) }
          return { uci: m.lan, san: m.san, scoreStm, score: toWhitePov(scoreStm, stm), pv: [m.san] }
        }),
    }
  }
  return {
    calls,
    wide: (fen) => {
      calls.push(`wide ${fen}`)
      return make(fen, 10, (i) => -50 * i)
    },
    top: (fen) => {
      calls.push(`top ${fen}`)
      return make(fen, 3, (i) => evalOf(fen) - [0, 10, 60][i])
    },
  }
}

describe('main path opponent nodes', () => {
  it('are the first four opponent positions with you playing main and the opponent the most played reply', () => {
    const nodes = mainPathOpponentNodes(tree)
    expect(nodes.map((n) => n.node.key)).toEqual([key(['e4']), key(MAIN.slice(0, 3)), key(MAIN.slice(0, 5)), key(MAIN.slice(0, 7))])
    expect(nodes.map((n) => n.yourMovesBefore)).toEqual([1, 2, 3, 4])
    expect(nodes.map((n) => n.index)).toEqual([1, 2, 3, 4])
  })
})

describe('buildUnusualBranches with a fake engine', () => {
  it('builds up to 3 branches per node in the window, flagged unusual, never a tree reply or a tree position', () => {
    const { branches } = buildUnusualBranches(tree, fakeEngine(() => 40), false)
    const treeKeys = new Set(Object.keys(tree.nodes))
    expect(branches.length).toBeGreaterThanOrEqual(5)
    for (const n of mainPathOpponentNodes(tree)) {
      const at = branches.filter((b) => b.from === n.node.key)
      expect(at.length).toBeGreaterThan(0)
      expect(at.length).toBeLessThanOrEqual(UNUSUAL_MAX_PER_NODE)
      expect(new Set(at.map((b) => b.san)).size).toBe(at.length)
      for (const b of at) expect(n.node.moves.map((m) => m.uci)).not.toContain(b.uci)
    }
    for (const b of branches) {
      expect(b.unusual).toBe(true)
      expect(b.evalLossCp).toBeGreaterThanOrEqual(UNUSUAL_MIN_LOSS_CP)
      expect(b.evalLossCp).toBeLessThanOrEqual(UNUSUAL_MAX_LOSS_CP)
      expect(treeKeys.has(b.to)).toBe(false)
      expect(b.to).toBe(b.steps[0].key)
      expect(normaliseFen(new Chess(b.fen).move(b.san) && fenAfter([...b.line, b.san]))).toBe(b.to)
    }
  })

  it('punishing line: main = best, accepted = top lines within 50 cp, engine-only best replies, stops when the eval is stable after the minimum', () => {
    const { branches } = buildUnusualBranches(tree, fakeEngine(() => 40), false)
    for (const b of branches) {
      const min = Math.max(UNUSUAL_MIN_YOUR_MOVES, 5 - b.yourMovesBefore)
      expect(b.end).toBe('stable')
      expect(b.steps).toHaveLength(min)
      const c = new Chess(fenAfter(b.line))
      c.move(b.san)
      b.steps.forEach((s, i) => {
        expect(normaliseFen(c.fen())).toBe(s.key)
        const top = sortedMoves(s.fen).slice(0, 3)
        expect(s.main).toBe(top[0])
        expect(s.accepted).toEqual([top[0], top[1]]) // -10 within 50 cp, -60 not
        c.move(s.main)
        if (i < b.steps.length - 1) {
          expect(s.reply?.engineOnly).toBe(true)
          expect(s.reply?.san).toBe(sortedMoves(c.fen())[0])
          c.move(s.reply!.san)
        } else expect(s.reply).toBeNull()
      })
    }
  })

  it(`an eval that keeps moving runs to ${UNUSUAL_MAX_YOUR_MOVES} of your moves`, () => {
    const { branches } = buildUnusualBranches(tree, fakeEngine((fen) => 50 * Number(fen.split(' ')[5])), false)
    expect(branches.length).toBeGreaterThan(0)
    for (const b of branches) {
      expect(b.end).toBe('max-moves')
      expect(b.steps).toHaveLength(UNUSUAL_MAX_YOUR_MOVES)
    }
  })

  it('a line that would repeat a position stops there (end "repeat")', () => {
    // Fake whose best moves shuttle a knight: Nf3/Ng1-style moves come first.
    const shuttle: UnusualEngine = {
      wide: (fen) => fakeEngine(() => 0).wide(fen),
      top: (fen) => {
        const stm = fen.split(' ')[1] as 'w' | 'b'
        const moves = new Chess(fen).moves().sort() // pieces (upper case) before pawns
        return {
          fen,
          depth: 16,
          lines: moves.slice(0, 3).map((san, i) => {
            const m = new Chess(fen).move(san)
            const scoreStm = { cp: 50 * Number(fen.split(' ')[5]) - 10 * i }
            return { uci: m.lan, san: m.san, scoreStm, score: toWhitePov(scoreStm, stm), pv: [m.san] }
          }),
        }
      },
    }
    const { branches } = buildUnusualBranches(tree, shuttle, false)
    expect(branches.some((b) => b.end === 'repeat')).toBe(true)
    for (const b of branches) {
      const keys = [b.from, ...b.steps.map((s) => s.key)]
      expect(new Set(keys).size).toBe(keys.length)
    }
  })

  it('collect mode lists the missing searches; build mode throws on missing data', () => {
    const none: UnusualEngine = { wide: () => null, top: () => null }
    const r = buildUnusualBranches(tree, none, true)
    expect(r.branches).toEqual([])
    expect(r.missingWide).toHaveLength(4)
    expect(() => buildUnusualBranches(tree, none, false)).toThrow(/MultiPV 10/)
  })
})

describe('buildLineTree and unusualFensNeeded with recorded fixture data', () => {
  it('a record without `unusual` gives a tree without unusual branches (existing data unchanged)', () => {
    expect('unusual' in tree).toBe(false)
  })

  it('the generator loop converges and the tree then carries the branches; missing data throws', () => {
    const record: RepertoireEngineRecord = JSON.parse(JSON.stringify(baseRecord)) as RepertoireEngineRecord
    record.unusual = { budget: { ...UNUSUAL_ENGINE_BUDGET }, positions: {} }
    expect(() => buildLineTree(config, snap, null, record)).toThrow(/MultiPV 10/)
    const fake = fakeEngine(() => 40)
    let rounds = 0
    for (;;) {
      const need = unusualFensNeeded(config, snap, record)
      if (need.wide.length === 0 && need.top.length === 0) break
      if (++rounds > 40) throw new Error('did not converge')
      for (const f of need.wide) record.unusual.positions[normaliseFen(f)] = fake.wide(f) as RepertoireEnginePosition
      for (const f of need.top) record.positions[normaliseFen(f)] = fake.top(f) as RepertoireEnginePosition
    }
    const t = buildLineTree(config, snap, null, record)
    expect(t.unusual?.length).toBe(buildUnusualBranches(tree, fake, false).branches.length)
    // the main tree is unchanged by the extra punishing-line positions
    expect({ ...t, unusual: undefined }).toEqual({ ...tree, unusual: undefined })
  })

  it('a wrong MultiPV 10 budget is rejected', () => {
    const record: RepertoireEngineRecord = JSON.parse(JSON.stringify(baseRecord)) as RepertoireEngineRecord
    record.unusual = { budget: { ...UNUSUAL_ENGINE_BUDGET, multiPv: 3 }, positions: {} }
    expect(() => buildLineTree(config, snap, null, record)).toThrow(/budget/)
  })
})
