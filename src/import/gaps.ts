/**
 * Gap detection, seeded gaps and coverage scores (T-504, D49, M5 brief item 3).
 *
 * Pure: every input is passed in (match results from match.ts, the line trees,
 * the masters data, an eco-name source). No IO, no engine, no network.
 *
 * Definitions (exact text in the D49 T-504 addendum):
 * - GAP: the position after a deviating move of an `opponentLeft` or a
 *   `noRepertoire` 'first move' outcome. Games are grouped by (user colour,
 *   position key). A gap's record: games, wins, draws, losses, points (SUM,
 *   win 1, draw 0.5, loss 0) and scoreRate = points / games (AVERAGE).
 * - MASTER SHARE of the deviating move = its masters games / the masters total
 *   of the position BEFORE it; looked up in masters-roots.json first (stem
 *   nodes), then in the opening's snapshot (tree nodes). Null when the node or
 *   the move is not in the data (the explorer lists at most 12 moves a node).
 * - MAIN PATH of an opening: from the initial position, the user plays the stem
 *   move, then in the tree the node's main move; the opponent plays the stem
 *   move, then in the tree the most played reply of the node's reply table.
 *   Its first SEED_NODES_PER_OPENING opponent decision positions are the
 *   opening's decision nodes (fewer when the tree ends first). T-707: only
 *   BOOK data counts (match.ts bookMoves / bookPositionKeys): the path stops
 *   where Stockfish's continuation starts, never treating it as book.
 * - COVERED replies at a node: on the stem, the next stem move of every opening
 *   of the same colour whose stem starts with the moves so far (so at the
 *   initial position, as Black, 1.e4 and 1.d4 are both covered, as matchGame
 *   assigns both); in the tree, the node's reply table (`moves`).
 * - SEEDED GAP: every masters reply at a decision node with
 *   games / node total >= SEED_MIN_SHARE that is not covered (and does not
 *   transpose into a book position of the same tree, which matchGame counts in book).
 * - COVERED SHARE of a node = sum of masters games of covered replies / node
 *   total. REPLY COVERAGE of an opening = average covered share over its
 *   decision nodes. OVERALL = plain average over the three openings.
 * - Zero denominators give null, never NaN.
 */
import { Chess } from 'chess.js'
import { explorerUciToStandard } from '../chess/explorerUci'
import { normaliseFen } from '../openings/book'
import type { ExplorerNode } from '../openings/explorer'
import type { GameResult } from '../progress/types'
import type { Colour, LineTree, TreeMove } from '../repertoire/types'
import { bookMoves, bookPositionKeys, MATCH_OPENING_IDS } from './match'
import type { MatchOpeningId, MatchedGame } from './match'

/**
 * A masters reply is a seeded gap when its share of the node total is at least
 * this. 1% by lead decision (2026-12-26), amending the brief's 3%, which
 * contradicts the brief's own examples on the committed data (D49 T-504 addendum).
 */
export const SEED_MIN_SHARE = 0.01
/** Decision nodes per opening (brief: the first three opponent decision nodes on the main path). */
export const SEED_NODES_PER_OPENING = 3

// ---- inputs ------------------------------------------------------------------------------

/** Anything with explorer nodes: masters-roots.json and the snapshots both fit. */
export interface MastersFile {
  nodes: ExplorerNode[]
}

/** masters-roots.json (stem nodes) and each opening's snapshot (tree nodes), keyed by opening id. */
export interface MastersData {
  roots: MastersFile
  snapshots: Readonly<Record<string, MastersFile>>
}

/** src/openings/eco.ts EcoNames satisfies it. */
export interface EcoNameSource {
  lookup(fen: string): { name: string; eco: string } | null
}

// ---- masters index -----------------------------------------------------------------------

export interface MastersReply {
  san: string
  /** White wins + draws + Black wins. */
  games: number
}

export interface MastersNode {
  key: string
  total: number
  /** Most games first, then SAN (code-unit order). */
  replies: MastersReply[]
}

interface MastersIndex {
  roots: Map<string, MastersNode>
  snapshots: Map<string, Map<string, MastersNode>>
}

