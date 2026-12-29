/**
 * Matching imported games against the repertoire (T-503, D49, M5 brief item 2).
 *
 * Pure: matchGame(summary, trees) gives every game exactly one outcome;
 * matchGames(summaries, trees) adds per-opening counts. No engine, no network.
 *
 * Rules (the brief is normative; the choices it leaves open are in the D49 T-503 addendum):
 * - Plies are counted from the initial position; ply 1 is White's first move.
 *   The walk covers at most MATCH_MAX_PLY plies.
 * - Stems are the tree's `opening.start` (data/repertoire/openings.json); they
 *   are checked against BRIEF_STEMS and against the tree root (checkStems).
 * - Tree assignment: user White -> Vienna; user Black -> Caro-Kann if ply 1 is
 *   e4, King's Indian if d4, else noRepertoire 'first move'. A user-White game
 *   whose ply 1 is not the Vienna's first stem move is also noRepertoire
 *   'first move' (the brief lists "White opening 1.d4" as noRepertoire).
 * - Stem transposition: if the position after stem.length plies IS the tree
 *   root (by position key), the stem counts as followed whatever the order.
 *   Otherwise the stem is walked move by move.
 * - In the tree, nodes are looked up by position key. A move is on book when it
 *   is an edge of the current node (YOUR moves: the tree's followed moves =
 *   the accepted moves, or the main move when engineDisagrees, exactly the
 *   drill's expectedMoves; OPPONENT moves: the reply table), or when the
 *   position after it is itself a node of the same tree (transposition).
 * - T-707 (D57): only BOOK data counts. The engine continuation (nodes and
 *   edges flagged `engine`, Stockfish's line past the end of the explorer
 *   data) is not book: a game reaching an engine node is treeEnded there
 *   (whatever it plays next), and a transposition counts only into a book
 *   position (bookPositionKeys).
 * - Position keys are the first four FEN fields (normaliseFen, as the trees).
 *   userLeft: the position BEFORE the user's move (where the user deviated).
 *   opponentLeft and noRepertoire 'first move': the position AFTER the
 *   deviating move (the gap position of T-504).
 * - Unreadable SAN (illegal or unparsable): the game is read up to the last
 *   legal ply, as if it ended there; no readable ply -> noRepertoire 'no moves'.
 */
import { Chess } from 'chess.js'
import { normaliseFen } from '../openings/book'
import type { GameSummary } from '../progress/types'
import type { LineTree, TreeMove, TreeNode } from '../repertoire/types'

/** The matching walk stops after this ply (brief item 2). */
export const MATCH_MAX_PLY = 20

export const VIENNA_ID = 'vienna'
export const CARO_KANN_ID = 'caro-kann'
export const KINGS_INDIAN_ID = 'kings-indian'
export const MATCH_OPENING_IDS = [VIENNA_ID, CARO_KANN_ID, KINGS_INDIAN_ID] as const
export type MatchOpeningId = (typeof MATCH_OPENING_IDS)[number]

/** The stems as written in the M5 brief; the data must agree (checkStems). */
export const BRIEF_STEMS: Readonly<Record<MatchOpeningId, readonly string[]>> = {
  [VIENNA_ID]: ['e4', 'e5', 'Nc3'],
  [CARO_KANN_ID]: ['e4', 'c6'],
  [KINGS_INDIAN_ID]: ['d4', 'Nf6', 'c4', 'g6'],
}

/** A position reached in a game. */
export interface MatchPosition {
  /** 1-based ply the outcome refers to. */
  ply: number
  /** First four FEN fields (see the header for before/after). */
  positionKey: string
  /** Full FEN of the same position. */
  fen: string
  /** SAN moves from the initial position to that position. */
  moves: string[]
}

export type NoRepertoireReason = 'first move' | 'no moves'

export type MatchOutcome =
  /** Stayed on stem and tree for the whole walk (the game or the ply limit ended it). */
  | { kind: 'inBook'; openingId: MatchOpeningId; plies: number }
  /**
   * The tree's book data ended before the walk did; `ply` is the last ply in book, the position is a book
   * position without book moves (a leaf, or where the engine continuation starts, T-707). Counts as inBook.
   */
  | ({ kind: 'treeEnded'; openingId: MatchOpeningId } & MatchPosition)
  /** The user's move at `ply` is not the stem move / not a followed tree move; position BEFORE the move. */
  | ({ kind: 'userLeft'; openingId: MatchOpeningId; played: string; expected: string[] } & MatchPosition)
  /** The opponent's move at `ply` is not the stem move / not in the reply table; position AFTER the move. */
  | ({ kind: 'opponentLeft'; openingId: MatchOpeningId; played: string } & MatchPosition)
  /** No tree for this game. 'first move' carries ply 1 and the position AFTER it; 'no moves' carries no position. */
  | ({ kind: 'noRepertoire'; openingId: null; reason: 'first move'; played: string } & MatchPosition)
  | { kind: 'noRepertoire'; openingId: null; reason: 'no moves' }

