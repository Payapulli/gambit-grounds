import { readFileSync } from 'node:fs'
import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { explorerUciToStandard } from '../chess/explorerUci'
import { normaliseFen } from '../openings/book'
import { ecoNames } from '../openings/eco'
import type { ExplorerMove, ExplorerNode } from '../openings/explorer'
import type { GameResult, GameSummary } from '../progress/types'
import { REPERTOIRE_OPENINGS } from '../repertoire/openings'
import type { Colour, LineTree, TreeMove, TreeNode } from '../repertoire/types'
import {
  SEED_MIN_SHARE,
  SEED_NODES_PER_OPENING,
  average,
  compareGaps,
  decisionNodes,
  gaps,
  ratio,
  replyCoverage,
  scoreRecord,
  scores,
  seededGaps,
} from './gaps'
import type { EcoNameSource, Gap, MastersData, MastersFile } from './gaps'
import { CARO_KANN_ID, KINGS_INDIAN_ID, MATCH_OPENING_IDS, VIENNA_ID, bookMoves, bookPositionKeys, matchGames } from './match'
import type { MatchOutcome, MatchedGame } from './match'

// Hand-built data uses invented counts (not chess facts); the real-data block reads the committed files.

// ---- hand-built helpers ----------------------------------------------------------------

function boardAfter(sans: readonly string[]): Chess {
  const c = new Chess()
  for (const s of sans) c.move(s)
  return c
}
const keyAfter = (sans: readonly string[]): string => normaliseFen(boardAfter(sans).fen())

/** Explorer node at the position after `sans`, counts as given (all games counted as draws). */
function xnode(sans: string[], total: number, counts: Record<string, number>): ExplorerNode {
  const c = new Chess()
  const play: string[] = []
  for (const s of sans) {
    const m = c.move(s)
    play.push(m.from + m.to + (m.promotion ?? ''))
  }
  const moves: ExplorerMove[] = Object.entries(counts).map(([san, n]) => {
    const m = new Chess(c.fen()).move(san)
    return { uci: m.from + m.to, san: m.san, white: 0, draws: n, black: 0 }
  })
  return { play, total, opening: null, moves }
}

interface EdgeSpec {
  san: string
  games: number
  main?: boolean
  repeats?: boolean
}

/** A tree node at the position after `line`; `colour` is the opening's colour. */
function tnode(line: string[], colour: Colour, edges: EdgeSpec[]): TreeNode {
  const c = boardAfter(line)
  const side: Colour = c.turn() === 'w' ? 'white' : 'black'
  const yours = side === colour
  const total = edges.reduce((s, e) => s + e.games, 0)
  const moves: TreeMove[] = edges.map((e) => ({
    san: e.san,
    uci: '',
    games: e.games,
    share: total ? e.games / total : 0,
    weight: yours ? null : e.games / total,
    accepted: yours ? true : null,
    main: yours ? (e.main ?? false) : false,
    to: keyAfter([...line, e.san]),
    repeats: e.repeats ?? false,
  }))
  return {
    key: normaliseFen(c.fen()),
    fen: c.fen(),
    line,
    sideToMove: side,
    yours,
    inSnapshot: true,
    total,
    name: null,
    eco: null,
    end: moves.length ? null : 'no-moves',
    moves,
    candidates: [],
    main: yours ? (edges.find((e) => e.main)?.san ?? null) : null,
    engineDisagrees: false,
    w: 1,
  }
}

function tree(id: string, colour: Colour, start: string[], nodes: TreeNode[]): LineTree {
  return {
    opening: { id, name: id, colour, start, snapshot: '' },
    rootKey: keyAfter(start),
    nodes: Object.fromEntries(nodes.map((n) => [n.key, n])),
    items: [],
  }
}

