/**
 * Pure import logic for the Lichess chess-openings dataset (T-204).
 *
 * Shared by the generator (scripts/generate-eco.ts, run by Node with type
 * stripping, so no TypeScript-only runtime syntax here) and by the tests, so
 * both exercise the exact same code. No file or network access in this module.
 *
 * Each source row (eco, name, pgn) is replayed with chess.js to get the
 * position key: the first four FEN fields (placement, side to move, castling,
 * en passant), i.e. the FEN without move counters.
 */
import { Chess } from 'chess.js'

export interface RawRow {
  eco: string
  name: string
  pgn: string
}

export interface EcoRow extends RawRow {
  /** Position after the last move of `pgn`, FEN without move counters. */
  fen: string
  /** Half-moves in `pgn`. */
  plies: number
}

export interface EcoSource {
  id: string
  url: string
  commit: string
  retrieved: string
  licence: string
  volumes: string[]
  rowCount: number
}

export interface EcoData {
  version: number
  source: EcoSource
  rows: EcoRow[]
}

export const VOLUMES = ['a', 'b', 'c', 'd', 'e'] as const

/** First four FEN fields: placement, side to move, castling, en passant. */
export function fenKey(fen: string): string {
  return fen.trim().split(/\s+/).slice(0, 4).join(' ')
}

/** Parse one TSV volume (header `eco<TAB>name<TAB>pgn`). Blank lines are skipped. */
export function parseTsv(text: string, file: string): RawRow[] {
  const lines = text.split(/\r?\n/).filter((l) => l.length > 0)
  if (lines[0] !== 'eco\tname\tpgn') throw new Error(`${file}: unexpected header "${lines[0]}"`)
  return lines.slice(1).map((line, i) => {
    const cols = line.split('\t')
    if (cols.length !== 3 || cols.some((c) => c.length === 0)) {
      throw new Error(`${file}: row ${i + 2} does not have exactly three non-empty columns`)
    }
    return { eco: cols[0], name: cols[1], pgn: cols[2] }
  })
}

/** SAN tokens of a PGN movetext such as "1. d4 Nf6 2. c4 g6" (move numbers dropped). */
export function sanTokens(pgn: string): string[] {
  return pgn
    .split(/\s+/)
    .filter((t) => t.length > 0 && !/^\d+\.(\.\.)?$/.test(t))
}

/** Replay a PGN movetext from the start position; throws on any illegal move. */
export function replay(pgn: string): { fen: string; plies: number } {
  const chess = new Chess()
  const moves = sanTokens(pgn)
  for (const san of moves) {
    try {
      chess.move(san)
    } catch {
      throw new Error(`illegal move "${san}" in "${pgn}"`)
    }
  }
  return { fen: fenKey(chess.fen()), plies: moves.length }
}

export function toEcoRow(raw: RawRow): EcoRow {
  const { fen, plies } = replay(raw.pgn)
  return { eco: raw.eco, name: raw.name, pgn: raw.pgn, fen, plies }
}

/**
 * Build the dataset from the raw volumes (in a..e order, source row order).
 * Asserts that the imported rows equal the source rows one for one.
 */
export function buildEcoData(
  volumes: { volume: string; text: string }[],
  meta: { commit: string; retrieved: string },
): EcoData {
  const sourceRows: RawRow[] = []
  for (const v of volumes) sourceRows.push(...parseTsv(v.text, `${v.volume}.tsv`))
  const rows = sourceRows.map(toEcoRow)
  assertRowsEqualSource(rows, sourceRows)
  return {
    version: 1,
    source: {
      id: 'lichess-org/chess-openings',
      url: 'https://github.com/lichess-org/chess-openings',
      commit: meta.commit,
      retrieved: meta.retrieved,
      licence: 'CC0-1.0',
      volumes: volumes.map((v) => `${v.volume}.tsv`),
      rowCount: rows.length,
    },
    rows,
  }
}

/** Throws unless `rows` equals `source` row for row (eco, name, pgn). */
export function assertRowsEqualSource(rows: RawRow[], source: RawRow[]): void {
  if (rows.length !== source.length) {
    throw new Error(`row count mismatch: imported ${rows.length}, source ${source.length}`)
  }
  rows.forEach((r, i) => {
    const s = source[i]
    if (r.eco !== s.eco || r.name !== s.name || r.pgn !== s.pgn) {
      throw new Error(`row ${i + 1} differs from the source row`)
    }
  })
}

/** Deterministic text of the data file: one row per line (stable, diff friendly). */
export function serialise(data: EcoData): string {
  const rows = data.rows.map((r) => '    ' + JSON.stringify(r)).join(',\n')
  return (
    '{\n' +
    `  "version": ${data.version},\n` +
    `  "source": ${JSON.stringify(data.source)},\n` +
    '  "rows": [\n' +
    rows +
    '\n  ]\n}\n'
  )
}

/** Parse the commit sha and retrieval date from SOURCE.txt. */
export function parseSourceNote(text: string): { commit: string; retrieved: string } {
  const m = /commit ([0-9a-f]{40}).*fetched (\d{4}-\d{2}-\d{2})/.exec(text)
  if (!m) throw new Error('SOURCE.txt: cannot find "commit <sha> ... fetched <date>"')
  return { commit: m[1], retrieved: m[2] }
}