export type MatchKind = MatchOutcome['kind']

interface ReadGame {
  /** SAN as chess.js writes it, one per readable ply (at most `limit`). */
  sans: string[]
  /** fens[p] = full FEN after ply p (fens[0] = initial position). */
  fens: string[]
  /** True when an unreadable SAN cut the list short. */
  truncated: boolean
}

/** Read the game's plies with chess.js up to `limit`, stopping at the first unreadable SAN. */
export function readGame(sanPlies: readonly string[], limit = MATCH_MAX_PLY): ReadGame {
  const c = new Chess()
  const sans: string[] = []
  const fens = [c.fen()]
  let truncated = false
  for (const raw of sanPlies.slice(0, limit)) {
    let san: string | null = null
    try {
      san = typeof raw === 'string' ? c.move(raw).san : null
    } catch {
      san = null
    }
    if (san === null) {
      truncated = true
      break
    }
    sans.push(san)
    fens.push(c.fen())
  }
  return { sans, fens, truncated }
}

const checked = new WeakSet<LineTree>()

/**
 * Check that each brief opening has exactly one tree, that its stem
 * (opening.start, from openings.json) equals the brief's, and that playing the
 * stem reaches the tree's root key. Throws with the reason.
 */
export function checkStems(trees: readonly LineTree[]): void {
  for (const id of MATCH_OPENING_IDS) {
    const found = trees.filter((t) => t.opening.id === id)
    if (found.length !== 1) throw new Error(`matching needs exactly one tree for ${id}, got ${found.length}`)
    checkTree(found[0], id)
  }
}

function checkTree(tree: LineTree, id: MatchOpeningId): void {
  if (checked.has(tree)) return
  const stem = tree.opening.start
  if (stem.join(' ') !== BRIEF_STEMS[id].join(' ')) {
    throw new Error(`opening ${id}: stem ${stem.join(' ')} is not the brief's ${BRIEF_STEMS[id].join(' ')}`)
  }
  const want = id === VIENNA_ID ? 'white' : 'black'
  if (tree.opening.colour !== want) throw new Error(`opening ${id}: colour ${tree.opening.colour}, expected ${want}`)
  const c = new Chess()
  for (const san of stem) c.move(san)
  if (normaliseFen(c.fen()) !== tree.rootKey || !tree.nodes[tree.rootKey]) {
    throw new Error(`opening ${id}: stem ${stem.join(' ')} does not reach the tree root ${tree.rootKey}`)
  }
  checked.add(tree)
}

function treeOf(trees: readonly LineTree[], id: MatchOpeningId): LineTree {
  const tree = trees.find((t) => t.opening.id === id)
  if (!tree) throw new Error(`matching needs the ${id} tree`)
  checkTree(tree, id)
  return tree
}

/** The single outcome of one game. Throws only when the trees themselves are wrong (checkStems). */
export function matchGame(summary: Pick<GameSummary, 'userColor' | 'sanPlies'>, trees: readonly LineTree[]): MatchOutcome {
  const { sans, fens } = readGame(summary.sanPlies)
  const n = sans.length
  if (n === 0) return { kind: 'noRepertoire', openingId: null, reason: 'no moves' }

  const at = (ply: number, fenIndex: number): MatchPosition => ({
    ply,
    positionKey: normaliseFen(fens[fenIndex]),
    fen: fens[fenIndex],
    moves: sans.slice(0, fenIndex),
  })
  const noRepertoire = (): MatchOutcome => ({ kind: 'noRepertoire', openingId: null, reason: 'first move', played: sans[0], ...at(1, 1) })

  let id: MatchOpeningId
  if (summary.userColor === 'white') id = VIENNA_ID
  else if (sans[0] === 'e4') id = CARO_KANN_ID
  else if (sans[0] === 'd4') id = KINGS_INDIAN_ID
  else return noRepertoire()
  const tree = treeOf(trees, id)
  const stem = tree.opening.start
  const userMoves = (ply: number): boolean => (ply % 2 === 1 ? 'white' : 'black') === summary.userColor

  // Stem: by position key when the game reaches the root after stem.length plies, else move by move.
  const transposedIntoRoot = n >= stem.length && normaliseFen(fens[stem.length]) === tree.rootKey
  if (!transposedIntoRoot) {
    for (let p = 1; p <= Math.min(n, stem.length); p++) {
      if (sans[p - 1] === stem[p - 1]) continue
      if (p === 1) return noRepertoire()
      if (userMoves(p)) return { kind: 'userLeft', openingId: id, played: sans[p - 1], expected: [stem[p - 1]], ...at(p, p - 1) }
      return { kind: 'opponentLeft', openingId: id, played: sans[p - 1], ...at(p, p) }
    }
    if (n < stem.length) return { kind: 'inBook', openingId: id, plies: n }
  }

  // Tree: nodes by position key. Only BOOK data counts (T-707): Stockfish's continuation past the end of the
  // explorer data (engine nodes and edges) is never book, so reaching it ends the tree for matching.
  const book = bookPositionKeys(tree)
  for (let p = stem.length + 1; p <= n; p++) {
    const key = normaliseFen(fens[p - 1])
    const node = book.has(key) ? tree.nodes[key] : undefined
    const moves = node ? bookMoves(node) : []
    if (!node || moves.length === 0) return { kind: 'treeEnded', openingId: id, ...at(p - 1, p - 1) }
    const played = sans[p - 1]
    if (moves.some((m) => m.san === played)) continue
    if (book.has(normaliseFen(fens[p]))) continue // transposition into another book position of this tree
    if (userMoves(p)) return { kind: 'userLeft', openingId: id, played, expected: moves.map((m) => m.san), ...at(p, p - 1) }
    return { kind: 'opponentLeft', openingId: id, played, ...at(p, p) }
  }
  return { kind: 'inBook', openingId: id, plies: n }
}