// Mini Vienna: root (Black to move) replies Nf6 60 / Nc6 30 in the table; after Nf6 you play g3; after g3 table d5.
const MINI_VIENNA = tree(VIENNA_ID, 'white', ['e4', 'e5', 'Nc3'], [
  tnode(['e4', 'e5', 'Nc3'], 'white', [
    { san: 'Nf6', games: 60 },
    { san: 'Nc6', games: 30 },
  ]),
  tnode(['e4', 'e5', 'Nc3', 'Nf6'], 'white', [{ san: 'g3', games: 50, main: true }]),
  tnode(['e4', 'e5', 'Nc3', 'Nf6', 'g3'], 'white', [{ san: 'd5', games: 40 }]),
])
const MINI_CARO = tree(CARO_KANN_ID, 'black', ['e4', 'c6'], [
  tnode(['e4', 'c6'], 'black', [{ san: 'd4', games: 7 }]),
  tnode(['e4', 'c6', 'd4'], 'black', []),
])
const MINI_KID = tree(KINGS_INDIAN_ID, 'black', ['d4', 'Nf6', 'c4', 'g6'], [
  tnode(['d4', 'Nf6', 'c4', 'g6'], 'black', [{ san: 'Nc3', games: 5 }]),
  tnode(['d4', 'Nf6', 'c4', 'g6', 'Nc3'], 'black', []),
])
const MINI_TREES = [MINI_VIENNA, MINI_CARO, MINI_KID]

const MINI_MASTERS: MastersData = {
  roots: {
    nodes: [
      xnode([], 2000, { e4: 1000, d4: 600, Nf3: 200, c4: 100, b3: 50 }),
      xnode(['e4'], 1000, { e5: 400, c5: 300, e6: 200, Nf6: 10, d5: 9 }),
      xnode(['d4', 'Nf6'], 100, { c4: 70, Nf3: 20, Bg5: 10 }),
    ],
  },
  snapshots: {
    [VIENNA_ID]: {
      nodes: [
        xnode(['e4', 'e5', 'Nc3'], 100, { Nf6: 60, Nc6: 30, Bc5: 10 }),
        xnode(['e4', 'e5', 'Nc3', 'Nf6'], 90, { g3: 50, Bc4: 40 }),
        xnode(['e4', 'e5', 'Nc3', 'Nf6', 'g3'], 50, { d5: 40, Bc5: 10 }),
      ],
    },
    [CARO_KANN_ID]: { nodes: [xnode(['e4', 'c6'], 10, { d4: 7, Nc3: 3 })] },
    [KINGS_INDIAN_ID]: { nodes: [xnode(['d4', 'Nf6', 'c4', 'g6'], 10, { Nc3: 5, Nf3: 5 })] },
  },
}

const MINI_NAMES: EcoNameSource = {
  lookup: (fen) => (normaliseFen(fen) === keyAfter(['e4', 'c5']) ? { name: 'Listed Test Name', eco: 'Z99' } : null),
}

let gameNo = 0
function summary(userColor: Colour, result: GameResult, sanPlies: string[] = []): GameSummary {
  gameNo++
  return { url: `synthetic://gaps-test-${gameNo}`, userColor, result, timeClass: 'blitz', date: '2026-01-01', opponentRating: null, sanPlies }
}
function pos(sans: string[]) {
  const c = boardAfter(sans)
  return { ply: sans.length, positionKey: normaliseFen(c.fen()), fen: c.fen(), moves: [...sans] }
}
const opponentLeft = (openingId: (typeof MATCH_OPENING_IDS)[number], sans: string[]): MatchOutcome => ({
  kind: 'opponentLeft',
  openingId,
  played: sans[sans.length - 1],
  ...pos(sans),
})
const firstMove = (san: string): MatchOutcome => ({ kind: 'noRepertoire', openingId: null, reason: 'first move', played: san, ...pos([san]) })
const mg = (userColor: Colour, result: GameResult, outcome: MatchOutcome): MatchedGame => ({ summary: summary(userColor, result), outcome })

const sansOf = (gs: Gap[]) => gs.map((g) => g.played)

// ---- formulas on hand-built data -------------------------------------------------------------

describe('zero denominators and small formulas', () => {
  it('ratio and average give null, never NaN', () => {
    expect(ratio(3, 4)).toBe(0.75)
    expect(ratio(0, 0)).toBeNull()
    expect(ratio(5, 0)).toBeNull()
    expect(average([])).toBeNull()
    expect(average([null, null])).toBeNull()
    expect(average([0.5, null, 1])).toBe(0.75)
  })

  it('scoreRecord: points is a sum (1 / 0.5 / 0), scoreRate the average, null with no games', () => {
    expect(scoreRecord(['win', 'draw', 'loss', 'win'])).toEqual({ games: 4, wins: 2, draws: 1, losses: 1, points: 2.5, scoreRate: 0.625 })
    expect(scoreRecord([])).toEqual({ games: 0, wins: 0, draws: 0, losses: 0, points: 0, scoreRate: null })
  })
})

