/**
 * Vienna opening book: position lookup over versioned, sourced data
 * (data/openings/vienna.json, from the lichess-org/chess-openings dataset).
 *
 * The index is keyed by the first four FEN fields (placement, side to move,
 * castling, en passant), so transpositions match and the move counters are
 * ignored. The index is built by replaying every line through the Game
 * module, so an illegal line in the data throws at build time (and is caught
 * by the validation test).
 *
 * Lookups never throw: any position without book data (a non-Vienna opening,
 * a position after leaving book, or a malformed FEN) returns a well-defined
 * "no book data" result.
 */
import { Game, START_FEN } from '../chess/game'
import type { MoveInput } from '../chess/game'
import viennaData from '../../data/openings/vienna.json' with { type: 'json' }

export interface BookLine {
  name: string
  eco: string
  moves: string[]
  source: string
}

export interface BookData {
  version: number
  source: {
    id: string
    url: string
    licence: string
    ref: string
    commit: string
    retrieved: string
  }
  repertoire: {
    black: {
      reply: string
      moves: string[]
      lineName: string
      eco: string
      source: string
      note: string
    }
  }
  lines: BookLine[]
}

export interface BookResult {
  /** True when the position is reached by at least one book line. */
  inBook: boolean
  /** Opening name; null when out of book or before the Vienna is named. */
  name: string | null
  eco: string | null
  /** SAN of every book move from this position (empty when out of book). */
  bookMoves: string[]
  /** True when the book has no data for this position (never an error). */
  noBookData: boolean
}

export type MoveReportStatus = 'in-book' | 'left-book' | 'no-book-data' | 'illegal'

export interface MoveReport {
  status: MoveReportStatus
  /** SAN of the move played; null when illegal. */
  playedSan: string | null
  /** Book moves from the previous position (what the user should have played). */
  bookAlternatives: string[]
  /** Book result for the position after the move; null when illegal. */
  after: BookResult | null
}

const NO_BOOK: BookResult = {
  inBook: false,
  name: null,
  eco: null,
  bookMoves: [],
  noBookData: true,
}

/** First four FEN fields: placement, side to move, castling, en passant. */
export function normaliseFen(fen: string): string {
  return fen.trim().split(/\s+/).slice(0, 4).join(' ')
}

interface Entry {
  name: string | null
  eco: string | null
  moves: Set<string>
}

export class OpeningBook {
  readonly data: BookData
  private index = new Map<string, Entry>()

  constructor(data: BookData) {
    this.data = data
    const walks: { line: BookLine; keys: string[] }[] = []

    // Pass 1: replay each line; record moves and the exact name at line ends.
    for (const line of data.lines) {
      const g = new Game(START_FEN)
      const keys = [normaliseFen(g.fen())]
      for (const san of line.moves) {
        const before = keys[keys.length - 1]
        const rec = g.move(san)
        if (!rec) throw new Error(`Illegal move ${san} in book line "${line.name}"`)
        this.entry(before).moves.add(rec.san)
        keys.push(normaliseFen(g.fen()))
      }
      const end = this.entry(keys[keys.length - 1])
      if (end.name === null) {
        end.name = line.name
        end.eco = line.eco
      }
      walks.push({ line, keys })
    }

    // Pass 2: positions without their own name inherit the name of the
    // deepest named position earlier in a line that passes through them.
    for (const { keys } of walks) {
      let name: string | null = null
      let eco: string | null = null
      for (const key of keys) {
        const e = this.entry(key)
        if (e.name !== null && e.name !== name) {
          name = e.name
          eco = e.eco
        } else if (e.name === null && name !== null) {
          e.name = name
          e.eco = eco
        }
      }
    }
  }

  private entry(key: string): Entry {
    let e = this.index.get(key)
    if (!e) {
      e = { name: null, eco: null, moves: new Set() }
      this.index.set(key, e)
    }
    return e
  }

  /** Look up a position by FEN. Never throws. */
  lookup(fen: string): BookResult {
    if (typeof fen !== 'string') return NO_BOOK
    const e = this.index.get(normaliseFen(fen))
    if (!e) return { ...NO_BOOK, bookMoves: [] }
    return {
      inBook: true,
      name: e.name,
      eco: e.eco,
      bookMoves: [...e.moves],
      noBookData: false,
    }
  }

  /**
   * Play `move` from `previousFen` and report whether it stays in book. When
   * it leaves book, `bookAlternatives` lists the book moves from the previous
   * position. Never throws.
   */
  reportMove(previousFen: string, move: MoveInput | string): MoveReport {
    let g: Game
    try {
      g = new Game(previousFen)
    } catch {
      return { status: 'illegal', playedSan: null, bookAlternatives: [], after: null }
    }
    const before = this.lookup(previousFen)
    const rec = g.move(move)
    if (!rec) return { status: 'illegal', playedSan: null, bookAlternatives: [], after: null }
    const after = this.lookup(g.fen())
    if (!before.inBook) {
      return { status: 'no-book-data', playedSan: rec.san, bookAlternatives: [], after }
    }
    return {
      status: after.inBook ? 'in-book' : 'left-book',
      playedSan: rec.san,
      bookAlternatives: before.bookMoves,
      after,
    }
  }

  /** The designated Black answer to the Vienna (choice and source in the data). */
  blackRepertoire(): BookData['repertoire']['black'] {
    return this.data.repertoire.black
  }
}

export const viennaBook = new OpeningBook(viennaData as BookData)

export function lookupPosition(fen: string): BookResult {
  return viennaBook.lookup(fen)
}

export function reportMove(previousFen: string, move: MoveInput | string): MoveReport {
  return viennaBook.reportMove(previousFen, move)
}