function indexFile(file: MastersFile): Map<string, MastersNode> {
  const out = new Map<string, MastersNode>()
  for (const node of file.nodes) {
    const c = new Chess()
    for (const raw of node.play) {
      const uci = explorerUciToStandard(c.fen(), raw)
      c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), ...(uci.length > 4 ? { promotion: uci[4] } : {}) })
    }
    const key = normaliseFen(c.fen())
    const replies = node.moves
      .map((m) => ({ san: m.san, games: m.white + m.draws + m.black }))
      .sort((a, b) => b.games - a.games || (a.san < b.san ? -1 : a.san > b.san ? 1 : 0))
    const existing = out.get(key)
    // Same rule as ExplorerBook: the larger total wins; on a tie the first node stays.
    if (!existing || existing.total < node.total) out.set(key, { key, total: node.total, replies })
  }
  return out
}

const indexCache = new WeakMap<MastersData, MastersIndex>()

function mastersIndex(masters: MastersData): MastersIndex {
  const cached = indexCache.get(masters)
  if (cached) return cached
  const snapshots = new Map<string, Map<string, MastersNode>>()
  for (const [id, file] of Object.entries(masters.snapshots)) snapshots.set(id, indexFile(file))
  const idx = { roots: indexFile(masters.roots), snapshots }
  indexCache.set(masters, idx)
  return idx
}

/** The masters node of a position: masters-roots.json first, then the opening's snapshot. */
export function lookupMastersNode(masters: MastersData, positionKey: string, openingId: string | null): MastersNode | null {
  const idx = mastersIndex(masters)
  return idx.roots.get(positionKey) ?? (openingId ? idx.snapshots.get(openingId)?.get(positionKey) : undefined) ?? null
}

// ---- small formulas ----------------------------------------------------------------------

/** a / b, or null when b is 0. */
export function ratio(a: number, b: number): number | null {
  return b === 0 ? null : a / b
}

/** Plain average of the non-null values; null when there is none. */
export function average(values: readonly (number | null)[]): number | null {
  const xs = values.filter((v): v is number => v !== null)
  return xs.length === 0 ? null : xs.reduce((s, v) => s + v, 0) / xs.length
}

export const RESULT_POINTS: Readonly<Record<GameResult, number>> = { win: 1, draw: 0.5, loss: 0 }

export interface ScoreRecord {
  games: number
  wins: number
  draws: number
  losses: number
  /** SUM of points: win 1, draw 0.5, loss 0. */
  points: number
  /** AVERAGE: points / games; null when games is 0. */
  scoreRate: number | null
}

export function scoreRecord(results: readonly GameResult[]): ScoreRecord {
  const wins = results.filter((r) => r === 'win').length
  const draws = results.filter((r) => r === 'draw').length
  const losses = results.filter((r) => r === 'loss').length
  const points = results.reduce((s, r) => s + RESULT_POINTS[r], 0)
  return { games: results.length, wins, draws, losses, points, scoreRate: ratio(points, results.length) }
}

// ---- main path and decision nodes ----------------------------------------------------------

export interface DecisionReply {
  san: string
  games: number
  /** games / node total. */
  share: number
  covered: boolean
}

/** One opponent decision node on an opening's main path. */
export interface DecisionNode {
  openingId: string
  /** 1-based among the opening's decision nodes. */
  index: number
  /** 'roots' for stem nodes (masters-roots.json), 'snapshot' for tree nodes. */
  source: 'roots' | 'snapshot'
  positionKey: string
  fen: string
  /** SAN moves from the initial position to the node. */
  moves: string[]
  /** Masters games at the node. */
  total: number
  /** Every masters reply of the node, most games first. */
  replies: DecisionReply[]
  /** The covered replies (stem moves or reply table), whether or not masters played them. */
  covered: string[]
  /** Sum of masters games of the covered replies. */
  coveredGames: number
  /** coveredGames / total; null when total is 0. */
  coveredShare: number | null
  /** The reply the main path continues with (null at the last node or when the tree ends). */
  mainReply: string | null
}

function sideToMove(c: Chess): Colour {
  return c.turn() === 'w' ? 'white' : 'black'
}

function startsWith(line: readonly string[], prefix: readonly string[]): boolean {
  return prefix.length <= line.length && prefix.every((s, i) => line[i] === s)
}