describe('decision nodes on the main path', () => {
  it('Vienna: stem node after 1.e4 (roots), then the tree root and the node after the most played reply + your main move (snapshot)', () => {
    const nodes = decisionNodes(MINI_VIENNA, MINI_TREES, MINI_MASTERS)
    expect(nodes).toHaveLength(SEED_NODES_PER_OPENING)
    expect(nodes.map((n) => n.source)).toEqual(['roots', 'snapshot', 'snapshot'])
    expect(nodes.map((n) => n.moves.join(' '))).toEqual(['e4', 'e4 e5 Nc3', 'e4 e5 Nc3 Nf6 g3'])
    expect(nodes.map((n) => n.covered)).toEqual([['e5'], ['Nf6', 'Nc6'], ['d5']])
    expect(nodes.map((n) => n.mainReply)).toEqual(['e5', 'Nf6', null])
    expect(nodes.map((n) => n.coveredShare)).toEqual([0.4, 0.9, 0.8])
    expect(replyCoverage(nodes)).toBeCloseTo(0.7, 12)
  })

  it('the main path follows the most played covered reply, not the first listed', () => {
    const t = tree(VIENNA_ID, 'white', ['e4', 'e5', 'Nc3'], [
      tnode(['e4', 'e5', 'Nc3'], 'white', [
        { san: 'Nc6', games: 30 },
        { san: 'Nf6', games: 60 },
      ]),
      tnode(['e4', 'e5', 'Nc3', 'Nf6'], 'white', [{ san: 'g3', games: 50, main: true }]),
      tnode(['e4', 'e5', 'Nc3', 'Nf6', 'g3'], 'white', [{ san: 'd5', games: 40 }]),
    ])
    expect(decisionNodes(t, [t], MINI_MASTERS)[2].moves.join(' ')).toBe('e4 e5 Nc3 Nf6 g3')
  })

  it('Black at the initial position: the first stem moves of every Black opening are covered', () => {
    const together = decisionNodes(MINI_CARO, MINI_TREES, MINI_MASTERS)
    expect(together[0].moves).toEqual([])
    expect(together[0].covered.sort()).toEqual(['d4', 'e4'])
    expect(together[0].coveredShare).toBe(0.8)
    // The tree ends after the second decision node (leaf after 3.d4 is your node with no moves).
    expect(together).toHaveLength(2)
    expect(together[1].coveredShare).toBe(0.7)
    expect(replyCoverage(together)).toBeCloseTo(0.75, 12)
    // Alone, only its own stem move is covered.
    expect(decisionNodes(MINI_CARO, [MINI_CARO], MINI_MASTERS)[0].coveredShare).toBe(0.5)
  })

  it("King's Indian: two stem nodes (start, after 1.d4 Nf6) and the tree root", () => {
    const nodes = decisionNodes(MINI_KID, MINI_TREES, MINI_MASTERS)
    expect(nodes.map((n) => n.source)).toEqual(['roots', 'roots', 'snapshot'])
    expect(nodes.map((n) => n.coveredShare)).toEqual([0.8, 0.7, 0.5])
    expect(replyCoverage(nodes)).toBeCloseTo(2 / 3, 12)
  })

  it('a node with total 0 has coveredShare null and is left out of the average', () => {
    const masters: MastersData = {
      ...MINI_MASTERS,
      snapshots: { ...MINI_MASTERS.snapshots, [CARO_KANN_ID]: { nodes: [xnode(['e4', 'c6'], 0, {})] } },
    }
    const nodes = decisionNodes(MINI_CARO, MINI_TREES, masters)
    expect(nodes[1].coveredShare).toBeNull()
    expect(replyCoverage(nodes)).toBe(0.8)
    expect(replyCoverage([])).toBeNull()
  })

  it('a decision node missing from the masters data throws', () => {
    const masters: MastersData = { roots: { nodes: [] }, snapshots: {} }
    expect(() => decisionNodes(MINI_VIENNA, MINI_TREES, masters)).toThrow(/not in the masters roots data/)
  })
})

