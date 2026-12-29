import { readFileSync } from 'node:fs'
import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { normaliseFen } from '../openings/book'
import type { GameSummary } from '../progress/types'
import { REPERTOIRE_OPENINGS } from '../repertoire/openings'
import type { LineTree, TreeMove, TreeNode } from '../repertoire/types'
import {
  BRIEF_STEMS,
  CARO_KANN_ID,
  KINGS_INDIAN_ID,
  MATCH_MAX_PLY,
  MATCH_OPENING_IDS,
  VIENNA_ID,
  checkStems,
  matchGame,
  matchGames,
  readGame,
} from './match'
import type { MatchOutcome } from './match'

// Synthetic games only: fake urls, no names, every SAN list checked legal by chess.js.

const loadTree = (id: string): LineTree =>
  JSON.parse(readFileSync(new URL(`../../data/repertoire/${id}.tree.json`, import.meta.url), 'utf8')) as LineTree

const VIENNA = loadTree(VIENNA_ID)
const CARO = loadTree(CARO_KANN_ID)
const KID = loadTree(KINGS_INDIAN_ID)
const TREES = [VIENNA, KID, CARO]

/** Every hand-built game of this file, for the property test. */
const ALL_GAMES: GameSummary[] = []
let gameNo = 0

/** A synthetic game; throws if a SAN is illegal (unless `allowIllegal`). */
function game(userColor: 'white' | 'black', sanPlies: string[], allowIllegal = false): GameSummary {
  if (!allowIllegal) {
    const c = new Chess()
    for (const san of sanPlies) c.move(san) // throws on an illegal move
  }
  gameNo++
  const g: GameSummary = {
    url: `synthetic://test-game-${gameNo}`,
    userColor,
    result: (['win', 'draw', 'loss'] as const)[gameNo % 3],
    timeClass: 'blitz',
    date: '2026-01-01',
    opponentRating: null,
    sanPlies,
  }
  ALL_GAMES.push(g)
  return g
}

function keyAfter(sans: string[]): string {
  const c = new Chess()
  for (const s of sans) c.move(s)
  return normaliseFen(c.fen())
}

/** A legal move at `sans` that is not in `exclude` and does not lead to a node of `tree`. */
function offTreeMove(tree: LineTree, sans: string[], exclude: string[]): string {
  const c = new Chess()
  for (const s of sans) c.move(s)
  for (const m of c.moves()) {
    if (exclude.includes(m)) continue
    if (tree.nodes[keyAfter([...sans, m])]) continue
    return m
  }
  throw new Error('no off-tree move found')
}

/**
 * A synthetic line tree for rule tests: every move after the stem along each
 * line is an edge (yours or a reply). Not chess advice, only structure.
 */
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
  const rootKey = normaliseFen(root.fen())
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
  return {
    opening: { id, name: id, colour, start: [...start], snapshot: 'synthetic' },
    rootKey,
    nodes,
    items: [],
  }
}