function decisionNode(
  openingId: string,
  index: number,
  source: 'roots' | 'snapshot',
  c: Chess,
  moves: string[],
  data: MastersNode | undefined,
  covered: string[],
): DecisionNode {
  const key = normaliseFen(c.fen())
  if (!data) throw new Error(`opening ${openingId}: decision node ${moves.join(' ') || '(start)'} is not in the masters ${source} data`)
  const set = new Set(covered)
  const replies = data.replies.map((r) => ({
    san: r.san,
    games: r.games,
    share: data.total === 0 ? 0 : r.games / data.total,
    covered: set.has(r.san),
  }))
  const coveredGames = replies.filter((r) => r.covered).reduce((s, r) => s + r.games, 0)
  return {
    openingId,
    index,
    source,
    positionKey: key,
    fen: c.fen(),
    moves: [...moves],
    total: data.total,
    replies,
    covered: [...covered],
    coveredGames,
    coveredShare: ratio(coveredGames, data.total),
    mainReply: null,
  }
}

function play(c: Chess, moves: string[], san: string): void {
  moves.push(c.move(san).san)
}

/**
 * The first SEED_NODES_PER_OPENING opponent decision nodes of `tree` on its
 * main path. `trees` gives the other openings of the same colour (covered
 * stem moves). Throws when the data disagree (stem not reaching the root, a
 * decision node missing from the masters data, an edge not reaching its key).
 */
export function decisionNodes(tree: LineTree, trees: readonly LineTree[], masters: MastersData): DecisionNode[] {
  const idx = mastersIndex(masters)
  const { id, colour, start: stem } = tree.opening
  const sameColour = [tree, ...trees.filter((t) => t !== tree && t.opening.colour === colour)]
  const out: DecisionNode[] = []
  const c = new Chess()
  const moves: string[] = []

  for (let p = 0; p < stem.length && out.length < SEED_NODES_PER_OPENING; p++) {
    if (sideToMove(c) !== colour) {
      const covered = [...new Set(sameColour.filter((t) => t.opening.start.length > p && startsWith(t.opening.start, moves)).map((t) => t.opening.start[p]))]
      const node = decisionNode(id, out.length + 1, 'roots', c, moves, idx.roots.get(normaliseFen(c.fen())), covered)
      node.mainReply = stem[p]
      out.push(node)
    }
    play(c, moves, stem[p])
  }
  if (out.length >= SEED_NODES_PER_OPENING) {
    out[out.length - 1].mainReply = null
    return out
  }
  if (normaliseFen(c.fen()) !== tree.rootKey) throw new Error(`opening ${id}: stem ${stem.join(' ')} does not reach the tree root`)

  const snapshot = idx.snapshots.get(id)
  const book = bookPositionKeys(tree)
  while (out.length < SEED_NODES_PER_OPENING) {
    // T-707: only book data; Stockfish's continuation past the end of the explorer data is never a decision node.
    const key = normaliseFen(c.fen())
    const node = book.has(key) ? tree.nodes[key] : undefined
    const edges = node ? bookMoves(node) : []
    if (!node || edges.length === 0) break
    let edge: TreeMove | undefined
    if (node.yours) {
      edge = edges.find((m) => m.main) ?? edges[0]
    } else {
      const d = decisionNode(id, out.length + 1, 'snapshot', c, moves, snapshot?.get(node.key), edges.map((m) => m.san))
      out.push(d)
      // Most played covered reply; node.moves is most games first, so the first maximum wins a tie.
      for (const m of edges) if (!m.repeats && (!edge || m.games > edge.games)) edge = m
      if (out.length < SEED_NODES_PER_OPENING && edge && !edge.repeats) d.mainReply = edge.san
    }
    if (!edge || edge.repeats || out.length >= SEED_NODES_PER_OPENING) break
    play(c, moves, edge.san)
    if (normaliseFen(c.fen()) !== edge.to) throw new Error(`opening ${id}: edge ${edge.san} does not reach ${edge.to}`)
  }
  return out
}

/** Reply coverage of one opening: average covered share of its decision nodes (null when none has a total). */
export function replyCoverage(nodes: readonly DecisionNode[]): number | null {
  return average(nodes.map((n) => n.coveredShare))
}

// ---- gaps --------------------------------------------------------------------------------