describe('seeded gaps', () => {
  it('every uncovered reply with share >= 1% at the decision nodes, inclusive at exactly 1%', () => {
    expect(SEED_MIN_SHARE).toBe(0.01)
    const seeded = seededGaps([MINI_VIENNA], MINI_MASTERS, MINI_NAMES)
    // after 1.e4: c5 0.30, e6 0.20, Nf6 0.01 (d5 0.009 is below); tree root: Bc5 0.10; after g3: Bc5 0.20.
    expect(seeded.map((g) => g.moves.join(' ')).sort()).toEqual(
      ['e4 c5', 'e4 e6', 'e4 Nf6', 'e4 e5 Nc3 Bc5', 'e4 e5 Nc3 Nf6 g3 Bc5'].sort(),
    )
    expect(seeded.every((g) => g.seeded && g.notSeen && g.games === 0 && g.scoreRate === null)).toBe(true)
    const c5 = seeded.find((g) => g.played === 'c5')!
    expect(c5).toMatchObject({ masterGames: 300, masterTotal: 1000, masterShare: 0.3, name: 'Listed Test Name', eco: 'Z99', userColour: 'white', openingId: VIENNA_ID })
    expect(seeded.find((g) => g.played === 'e6')!.name).toBeNull()
  })

  it('a seeded reply shared by two openings (start position, both Black) is one gap with no single opening', () => {
    const seeded = seededGaps([MINI_CARO, MINI_KID], MINI_MASTERS, MINI_NAMES)
    const nf3 = seeded.filter((g) => g.moves.join(' ') === 'Nf3')
    expect(nf3).toHaveLength(1)
    expect(nf3[0].openingId).toBeNull()
    expect(nf3[0].masterShare).toBe(0.1)
  })

  it('a reply whose position is already a node of the same tree (as after a transposition) is not seeded', () => {
    const line = ['e4', 'e5', 'Nc3', 'Nf6', 'g3']
    const t = tree(VIENNA_ID, 'white', ['e4', 'e5', 'Nc3'], [
      tnode(['e4', 'e5', 'Nc3'], 'white', [{ san: 'Nf6', games: 60 }]),
      tnode(['e4', 'e5', 'Nc3', 'Nf6'], 'white', [{ san: 'g3', games: 50, main: true }]),
      tnode(line, 'white', [{ san: 'd5', games: 40 }]),
      tnode(['e4', 'e5', 'Nc3', 'Nf6', 'g3', 'Bc5'], 'white', []),
    ])
    const seeded = seededGaps([t], MINI_MASTERS, MINI_NAMES)
    expect(seeded.some((g) => g.moves.join(' ') === 'e4 e5 Nc3 Nf6 g3 Bc5')).toBe(false)
  })
})