/** Outcome fields that must hold for every game. */
function checkInvariants(g: GameSummary, o: MatchOutcome, trees: LineTree[]): void {
  const kinds = ['inBook', 'treeEnded', 'userLeft', 'opponentLeft', 'noRepertoire']
  expect(kinds.filter((k) => k === o.kind)).toHaveLength(1)
  const userParity = g.userColor === 'white' ? 1 : 0
  if (o.kind === 'noRepertoire') {
    expect(o.openingId).toBeNull()
    if (o.reason === 'first move') {
      expect(o.ply).toBe(1)
      expect(o.positionKey).toBe(keyAfter(o.moves))
      expect(o.moves).toHaveLength(1)
    }
    return
  }
  expect(MATCH_OPENING_IDS).toContain(o.openingId)
  if (o.kind === 'inBook') {
    expect(o.plies).toBeLessThanOrEqual(MATCH_MAX_PLY)
    return
  }
  expect(o.ply).toBeLessThanOrEqual(MATCH_MAX_PLY)
  expect(o.positionKey).toBe(keyAfter(o.moves))
  expect(normaliseFen(o.fen)).toBe(o.positionKey)
  if (o.kind === 'userLeft') {
    expect(o.ply % 2).toBe(userParity)
    expect(o.moves).toHaveLength(o.ply - 1) // position BEFORE the user's move
    expect(o.expected).not.toContain(o.played)
    expect(o.expected.length).toBeGreaterThan(0)
  }
  if (o.kind === 'opponentLeft') {
    expect(o.ply % 2).toBe(1 - userParity)
    expect(o.moves).toHaveLength(o.ply) // position AFTER the opponent's move
    expect(o.moves[o.ply - 1]).toBe(o.played)
  }
  if (o.kind === 'treeEnded') {
    const tree = trees.find((t) => t.opening.id === o.openingId) as LineTree
    expect(tree.nodes[o.positionKey].moves).toHaveLength(0)
  }
  if (o.kind === 'userLeft' || o.kind === 'opponentLeft') {
    // The first deviation decides: the same game cut before the deviating ply is not a deviation.
    const before = matchGame({ ...g, sanPlies: g.sanPlies.slice(0, o.ply - 1) }, trees)
    expect(['inBook', 'treeEnded', 'noRepertoire']).toContain(before.kind)
  }
}

// ---- stems ----------------------------------------------------------------------------