export interface Gap {
  /** `${userColour} ${positionKey}`: the grouping key. */
  id: string
  userColour: Colour
  /** The position after the deviating move. */
  positionKey: string
  fen: string
  /** SAN moves from the initial position, the deviating move last. */
  moves: string[]
  /** The deviating move. */
  played: string
  /** The opening every contributor shares; null for noRepertoire games or when contributors differ. */
  openingId: MatchOpeningId | null
  games: number
  wins: number
  draws: number
  losses: number
  /** SUM: win 1, draw 0.5, loss 0. */
  points: number
  /** AVERAGE: points / games; null when games is 0 (a seeded gap not seen yet). */
  scoreRate: number | null
  /** Masters games of the deviating move at the position before it; null when unknown. */
  masterGames: number | null
  /** Masters total of the position before it; null when that node is not in the data. */
  masterTotal: number | null
  /** masterGames / masterTotal; null when unknown. */
  masterShare: number | null
  /** From eco-names.json when the gap position is listed, else null. */
  name: string | null
  eco: string | null
  /** Found at a decision node from the masters data. */
  seeded: boolean
  /** Seeded and no imported game reached it. */
  notSeen: boolean
}

interface Draft {
  gap: Omit<Gap, 'games' | 'wins' | 'draws' | 'losses' | 'points' | 'scoreRate' | 'notSeen'>
  results: GameResult[]
  openings: Set<MatchOpeningId | null>
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** Ranking: games desc, then master share desc (null last), then SAN line, then position key, then colour (code-unit order). */
export function compareGaps(a: Gap, b: Gap): number {
  if (a.games !== b.games) return b.games - a.games
  const sa = a.masterShare ?? -1
  const sb = b.masterShare ?? -1
  if (sa !== sb) return sb - sa
  return cmp(a.moves.join(' '), b.moves.join(' ')) || cmp(a.positionKey, b.positionKey) || cmp(a.userColour, b.userColour)
}

/** Seeded gaps of every opening in `trees` (before merging with games). */
export function seededGaps(trees: readonly LineTree[], masters: MastersData, ecoNames: EcoNameSource): Gap[] {
  const drafts = new Map<string, Draft>()
  addSeeded(drafts, trees, masters, ecoNames)
  return finish(drafts)
}

function addSeeded(drafts: Map<string, Draft>, trees: readonly LineTree[], masters: MastersData, ecoNames: EcoNameSource): void {
  for (const tree of trees) {
    const colour = tree.opening.colour
    const openingId = (MATCH_OPENING_IDS as readonly string[]).includes(tree.opening.id) ? (tree.opening.id as MatchOpeningId) : null
    const book = bookPositionKeys(tree)
    for (const node of decisionNodes(tree, trees, masters)) {
      for (const r of node.replies) {
        if (r.covered || node.total === 0 || r.games / node.total < SEED_MIN_SHARE) continue
        const c = new Chess(node.fen)
        const san = c.move(r.san).san
        const key = normaliseFen(c.fen())
        // A reply that transposes into a book position of the same tree is in book for matchGame: not a gap.
        // (T-707: a position only Stockfish's continuation reaches is not book, so it can still be a gap.)
        if (book.has(key)) continue
        const id = `${colour} ${key}`
        const existing = drafts.get(id)
        if (existing) {
          existing.gap.seeded = true
          existing.openings.add(openingId)
          continue
        }
        const named = ecoNames.lookup(c.fen())
        drafts.set(id, {
          gap: {
            id,
            userColour: colour,
            positionKey: key,
            fen: c.fen(),
            moves: [...node.moves, san],
            played: san,
            openingId,
            masterGames: r.games,
            masterTotal: node.total,
            masterShare: r.share,
            name: named?.name ?? null,
            eco: named?.eco ?? null,
            seeded: true,
          },
          results: [],
          openings: new Set([openingId]),
        })
      }
    }
  }
}

function finish(drafts: Map<string, Draft>): Gap[] {
  const out: Gap[] = []
  for (const d of drafts.values()) {
    const rec = scoreRecord(d.results)
    const openings = [...d.openings]
    out.push({
      ...d.gap,
      openingId: openings.length === 1 ? openings[0] : null,
      ...rec,
      notSeen: d.gap.seeded && rec.games === 0,
    })
  }
  return out.sort(compareGaps)
}

/**
 * Ranked gaps: imported games that left at an opponent move (opponentLeft) or
 * had no repertoire ('first move'), grouped by (user colour, position after the
 * deviating move), merged with the seeded gaps of `trees` (same id = one gap).
 * noRepertoire 'no moves' games have no position and are not gaps.
 */
export function gaps(matchResults: readonly MatchedGame[], trees: readonly LineTree[], masters: MastersData, ecoNames: EcoNameSource): Gap[] {
  const drafts = new Map<string, Draft>()
  // Seeded first, so a seeded gap keeps the decision node's masters numbers.
  addSeeded(drafts, trees, masters, ecoNames)
  for (const { summary, outcome } of matchResults) {
    if (outcome.kind !== 'opponentLeft' && !(outcome.kind === 'noRepertoire' && outcome.reason === 'first move')) continue
    const id = `${summary.userColor} ${outcome.positionKey}`
    let d = drafts.get(id)
    if (!d) {
      const before = new Chess()
      for (const san of outcome.moves.slice(0, -1)) before.move(san)
      const node = lookupMastersNode(masters, normaliseFen(before.fen()), outcome.openingId)
      const games = node?.replies.find((r) => r.san === outcome.played)?.games ?? null
      const named = ecoNames.lookup(outcome.fen)
      d = {
        gap: {
          id,
          userColour: summary.userColor,
          positionKey: outcome.positionKey,
          fen: outcome.fen,
          moves: [...outcome.moves],
          played: outcome.played,
          openingId: outcome.openingId,
          masterGames: games,
          masterTotal: node ? node.total : null,
          masterShare: node && games !== null ? ratio(games, node.total) : null,
          name: named?.name ?? null,
          eco: named?.eco ?? null,
          seeded: false,
        },
        results: [],
        openings: new Set(),
      }
      drafts.set(id, d)
    }
    d.results.push(summary.result)
    d.openings.add(outcome.openingId)
  }
  return finish(drafts)
}

// ---- scores ------------------------------------------------------------------------------

export interface OpeningScore {
  openingId: MatchOpeningId
  /** Games assigned to the opening (every outcome but noRepertoire). */
  games: number
  /** inBook plus treeEnded outcomes. */
  inBook: number
  /** inBook / games; null when games is 0. */
  inBookRate: number | null
  /** The decision nodes the coverage averages over. */
  nodes: DecisionNode[]
  /** Average covered share of `nodes`; null when none has a total. */
  replyCoverage: number | null
}

export interface RepertoireScores {
  /** All imported games (every matched result). */
  total: number
  noRepertoire: number
  /** noRepertoire / total; null when total is 0. */
  outsideRepertoireRate: number | null
  perOpening: Record<MatchOpeningId, OpeningScore>
  /** Plain average of the openings' non-null replyCoverage; null when all are null. */
  overallCoverage: number | null
  /** The user's score over all imported games by the colour the user had. */
  asWhite: ScoreRecord
  asBlack: ScoreRecord
}

/** The scores of M5 item 3. `trees` must hold one tree per MATCH_OPENING_IDS entry. */
export function scores(matchResults: readonly MatchedGame[], trees: readonly LineTree[], masters: MastersData): RepertoireScores {
  const perOpening = {} as Record<MatchOpeningId, OpeningScore>
  for (const id of MATCH_OPENING_IDS) {
    const tree = trees.find((t) => t.opening.id === id)
    if (!tree) throw new Error(`scores need the ${id} tree`)
    const assigned = matchResults.filter((r) => r.outcome.openingId === id)
    const inBook = assigned.filter((r) => r.outcome.kind === 'inBook' || r.outcome.kind === 'treeEnded').length
    const nodes = decisionNodes(tree, trees, masters)
    perOpening[id] = { openingId: id, games: assigned.length, inBook, inBookRate: ratio(inBook, assigned.length), nodes, replyCoverage: replyCoverage(nodes) }
  }
  const noRepertoire = matchResults.filter((r) => r.outcome.kind === 'noRepertoire').length
  const byColour = (colour: Colour) => scoreRecord(matchResults.filter((r) => r.summary.userColor === colour).map((r) => r.summary.result))
  return {
    total: matchResults.length,
    noRepertoire,
    outsideRepertoireRate: ratio(noRepertoire, matchResults.length),
    perOpening,
    overallCoverage: average(MATCH_OPENING_IDS.map((id) => perOpening[id].replyCoverage)),
    asWhite: byColour('white'),
    asBlack: byColour('black'),
  }
}