describe('gaps from games: grouping, record, master share, ranking', () => {
  const results: MatchedGame[] = [
    mg('white', 'win', opponentLeft(VIENNA_ID, ['e4', 'c5'])),
    mg('white', 'draw', opponentLeft(VIENNA_ID, ['e4', 'c5'])),
    mg('white', 'win', opponentLeft(VIENNA_ID, ['e4', 'e6'])),
    mg('black', 'loss', firstMove('Nf3')),
    mg('white', 'loss', firstMove('Nf3')),
    mg('white', 'win', { kind: 'inBook', openingId: VIENNA_ID, plies: 10 }),
    mg('black', 'loss', { kind: 'noRepertoire', openingId: null, reason: 'no moves' }),
    mg('white', 'loss', { kind: 'userLeft', openingId: VIENNA_ID, played: 'Nf3', expected: ['Nc3'], ...pos(['e4', 'e5']) }),
  ]

  it('groups opponentLeft and noRepertoire first-move games by (user colour, position after the move)', () => {
    const gs = gaps(results, [], MINI_MASTERS, MINI_NAMES)
    expect(gs.map((g) => `${g.userColour} ${g.moves.join(' ')}`)).toEqual(['white e4 c5', 'white e4 e6', 'black Nf3', 'white Nf3'])
    const c5 = gs[0]
    expect(c5).toMatchObject({ games: 2, wins: 1, draws: 1, losses: 0, points: 1.5, scoreRate: 0.75, played: 'c5', seeded: false, notSeen: false })
    expect(c5.positionKey).toBe(keyAfter(['e4', 'c5']))
    expect(c5.fen).toBe(boardAfter(['e4', 'c5']).fen())
    expect(c5.name).toBe('Listed Test Name')
    // master share from the node before the move (roots after 1.e4)
    expect(c5).toMatchObject({ masterGames: 300, masterTotal: 1000, masterShare: 0.3 })
    // the noRepertoire games: share from the initial position; no opening
    expect(gs[2]).toMatchObject({ masterShare: 0.1, openingId: null, games: 1, scoreRate: 0 })
  })

  it('ranks by games, then master share (e6 0.20 before Nf3 0.10), unknown share last', () => {
    const gs = gaps(results, [], MINI_MASTERS, MINI_NAMES)
    expect(gs[1].played).toBe('e6')
    expect(gs[1].masterShare).toBe(0.2)
    const unknown = gaps([mg('white', 'win', opponentLeft(VIENNA_ID, ['e4', 'a5']))], [], MINI_MASTERS, MINI_NAMES)[0]
    expect(unknown.masterShare).toBeNull()
    expect(unknown.masterGames).toBeNull()
    expect(unknown.masterTotal).toBe(1000)
  })

  it('the deterministic tiebreak is the SAN line, then position key, then colour', () => {
    const base = gaps(results, [], MINI_MASTERS, MINI_NAMES)
    const a = { ...base[0], games: 1, masterShare: 0.5, moves: ['e4', 'a6'] }
    const b = { ...base[0], games: 1, masterShare: 0.5, moves: ['e4', 'b6'] }
    expect([b, a].sort(compareGaps)).toEqual([a, b])
    const w = { ...a, userColour: 'white' as const }
    const bl = { ...a, userColour: 'black' as const }
    expect([w, bl].sort(compareGaps)).toEqual([bl, w])
    // input order does not change the ranking
    expect(gaps([...results].reverse(), [], MINI_MASTERS, MINI_NAMES).map((g) => g.id)).toEqual(base.map((g) => g.id))
  })

  it('merges with seeded gaps: same id is one gap, seeded and seen; unseen ones stay notSeen', () => {
    const gs = gaps(results, [MINI_VIENNA], MINI_MASTERS, MINI_NAMES)
    const c5 = gs.filter((g) => g.moves.join(' ') === 'e4 c5')
    expect(c5).toHaveLength(1)
    expect(c5[0]).toMatchObject({ seeded: true, notSeen: false, games: 2, masterShare: 0.3, openingId: VIENNA_ID })
    const nf6 = gs.find((g) => g.moves.join(' ') === 'e4 Nf6')!
    expect(nf6).toMatchObject({ seeded: true, notSeen: true, games: 0 })
    // games first: seen gaps rank above every unseen seeded gap
    expect(gs.slice(0, 4).every((g) => g.games > 0)).toBe(true)
    expect(sansOf(gs.slice(4))).toEqual(['Bc5', 'Bc5', 'Nf6'])
    expect(gs.slice(4).map((g) => g.masterShare)).toEqual([0.2, 0.1, 0.01])
  })
})

describe('scores', () => {
  const r = (userColor: Colour, result: GameResult, outcome: MatchOutcome) => mg(userColor, result, outcome)
  const results: MatchedGame[] = [
    r('white', 'win', { kind: 'inBook', openingId: VIENNA_ID, plies: 20 }),
    r('white', 'draw', { kind: 'treeEnded', openingId: VIENNA_ID, ...pos(['e4', 'e5', 'Nc3']) }),
    r('white', 'loss', { kind: 'userLeft', openingId: VIENNA_ID, played: 'Nf3', expected: ['Nc3'], ...pos(['e4', 'e5']) }),
    r('white', 'loss', opponentLeft(VIENNA_ID, ['e4', 'c5'])),
    r('black', 'win', firstMove('Nf3')),
  ]

  it('in-book rate (inBook incl. treeEnded / assigned games), outside rate, coverage, score by colour', () => {
    const s = scores(results, MINI_TREES, MINI_MASTERS)
    expect(s.total).toBe(5)
    expect(s.noRepertoire).toBe(1)
    expect(s.outsideRepertoireRate).toBe(0.2)
    expect(s.perOpening[VIENNA_ID]).toMatchObject({ games: 4, inBook: 2, inBookRate: 0.5 })
    expect(s.perOpening[CARO_KANN_ID]).toMatchObject({ games: 0, inBook: 0, inBookRate: null })
    expect(s.perOpening[VIENNA_ID].replyCoverage).toBeCloseTo(0.7, 12)
    expect(s.perOpening[CARO_KANN_ID].replyCoverage).toBeCloseTo(0.75, 12)
    expect(s.perOpening[KINGS_INDIAN_ID].replyCoverage).toBeCloseTo(2 / 3, 12)
    expect(s.overallCoverage).toBeCloseTo((0.7 + 0.75 + 2 / 3) / 3, 12)
    expect(s.asWhite).toEqual({ games: 4, wins: 1, draws: 1, losses: 2, points: 1.5, scoreRate: 0.375 })
    expect(s.asBlack).toEqual({ games: 1, wins: 1, draws: 0, losses: 0, points: 1, scoreRate: 1 })
  })

  it('no games: rates and score rates are null, coverage still computed', () => {
    const s = scores([], MINI_TREES, MINI_MASTERS)
    expect(s.outsideRepertoireRate).toBeNull()
    expect(s.asWhite.scoreRate).toBeNull()
    expect(s.asBlack.scoreRate).toBeNull()
    for (const id of MATCH_OPENING_IDS) expect(s.perOpening[id].inBookRate).toBeNull()
    expect(s.overallCoverage).not.toBeNull()
  })
})

