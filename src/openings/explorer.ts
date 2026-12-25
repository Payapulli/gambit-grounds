/**
 * Theory data from a bundled, offline snapshot of the Lichess opening explorer
 * (masters database; see data/raw/explorer/ and docs/DECISIONS.md D33).
 * The app never calls the explorer at runtime: the JSON is imported locally.
 *
 * Positions are keyed by the first four FEN fields (like the book), so
 * transpositions match. Each node lists the moves seen at that position with
 * game counts and the share of games (move games / position total games).
 */
import { Game, START_FEN } from '../chess/game'
import type { PromotionPiece } from '../chess/game'
import { normaliseFen } from './book'
import type { TheoryNote } from '../coach/classify'
import viennaSnapshot from '../../data/raw/explorer/masters-vienna.json'
import kidSnapshot from '../../data/raw/explorer/masters-kid.json'

export interface ExplorerMove {
  uci: string
  san: string
  white: number
  draws: number
  black: number
}

export interface ExplorerNode {
  play: string[]
  total: number
  opening: string | null
  moves: ExplorerMove[]
}

export interface ExplorerSnapshot {
  source: string
  fetched: string
  start: string[]
  min_games: number
  min_share: number
  max_ply: number
  nodes: ExplorerNode[]
}

export interface TheoryMove {
  san: string
  uci: string
  games: number
  /** Percentage (0-100, one decimal) of the games at this position. */
  percent: number
  /** Result counts of the games with this move (White wins, draws, Black wins). */
  white: number
  draws: number
  black: number
}

export interface TheoryResult {
  /** True when the position is a node of the snapshot. */
  inTree: boolean
  /** Games that reached this position. */
  total: number
  /** Moves most played first. */
  moves: TheoryMove[]
}

export const NO_THEORY: TheoryResult = { inTree: false, total: 0, moves: [] }

/** Lichess writes castling as king-takes-rook (e1h1); chess.js wants e1g1. */
const CASTLING: Record<string, string> = { e1h1: 'e1g1', e1a1: 'e1c1', e8h8: 'e8g8', e8a8: 'e8c8' }

function playUci(g: Game, raw: string): boolean {
  const uci = CASTLING[raw] ?? raw
  const promotion = uci.length > 4 ? (uci[4] as PromotionPiece) : undefined
  const input = { from: uci.slice(0, 2), to: uci.slice(2, 4), ...(promotion ? { promotion } : {}) }
  return g.move(input) !== null
}

export class ExplorerBook {
  readonly snapshots: ExplorerSnapshot[]
  private index = new Map<string, TheoryResult>()
  private prefix = new Map<string, string[]>()

  constructor(snapshots: ExplorerSnapshot[]) {
    this.snapshots = snapshots
    for (const snap of snapshots) {
      const pg = new Game(START_FEN)
      for (const uci of snap.start) {
        const k = normaliseFen(pg.fen())
        this.prefix.set(k, [...(this.prefix.get(k) ?? []), uci])
        if (!playUci(pg, uci)) throw new Error(`Illegal explorer start move ${uci}`)
      }
      for (const node of snap.nodes) {
        const g = new Game(START_FEN)
        for (const uci of node.play) {
          if (!playUci(g, uci)) throw new Error(`Illegal explorer move ${uci} in ${node.play.join(' ')}`)
        }
        const key = normaliseFen(g.fen())
        const moves: TheoryMove[] = node.moves
          .map((m) => {
            const games = m.white + m.draws + m.black
            return {
              san: m.san,
              uci: m.uci,
              games,
              white: m.white,
              draws: m.draws,
              black: m.black,
              percent: node.total > 0 ? Math.round((games / node.total) * 1000) / 10 : 0,
            }
          })
          .sort((a, b) => b.games - a.games)
        const existing = this.index.get(key)
        if (!existing || existing.total < node.total) {
          this.index.set(key, { inTree: true, total: node.total, moves })
        }
      }
    }
  }

  /** Theory moves with game counts and percentage share. Never throws. */
  lookup(fen: string): TheoryResult {
    if (typeof fen !== 'string') return NO_THEORY
    return this.index.get(normaliseFen(fen)) ?? NO_THEORY
  }

  /**
   * The snapshot's fixed opening moves before its first node (e.g. 1.e4 e5
   * before 2.Nc3): the UCI of each prefix move leading onward from this
   * position (several trees can share the start), else null.
   */
  prefixMove(fen: string): string[] | null {
    return this.prefix.get(normaliseFen(fen)) ?? null
  }

  get size(): number {
    return this.index.size
  }
}

export const explorerBook = new ExplorerBook([
  viennaSnapshot as ExplorerSnapshot,
  kidSnapshot as ExplorerSnapshot,
])

export function lookupTheory(fen: string): TheoryResult {
  return explorerBook.lookup(fen)
}

/** Database name shown to the user (SOURCE.json: database "masters"). */
export const THEORY_DATABASE = 'Lichess masters'

/**
 * Theory note for a move played from `fenBefore`: the share of the played
 * move and the top theory move. Null when the position is not in the snapshot
 * tree (or has no moves). Uses the Lichess SAN of the node's moves.
 */
export function theoryNote(fenBefore: string, playedSan: string, book: ExplorerBook = explorerBook): TheoryNote | null {
  const t = book.lookup(fenBefore)
  if (!t.inTree || t.moves.length === 0) return null
  const played = t.moves.find((m) => m.san === playedSan)
  return {
    database: THEORY_DATABASE,
    playedPercent: played ? played.percent : null,
    top: { san: t.moves[0].san, percent: t.moves[0].percent },
  }
}

/**
 * Plies of a line (SAN moves from the start) that stay in the given book:
 * the number of consecutive moves, from the start, played from an in-book
 * position to another in-book position.
 */
export function pliesInExplorer(book: ExplorerBook, sanLine: string[]): number {
  const g = new Game(START_FEN)
  let plies = 0
  for (const san of sanLine) {
    const t = book.lookup(g.fen())
    const prefixUci = book.prefixMove(g.fen())
    const rec = g.move(san)
    if (!rec) throw new Error(`Illegal move ${san} in sample line`)
    if (prefixUci !== null) {
      if (!prefixUci.includes(rec.lan)) break
    } else if (!t.inTree || !t.moves.some((m) => m.san === rec.san)) {
      break
    }
    plies++
  }
  return plies
}