/**
 * T-707 (D57): the book moves of a node. An engine node (its outgoing moves are
 * Stockfish's line past the end of the explorer data) has none, and an engine
 * edge is never a book move.
 */
export function bookMoves(node: TreeNode): TreeMove[] {
  return node.engine === true ? [] : node.moves.filter((m) => m.engine !== true)
}

/**
 * T-707 (D57): the tree's BOOK positions: every node except those only
 * Stockfish's continuation reaches (the target of an engine move, or of a
 * move out of an engine node, that no book move reaches and that is not the
 * root). The position where the explorer data ends is a book position (a book
 * move reaches it; it has no book moves). Computed on each call (one pass over
 * the nodes, cheap next to replaying a game), so a changed tree is never read
 * from a stale cache.
 */
export function bookPositionKeys(tree: LineTree): ReadonlySet<string> {
  const bookReached = new Set<string>([tree.rootKey])
  const engineReached = new Set<string>()
  for (const node of Object.values(tree.nodes)) {
    const book = bookMoves(node)
    for (const m of node.moves) (book.includes(m) ? bookReached : engineReached).add(m.to)
  }
  const keys = new Set<string>()
  for (const k of Object.keys(tree.nodes)) if (bookReached.has(k) || !engineReached.has(k)) keys.add(k)
  return keys
}

export interface OpeningMatchCounts {
  /** Games assigned to the opening (every outcome but noRepertoire). */
  games: number
  /** inBook outcomes plus treeEnded outcomes (treeEnded counts as inBook). */
  inBook: number
  /** treeEnded outcomes alone (already included in inBook). */
  treeEnded: number
  userLeft: number
  opponentLeft: number
}

export interface MatchedGame {
  summary: GameSummary
  outcome: MatchOutcome
}

export interface MatchSummary {
  /** One entry per input summary, in input order. */
  results: MatchedGame[]
  perOpening: Record<MatchOpeningId, OpeningMatchCounts>
  noRepertoire: number
  /** Games whose SAN list held an unreadable move inside the walk (they still have an outcome). */
  unreadable: number
  total: number
}

function emptyCounts(): OpeningMatchCounts {
  return { games: 0, inBook: 0, treeEnded: 0, userLeft: 0, opponentLeft: 0 }
}

/** Match every game and count outcomes per opening. */
export function matchGames(summaries: readonly GameSummary[], trees: readonly LineTree[]): MatchSummary {
  checkStems(trees)
  const perOpening = {
    [VIENNA_ID]: emptyCounts(),
    [CARO_KANN_ID]: emptyCounts(),
    [KINGS_INDIAN_ID]: emptyCounts(),
  } as Record<MatchOpeningId, OpeningMatchCounts>
  let noRepertoire = 0
  let unreadable = 0
  const results: MatchedGame[] = []
  for (const summary of summaries) {
    const outcome = matchGame(summary, trees)
    results.push({ summary, outcome })
    if (readGame(summary.sanPlies).truncated) unreadable++
    if (outcome.kind === 'noRepertoire') {
      noRepertoire++
      continue
    }
    const c = perOpening[outcome.openingId]
    c.games++
    if (outcome.kind === 'inBook') c.inBook++
    else if (outcome.kind === 'treeEnded') {
      c.inBook++
      c.treeEnded++
    } else if (outcome.kind === 'userLeft') c.userLeft++
    else c.opponentLeft++
  }
  return { results, perOpening, noRepertoire, unreadable, total: summaries.length }
}