// ---- real data ----------------------------------------------------------------------------

const readJson = (rel: string): unknown => JSON.parse(readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8'))
const REAL_TREES = MATCH_OPENING_IDS.map((id) => readJson(`data/repertoire/${id}.tree.json`) as LineTree)
const REAL_MASTERS: MastersData = {
  roots: readJson('data/raw/explorer/masters-roots.json') as MastersFile,
  snapshots: Object.fromEntries(REPERTOIRE_OPENINGS.map((o) => [o.id, readJson(o.snapshot) as MastersFile])),
}
const ROOT_NODES = (REAL_MASTERS.roots as MastersFile).nodes

/** The raw explorer node of a file at a position key (play replayed with chess.js; largest total on a duplicate). */
function rawNodeAt(file: MastersFile, key: string): ExplorerNode | null {
  let best: ExplorerNode | null = null
  for (const n of file.nodes) {
    const c = new Chess()
    for (const raw of n.play) {
      const uci = explorerUciToStandard(c.fen(), raw)
      c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), ...(uci.length > 4 ? { promotion: uci[4] } : {}) })
    }
    if (normaliseFen(c.fen()) === key && (!best || best.total < n.total)) best = n
  }
  return best
}

/** Replies at a roots node (by UCI play) with share >= SEED_MIN_SHARE, from the file, most games first. */
function rootsAtLeast(play: string[]): { san: string; share: number }[] {
  const node = ROOT_NODES.find((n) => n.play.join(' ') === play.join(' '))!
  return node.moves
    .map((m) => ({ san: m.san, share: (m.white + m.draws + m.black) / node.total }))
    .filter((m) => m.share >= SEED_MIN_SHARE)
}
function rootsShare(play: string[], san: string): number {
  const node = ROOT_NODES.find((n) => n.play.join(' ') === play.join(' '))!
  const m = node.moves.find((x) => x.san === san)!
  return (m.white + m.draws + m.black) / node.total
}