describe('stems', () => {
  it('BRIEF_STEMS equal openings.json and the committed trees', () => {
    for (const id of MATCH_OPENING_IDS) {
      const config = REPERTOIRE_OPENINGS.find((o) => o.id === id)
      expect(config, id).toBeDefined()
      expect(config?.start).toEqual(BRIEF_STEMS[id])
      expect(TREES.find((t) => t.opening.id === id)?.opening.start).toEqual(BRIEF_STEMS[id])
    }
  })

  it('every stem reaches its tree root position', () => {
    for (const tree of TREES) {
      expect(keyAfter(tree.opening.start), tree.opening.id).toBe(tree.rootKey)
      expect(tree.nodes[tree.rootKey]).toBeDefined()
    }
    expect(() => checkStems(TREES)).not.toThrow()
  })

  it('checkStems rejects a tree whose stem does not reach its root, or a wrong stem, or a missing tree', () => {
    const wrongRoot: LineTree = { ...VIENNA, rootKey: CARO.rootKey }
    expect(() => checkStems([wrongRoot, KID, CARO])).toThrow(/does not reach the tree root/)
    const wrongStem: LineTree = { ...CARO, opening: { ...CARO.opening, start: ['e4', 'c5'] } }
    expect(() => checkStems([VIENNA, KID, wrongStem])).toThrow(/is not the brief's/)
    expect(() => checkStems([VIENNA, KID])).toThrow(/exactly one tree for caro-kann/)
    expect(() => matchGames([], [VIENNA, KID])).toThrow()
  })
})

// ---- assignment and stem outcomes ------------------------------------------------------------

describe('tree assignment and stem deviations', () => {
  const viennaReply = VIENNA.nodes[VIENNA.rootKey].moves[0].san
  const caroReply = CARO.nodes[CARO.rootKey].moves[0].san
  const kidReply = KID.nodes[KID.rootKey].moves[0].san

  it('user White uses the Vienna', () => {
    const o = matchGame(game('white', ['e4', 'e5', 'Nc3', viennaReply]), TREES)
    expect(o).toEqual({ kind: 'inBook', openingId: VIENNA_ID, plies: 4 })
  })

  it('user Black facing 1.e4 uses the Caro-Kann, facing 1.d4 the KID', () => {
    expect(matchGame(game('black', ['e4', 'c6', caroReply]), TREES)).toEqual({ kind: 'inBook', openingId: CARO_KANN_ID, plies: 3 })
    expect(matchGame(game('black', ['d4', 'Nf6', 'c4', 'g6', kidReply]), TREES)).toEqual({ kind: 'inBook', openingId: KINGS_INDIAN_ID, plies: 5 })
  })

  it('White playing 2.Nf3 instead of 2.Nc3 is userLeft at ply 3', () => {
    const o = matchGame(game('white', ['e4', 'e5', 'Nf3', 'Nc6']), TREES)
    expect(o).toMatchObject({ kind: 'userLeft', openingId: VIENNA_ID, ply: 3, played: 'Nf3', expected: ['Nc3'], positionKey: keyAfter(['e4', 'e5']), moves: ['e4', 'e5'] })
  })

  it('Black answering 1.e4 with 1...e5 is userLeft at ply 2', () => {
    const o = matchGame(game('black', ['e4', 'e5', 'Nf3']), TREES)
    expect(o).toMatchObject({ kind: 'userLeft', openingId: CARO_KANN_ID, ply: 2, played: 'e5', expected: ['c6'], positionKey: keyAfter(['e4']) })
  })

  it('opponent 1...d5 against the Vienna is opponentLeft at ply 2, keyed AFTER the move', () => {
    const o = matchGame(game('white', ['e4', 'd5', 'exd5']), TREES)
    expect(o).toMatchObject({ kind: 'opponentLeft', openingId: VIENNA_ID, ply: 2, played: 'd5', positionKey: keyAfter(['e4', 'd5']), moves: ['e4', 'd5'] })
  })

  it('opponent leaving the KID stem (2.Nf3 instead of 2.c4) is opponentLeft at ply 3', () => {
    const o = matchGame(game('black', ['d4', 'Nf6', 'Nf3', 'g6']), TREES)
    expect(o).toMatchObject({ kind: 'opponentLeft', openingId: KINGS_INDIAN_ID, ply: 3, played: 'Nf3', positionKey: keyAfter(['d4', 'Nf6', 'Nf3']) })
  })

  it('a user-White game opening 1.d4 is noRepertoire (first move)', () => {
    const o = matchGame(game('white', ['d4', 'd5', 'c4']), TREES)
    expect(o).toEqual({ kind: 'noRepertoire', openingId: null, reason: 'first move', played: 'd4', ply: 1, positionKey: keyAfter(['d4']), fen: expect.any(String), moves: ['d4'] })
  })

  it('user Black facing 1.c4 is noRepertoire (first move), keyed after 1.c4', () => {
    const o = matchGame(game('black', ['c4', 'e5', 'Nc3']), TREES)
    expect(o).toMatchObject({ kind: 'noRepertoire', reason: 'first move', ply: 1, played: 'c4', positionKey: keyAfter(['c4']) })
  })

  it('a game shorter than the walk that stays on the stem or tree is inBook', () => {
    expect(matchGame(game('white', ['e4', 'e5']), TREES)).toEqual({ kind: 'inBook', openingId: VIENNA_ID, plies: 2 })
    expect(matchGame(game('black', ['d4', 'Nf6', 'c4']), TREES)).toEqual({ kind: 'inBook', openingId: KINGS_INDIAN_ID, plies: 3 })
    expect(matchGame(game('white', ['e4']), TREES)).toEqual({ kind: 'inBook', openingId: VIENNA_ID, plies: 1 })
  })
})

// ---- tree outcomes on the real trees -------------------------------------------------------

describe('tree outcomes (real trees)', () => {
  it('userLeft inside the tree: keyed BEFORE the move, expected = the tree moves (accepted or main)', () => {
    const root = VIENNA.nodes[VIENNA.rootKey]
    const reply = root.moves[0]
    const mine = VIENNA.nodes[reply.to]
    expect(mine.yours).toBe(true)
    const line = [...VIENNA.opening.start, reply.san]
    const bad = offTreeMove(VIENNA, line, mine.moves.map((m) => m.san))
    const o = matchGame(game('white', [...line, bad]), TREES)
    expect(o).toMatchObject({ kind: 'userLeft', openingId: VIENNA_ID, ply: 5, played: bad, positionKey: mine.key, expected: mine.moves.map((m) => m.san) })
  })

  it('opponentLeft inside the tree: a reply outside the reply table, keyed AFTER the move', () => {
    const root = CARO.nodes[CARO.rootKey]
    expect(root.yours).toBe(false)
    const line = [...CARO.opening.start]
    const odd = offTreeMove(CARO, line, root.moves.map((m) => m.san))
    const o = matchGame(game('black', [...line, odd, 'd5']), TREES)
    expect(o).toMatchObject({ kind: 'opponentLeft', openingId: CARO_KANN_ID, ply: 3, played: odd, positionKey: keyAfter([...line, odd]) })
  })

  it('treeEnded when the game goes on past a leaf before ply 20 (counts as inBook)', () => {
    let covered = 0
    for (const tree of TREES) {
      const leaf = Object.values(tree.nodes).find((n) => n.moves.length === 0 && n.line.length < MATCH_MAX_PLY)
      // T-707: the engine continuation runs every line to the matcher's ply limit, so a tree
      // (kings-indian) can have no leaf before ply 20 at all; the others still do (decided ends).
      if (!leaf) continue
      covered++
      const l = leaf as TreeNode
      const c = new Chess(l.fen)
      const extra = c.moves()[0]
      const userColor = tree.opening.colour
      const o = matchGame(game(userColor, [...l.line, extra]), TREES)
      expect(o).toMatchObject({ kind: 'treeEnded', openingId: tree.opening.id, ply: l.line.length, positionKey: l.key })
      // The same game ending at the leaf is plain inBook.
      expect(matchGame(game(userColor, [...l.line]), TREES)).toEqual({ kind: 'inBook', openingId: tree.opening.id, plies: l.line.length })
    }
    expect(covered).toBeGreaterThan(0)
  })

  it('a game in book from a line deep in each tree stays in book', () => {
    for (const tree of TREES) {
      const deepest = Object.values(tree.nodes).reduce((a, b) => (b.line.length > a.line.length ? b : a))
      const o = matchGame(game(tree.opening.colour, [...deepest.line]), TREES)
      // T-705: the deeper trees reach past the matcher's ply limit (20), so the walk reports at most MATCH_MAX_PLY.
      expect(o).toEqual({ kind: 'inBook', openingId: tree.opening.id, plies: Math.min(deepest.line.length, MATCH_MAX_PLY) })
    }
  })
})

// ---- the ply limit ------------------------------------------------------------------------

describe('ply limit', () => {
  // A legal 24-ply synthetic sequence after the Vienna stem (structure only).
  const long = ['e4', 'e5', 'Nc3', 'Nf6', 'f4', 'd5', 'fxe5', 'Nxe4', 'Nf3', 'Be7', 'd4', 'O-O', 'Bd3', 'f5', 'exf6', 'Bxf6', 'O-O', 'Nc6', 'Ne2', 'Bg4', 'c3', 'Qd7', 'Qc2', 'Rae8']
  const tree = syntheticTree(VIENNA_ID, 'white', ['e4', 'e5', 'Nc3'], [long])
  const trees = [tree, KID, CARO]

  it('stops at ply 20: a deviation at ply 21 is not seen', () => {
    const g = game('white', [...long.slice(0, 20), 'h3', 'h6'])
    expect(matchGame(g, trees)).toEqual({ kind: 'inBook', openingId: VIENNA_ID, plies: 20 })
  })

  it('a deviation at ply 20 is seen', () => {
    const g = game('white', [...long.slice(0, 19), 'h6'])
    expect(matchGame(g, trees)).toMatchObject({ kind: 'opponentLeft', ply: 20, played: 'h6' })
  })
})

// ---- transpositions --------------------------------------------------------------------------

describe('transpositions (by position key, D49)', () => {
  it('real Vienna tree: two move orders into one node give the same outcome afterwards', () => {
    // Find a node of the real tree that two different parents reach.
    const incoming = new Map<string, { parent: TreeNode; san: string }[]>()
    for (const n of Object.values(VIENNA.nodes)) {
      for (const m of n.moves) incoming.set(m.to, [...(incoming.get(m.to) ?? []), { parent: n, san: m.san }])
    }
    const [toKey, ins] = [...incoming].find(([, v]) => v.length > 1 && new Set(v.map((x) => x.parent.key)).size > 1) as [string, { parent: TreeNode; san: string }[]]
    const a = [...ins[0].parent.line, ins[0].san]
    const b = [...ins[1].parent.line, ins[1].san]
    expect(a).not.toEqual(b)
    expect(keyAfter(a)).toBe(toKey)
    expect(keyAfter(b)).toBe(toKey)
    expect(a.length).toBeLessThan(MATCH_MAX_PLY)
    const node = VIENNA.nodes[toKey]
    const oa = matchGame(game('white', a), TREES)
    const ob = matchGame(game('white', b), TREES)
    expect(oa).toEqual({ kind: 'inBook', openingId: VIENNA_ID, plies: a.length })
    expect(ob).toEqual({ kind: 'inBook', openingId: VIENNA_ID, plies: b.length })
    // Continue both with the same off-tree move: same deviation, same position key.
    const dev = offTreeMove(VIENNA, a, node.moves.map((m) => m.san))
    const da = matchGame(game('white', [...a, dev]), TREES)
    const db = matchGame(game('white', [...b, dev]), TREES)
    expect(da.kind).toBe(node.yours ? 'userLeft' : 'opponentLeft')
    expect(db.kind).toBe(da.kind)
    expect('positionKey' in da && 'positionKey' in db && da.positionKey === db.positionKey).toBe(true)
  })

  it('a move outside the reply table that lands on another node of the same tree stays in book', () => {
    // Synthetic tree: line 1 reaches X = (stem Nf6 Nf3 Nc6); line 2 has only ...Bc5 after (stem Nc6 Nf3).
    const t = syntheticTree(VIENNA_ID, 'white', ['e4', 'e5', 'Nc3'], [
      ['e4', 'e5', 'Nc3', 'Nf6', 'Nf3', 'Nc6', 'Bb5'],
      ['e4', 'e5', 'Nc3', 'Nc6', 'Nf3', 'Bc5'],
    ])
    const trees = [t, KID, CARO]
    expect(keyAfter(['e4', 'e5', 'Nc3', 'Nc6', 'Nf3', 'Nf6'])).toBe(keyAfter(['e4', 'e5', 'Nc3', 'Nf6', 'Nf3', 'Nc6']))
    const g = game('white', ['e4', 'e5', 'Nc3', 'Nc6', 'Nf3', 'Nf6', 'Bb5'])
    expect(matchGame(g, trees)).toEqual({ kind: 'inBook', openingId: VIENNA_ID, plies: 7 })
    // Without the transposition the same reply is opponentLeft.
    const g2 = game('white', ['e4', 'e5', 'Nc3', 'Nc6', 'Nf3', 'd6'])
    expect(matchGame(g2, trees)).toMatchObject({ kind: 'opponentLeft', ply: 6, played: 'd6' })
  })

  it('a game reaching the stem end by another order is in the tree (KID 1.d4 g6 2.c4 Nf6)', () => {
    const order = ['d4', 'g6', 'c4', 'Nf6']
    expect(keyAfter(order)).toBe(KID.rootKey)
    const reply = KID.nodes[KID.rootKey].moves[0].san
    expect(matchGame(game('black', [...order, reply]), TREES)).toEqual({ kind: 'inBook', openingId: KINGS_INDIAN_ID, plies: 5 })
  })

  it('user White reaching the Vienna stem end by 1.Nc3 e5 2.e4 is in the tree', () => {
    const order = ['Nc3', 'e5', 'e4']
    expect(keyAfter(order)).toBe(VIENNA.rootKey)
    expect(matchGame(game('white', order), TREES)).toEqual({ kind: 'inBook', openingId: VIENNA_ID, plies: 3 })
  })

  it('user Black facing 1.c4 stays noRepertoire even when it transposes to the KID stem (brief rule)', () => {
    const order = ['c4', 'g6', 'd4', 'Nf6']
    expect(keyAfter(order)).toBe(KID.rootKey)
    expect(matchGame(game('black', order), TREES)).toMatchObject({ kind: 'noRepertoire', reason: 'first move', played: 'c4' })
  })
})

// ---- unreadable input ----------------------------------------------------------------------------

describe('unreadable SAN (defensive, never throws)', () => {
  it('reads up to the last legal ply, as if the game ended there', () => {
    const g = game('white', ['e4', 'e5', 'Nc3', 'Zz9', 'Nf6'], true)
    expect(matchGame(g, TREES)).toEqual({ kind: 'inBook', openingId: VIENNA_ID, plies: 3 })
    expect(readGame(g.sanPlies).truncated).toBe(true)
  })

  it('a deviation before the unreadable ply still decides', () => {
    const g = game('white', ['e4', 'e5', 'Nf3', 'Ke9'], true)
    expect(matchGame(g, TREES)).toMatchObject({ kind: 'userLeft', ply: 3 })
  })

  it('no readable ply (illegal first move, or no moves) is noRepertoire (no moves)', () => {
    expect(matchGame(game('white', ['e5'], true), TREES)).toEqual({ kind: 'noRepertoire', openingId: null, reason: 'no moves' })
    expect(matchGame(game('black', [], true), TREES)).toEqual({ kind: 'noRepertoire', openingId: null, reason: 'no moves' })
    const junk = { userColor: 'black' as const, sanPlies: [null, 42] as unknown as string[] }
    expect(matchGame(junk, TREES)).toEqual({ kind: 'noRepertoire', openingId: null, reason: 'no moves' })
  })

  it('accepts SAN with check marks or annotations as chess.js reads them', () => {
    const g = game('white', ['e4', 'e5', 'Nc3!'], true)
    expect(matchGame(g, TREES).kind).toBe('inBook')
  })
})

// ---- aggregation and the one-outcome property ------------------------------------------------------

describe('matchGames and the one-outcome property', () => {
  it('every hand-built game has exactly one valid outcome (property over all games of this file)', () => {
    expect(ALL_GAMES.length).toBeGreaterThan(30)
    // Games written for a synthetic tree are matched on the real trees here; the invariants hold either way.
    for (const g of ALL_GAMES) checkInvariants(g, matchGame(g, TREES), TREES)
  })

  it('per-opening counts over the real trees add up', () => {
    const s = matchGames(ALL_GAMES, TREES)
    expect(s.total).toBe(ALL_GAMES.length)
    expect(s.results).toHaveLength(ALL_GAMES.length)
    const assigned = MATCH_OPENING_IDS.reduce((sum, id) => sum + s.perOpening[id].games, 0)
    expect(assigned + s.noRepertoire).toBe(s.total)
    for (const id of MATCH_OPENING_IDS) {
      const c = s.perOpening[id]
      expect(c.inBook + c.userLeft + c.opponentLeft).toBe(c.games)
      expect(c.treeEnded).toBeLessThanOrEqual(c.inBook)
    }
    expect(s.unreadable).toBeGreaterThan(0)
  })

  it('counts a small fixed set exactly', () => {
    const viennaReply = VIENNA.nodes[VIENNA.rootKey].moves[0].san
    const set = [
      game('white', ['e4', 'e5', 'Nc3', viennaReply]), // Vienna inBook
      game('white', ['e4', 'e5', 'Nf3']), // Vienna userLeft
      game('white', ['e4', 'd5']), // Vienna opponentLeft
      game('black', ['e4', 'e5']), // Caro-Kann userLeft
      game('black', ['d4', 'Nf6', 'c4', 'g6']), // KID inBook
      game('black', ['c4']), // noRepertoire
      game('white', ['d4']), // noRepertoire
    ]
    const s = matchGames(set, TREES)
    expect(s.perOpening[VIENNA_ID]).toEqual({ games: 3, inBook: 1, treeEnded: 0, userLeft: 1, opponentLeft: 1 })
    expect(s.perOpening[CARO_KANN_ID]).toEqual({ games: 1, inBook: 0, treeEnded: 0, userLeft: 1, opponentLeft: 0 })
    expect(s.perOpening[KINGS_INDIAN_ID]).toEqual({ games: 1, inBook: 1, treeEnded: 0, userLeft: 0, opponentLeft: 0 })
    expect(s.noRepertoire).toBe(2)
    expect(s.unreadable).toBe(0)
    expect(s.results.map((r) => r.summary)).toEqual(set)
  })
})