describe('real data: seeded gaps and reply coverage', () => {
  const pct = (x: number | null) => (x === null ? 'null' : `${(x * 100).toFixed(2)}%`)

  it('after 1.e4 (Vienna, White) the seeded set is every >= 1% reply but e5 and contains c5, e6, c6, d6, g6', () => {
    const vienna = REAL_TREES.find((t) => t.opening.id === VIENNA_ID)!
    const node = decisionNodes(vienna, REAL_TREES, REAL_MASTERS)[0]
    expect(node.moves).toEqual(['e4'])
    const expected = rootsAtLeast(['e2e4']).map((m) => m.san).filter((s) => s !== 'e5')
    const seeded = seededGaps([vienna], REAL_MASTERS, ecoNames).filter((g) => g.moves.length === 2)
    expect(sansOf(seeded).sort()).toEqual([...expected].sort())
    for (const san of ['c5', 'e6', 'c6', 'd6', 'g6']) expect(sansOf(seeded)).toContain(san)
    for (const g of seeded) expect(g.masterShare!).toBeCloseTo(rootsShare(['e2e4'], g.played), 12)
  })

  it("after 1.d4 Nf6 (King's Indian, Black) the seeded set is every >= 1% reply but c4 and contains Nf3, Bg5, Bf4", () => {
    const kid = REAL_TREES.find((t) => t.opening.id === KINGS_INDIAN_ID)!
    const node = decisionNodes(kid, REAL_TREES, REAL_MASTERS)[1]
    expect(node.moves).toEqual(['d4', 'Nf6'])
    const expected = rootsAtLeast(['d2d4', 'g8f6']).map((m) => m.san).filter((s) => s !== 'c4')
    const seeded = seededGaps([kid], REAL_MASTERS, ecoNames).filter((g) => g.moves.length === 3)
    expect(sansOf(seeded).sort()).toEqual([...expected].sort())
    for (const san of ['Nf3', 'Bg5', 'Bf4']) expect(sansOf(seeded)).toContain(san)
    for (const g of seeded) expect(g.masterShare!).toBeCloseTo(rootsShare(['d2d4', 'g8f6'], g.played), 12)
  })

  it('the brief examples below the old 3% (g6 after 1.e4, Bf4 after 1.d4 Nf6) are now seeded', () => {
    const seeded = seededGaps(REAL_TREES, REAL_MASTERS, ecoNames)
    const g6 = seeded.find((g) => g.moves.join(' ') === 'e4 g6')!
    const bf4 = seeded.find((g) => g.moves.join(' ') === 'd4 Nf6 Bf4')!
    expect(g6.masterShare).toBeCloseTo(rootsShare(['e2e4'], 'g6'), 12)
    expect(bf4.masterShare).toBeCloseTo(rootsShare(['d2d4', 'g8f6'], 'Bf4'), 12)
    for (const g of [g6, bf4]) {
      expect(g.masterShare!).toBeGreaterThanOrEqual(SEED_MIN_SHARE)
      expect(g.masterShare!).toBeLessThan(0.03)
      expect(g).toMatchObject({ seeded: true, notSeen: true })
    }
  })

  it('at every decision node, seeded = exactly the non-covered replies >= 1% in the data file (roots or snapshot), each share >= 1%', () => {
    const seeded = seededGaps(REAL_TREES, REAL_MASTERS, ecoNames)
    for (const tree of REAL_TREES) {
      for (const n of decisionNodes(tree, REAL_TREES, REAL_MASTERS)) {
        const file = n.source === 'roots' ? REAL_MASTERS.roots : REAL_MASTERS.snapshots[tree.opening.id]
        const raw = rawNodeAt(file, n.positionKey)!
        expect(raw).not.toBeNull()
        expect(raw.total).toBe(n.total)
        const want = raw.moves
          .filter((m) => (m.white + m.draws + m.black) / raw.total >= SEED_MIN_SHARE && !n.covered.includes(m.san))
          .filter((m) => !tree.nodes[normaliseFen(new Chess(n.fen).move(m.san).after)])
          .map((m) => m.san)
          .sort()
        const here = seeded.filter((g) => g.userColour === tree.opening.colour && g.moves.slice(0, -1).join(' ') === n.moves.join(' '))
        expect(here.map((g) => g.played).sort()).toEqual(want)
        for (const g of here) expect(g.masterShare!).toBeGreaterThanOrEqual(SEED_MIN_SHARE)
      }
    }
  }, 60_000) // T-705: the deeper snapshots make this scan take ~5 s; the default 5 s timeout failed under full-suite load

  it('reply coverage per opening and overall lie in [0, 1]; prints the decision nodes and seeded sets', () => {
    const s = scores([], REAL_TREES, REAL_MASTERS)
    const seeded = seededGaps(REAL_TREES, REAL_MASTERS, ecoNames)
    const lines: string[] = []
    for (const id of MATCH_OPENING_IDS) {
      const o = s.perOpening[id]
      expect(o.nodes).toHaveLength(SEED_NODES_PER_OPENING)
      lines.push(`${id}: reply coverage ${pct(o.replyCoverage)}`)
      for (const n of o.nodes) {
        expect(n.coveredShare).not.toBeNull()
        expect(n.coveredShare!).toBeGreaterThanOrEqual(0)
        expect(n.coveredShare!).toBeLessThanOrEqual(1)
        const here = seeded.filter((g) => g.moves.length === n.moves.length + 1 && g.moves.slice(0, -1).join(' ') === n.moves.join(' '))
        lines.push(
          `  node ${n.index} [${n.source}] after "${n.moves.join(' ') || '(start)'}" total ${n.total}: covered ${n.covered.join(',')} = ${pct(n.coveredShare)}; seeded ${here.map((g) => `${g.played} ${pct(g.masterShare)}`).join(', ') || '-'}`,
        )
      }
      expect(o.replyCoverage!).toBeGreaterThanOrEqual(0)
      expect(o.replyCoverage!).toBeLessThanOrEqual(1)
    }
    lines.push(`overall reply coverage ${pct(s.overallCoverage)}`)
    console.log(lines.join('\n'))
    expect(s.overallCoverage!).toBeGreaterThanOrEqual(0)
    expect(s.overallCoverage!).toBeLessThanOrEqual(1)
  })

  it("T-707: games leaving Stockfish's continuation (your other choice or another opponent reply) are never gaps and stay in book", () => {
    const games: GameSummary[] = []
    for (const tree of REAL_TREES) {
      const book = bookPositionKeys(tree)
      // Engine nodes reached by book moves: where the explorer data ends and Stockfish's line starts.
      const starts = Object.values(tree.nodes).filter(
        (n) => n.engine === true && book.has(n.key) && n.moves.length > 0 && n.line.length < 16 && bookMoves(n).length === 0,
      )
      for (const yours of [true, false]) {
        const s = starts.find((n) => n.yours === yours && matchGames([summary(tree.opening.colour, 'win', [...n.line])], REAL_TREES).results[0].outcome.kind === 'inBook')
        if (!s) continue
        const main = s.moves[0].san
        const legal = new Chess(s.fen).moves()
        const prefer = yours ? (s.engineTop ?? []).map((t) => t.san) : []
        const alt = [...prefer, ...legal].find((x) => x !== main && legal.includes(x)) as string
        games.push(summary(tree.opening.colour, 'loss', [...s.line, alt]))
      }
    }
    expect(games.length).toBeGreaterThan(1)
    const { results } = matchGames(games, REAL_TREES)
    for (const r of results) expect(r.outcome.kind).toBe('treeEnded')
    const gs = gaps(results, REAL_TREES, REAL_MASTERS, ecoNames)
    // No gap draws a game from them: every gap with a game would come from an opponentLeft or 'first move'.
    expect(gs.filter((g) => g.games > 0)).toEqual([])
    const s = scores(results, REAL_TREES, REAL_MASTERS)
    for (const id of MATCH_OPENING_IDS) if (s.perOpening[id].games > 0) expect(s.perOpening[id].inBookRate).toBe(1)
  }, 60_000)

  it('T-707: the decision nodes and seeded gaps never come from the engine continuation', () => {
    for (const tree of REAL_TREES) {
      const book = bookPositionKeys(tree)
      for (const n of decisionNodes(tree, REAL_TREES, REAL_MASTERS)) {
        if (n.source === 'snapshot') {
          expect(book.has(n.positionKey)).toBe(true)
          expect(tree.nodes[n.positionKey].engine).toBeUndefined()
        }
      }
    }
  })

  it('end to end on synthetic games: matchGames then gaps marks a reached seeded gap as seen', () => {
    const games = [summary('white', 'win', ['e4', 'c5', 'Nf3']), summary('black', 'draw', ['Nf3', 'Nf6'])]
    const { results } = matchGames(games, REAL_TREES)
    const gs = gaps(results, REAL_TREES, REAL_MASTERS, ecoNames)
    const c5 = gs.find((g) => g.id === `white ${keyAfter(['e4', 'c5'])}`)!
    expect(c5).toMatchObject({ seeded: true, notSeen: false, games: 1, points: 1 })
    expect(c5.masterShare).toBeCloseTo(rootsShare(['e2e4'], 'c5'), 12)
    const nf3 = gs.find((g) => g.id === `black ${keyAfter(['Nf3'])}`)!
    expect(nf3).toMatchObject({ seeded: true, notSeen: false, games: 1, points: 0.5, openingId: null })
    expect(gs[0].games).toBe(1)
    expect(gs.filter((g) => g.games === 0).every((g) => g.notSeen)).toBe(true)
  })
})
