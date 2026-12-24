import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Game } from '../chess/game'
import ecoJson from '../../data/openings/eco-names.json'
import { EcoNames, ecoNames, lookupEcoName, moreSpecific } from './eco'
import {
  VOLUMES,
  assertRowsEqualSource,
  buildEcoData,
  fenKey,
  parseSourceNote,
  parseTsv,
  sanTokens,
  serialise,
} from './eco-data'
import type { EcoData, EcoRow } from './eco-data'

const RAW = join(process.cwd(), 'data', 'raw', 'lichess-chess-openings')
const OUT = join(process.cwd(), 'data', 'openings', 'eco-names.json')
const volumes = VOLUMES.map((volume) => ({ volume, text: readFileSync(join(RAW, `${volume}.tsv`), 'utf8') }))
const sourceRows = volumes.flatMap((v) => parseTsv(v.text, `${v.volume}.tsv`))
const data = ecoJson as EcoData

function fenAfter(moves: string[]): string {
  const g = new Game()
  for (const m of moves) expect(g.move(m), `move ${m}`).not.toBeNull()
  return g.fen()
}

describe('eco-names data file', () => {
  it('cites its source: repo, commit, retrieval date, CC0-1.0', () => {
    const note = parseSourceNote(readFileSync(join(RAW, 'SOURCE.txt'), 'utf8'))
    expect(data.version).toBeGreaterThanOrEqual(1)
    expect(data.source.url).toBe('https://github.com/lichess-org/chess-openings')
    expect(data.source.commit).toBe('48a8c0e733facfdc9a3723fe882e51ec28014074')
    expect(data.source.commit).toBe(note.commit)
    expect(data.source.retrieved).toBe(note.retrieved)
    expect(data.source.licence).toBe('CC0-1.0')
    expect(data.source.volumes).toEqual(['a.tsv', 'b.tsv', 'c.tsv', 'd.tsv', 'e.tsv'])
  })

  it('imports every source row: counts and contents equal the raw TSVs (all volumes A-E)', () => {
    expect(sourceRows.length).toBe(3865)
    expect(data.source.rowCount).toBe(sourceRows.length)
    expect(data.rows.length).toBe(sourceRows.length)
    assertRowsEqualSource(data.rows, sourceRows)
    for (const letter of 'ABCDE') expect(data.rows.some((r) => r.eco.startsWith(letter)), letter).toBe(true)
  })

  it('assertRowsEqualSource rejects a changed or missing row', () => {
    expect(() => assertRowsEqualSource(sourceRows.slice(1), sourceRows)).toThrow(/count/)
    const changed = sourceRows.map((r, i) => (i === 7 ? { ...r, name: r.name + 'x' } : r))
    expect(() => assertRowsEqualSource(changed, sourceRows)).toThrow(/row 8/)
  })

  it('is exactly what the generator writes from the raw TSVs (byte-identical regeneration)', () => {
    const note = parseSourceNote(readFileSync(join(RAW, 'SOURCE.txt'), 'utf8'))
    const regenerated = serialise(buildEcoData(volumes, note))
    expect(readFileSync(OUT, 'utf8') === regenerated).toBe(true)
  }, 30_000)

  it('every row key is the position after replaying its pgn with the rules module', () => {
    for (const r of data.rows) {
      const g = new Game()
      const moves = sanTokens(r.pgn)
      for (const san of moves) expect(g.move(san), `${r.name}: ${r.pgn}`).not.toBeNull()
      expect(r.fen, r.pgn).toBe(fenKey(g.fen()))
      expect(r.plies, r.pgn).toBe(moves.length)
      expect(r.fen.split(' ').length, 'four FEN fields, no move counters').toBe(4)
    }
  }, 30_000)
})

/**
 * Each case: moves played, then the expected name/ECO copied from the cited row
 * of data/raw/lichess-chess-openings/<volume>.tsv (line number includes the header).
 */
const CASES: { volume: string; row: string; moves: string[]; eco: string; name: string }[] = [
  { volume: 'A', row: 'a.tsv line 2 (A00, 1. Nh3)', moves: ['Nh3'], eco: 'A00', name: 'Amar Opening' },
  { volume: 'A', row: 'a.tsv line 281 (A10, 1. c4)', moves: ['c4'], eco: 'A10', name: 'English Opening' },
  { volume: 'B', row: 'b.tsv line 374 (B20, 1. e4 c5)', moves: ['e4', 'c5'], eco: 'B20', name: 'Sicilian Defense' },
  { volume: 'B', row: 'b.tsv line 264 (B10, 1. e4 c6)', moves: ['e4', 'c6'], eco: 'B10', name: 'Caro-Kann Defense' },
  {
    volume: 'C',
    row: 'c.tsv line 1017 (C60, 1. e4 e5 2. Nf3 Nc6 3. Bb5)',
    moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'],
    eco: 'C60',
    name: 'Ruy Lopez',
  },
  {
    volume: 'C',
    row: 'c.tsv line 305 (C25, 1. e4 e5 2. Nc3 Nc6 3. f4)',
    moves: ['e4', 'e5', 'Nc3', 'Nc6', 'f4'],
    eco: 'C25',
    name: 'Vienna Gambit, with Max Lange Defense',
  },
  {
    volume: 'D',
    row: 'd.tsv line 2 (D00, 1. d4 d5 2. Qd3)',
    moves: ['d4', 'd5', 'Qd3'],
    eco: 'D00',
    name: 'Amazon Attack',
  },
  {
    volume: 'D',
    row: 'd.tsv line 229 (D20, 1. d4 d5 2. c4 dxc4)',
    moves: ['d4', 'd5', 'c4', 'dxc4'],
    eco: 'D20',
    name: "Queen's Gambit Accepted",
  },
  {
    volume: 'E',
    row: 'e.tsv line 2 (E00, 1. d4 Nf6 2. c4 e6 3. g3)',
    moves: ['d4', 'Nf6', 'c4', 'e6', 'g3'],
    eco: 'E00',
    name: 'Catalan Opening',
  },
  {
    volume: 'E',
    row: 'e.tsv line 248 (E60, 1. d4 Nf6 2. c4 g6)',
    moves: ['d4', 'Nf6', 'c4', 'g6'],
    eco: 'E60',
    name: 'Indian Defense: West Indian Defense',
  },
]

describe('opening-name lookup by position', () => {
  it.each(CASES)('$volume: $row', ({ moves, eco, name }) => {
    const r = lookupEcoName(fenAfter(moves))
    expect(r?.name).toBe(name)
    expect(r?.eco).toBe(eco)
  })

  it('covers at least 8 positions and every volume A-E', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(8)
    expect(new Set(CASES.map((c) => c.volume))).toEqual(new Set(['A', 'B', 'C', 'D', 'E']))
  })

  it('matches transpositions: the same position by another move order gets the same name', () => {
    // e.tsv line 251 (E60): 1. d4 Nf6 2. Nf3 g6 3. c4 -> "King's Indian Defense: Normal Variation, King's Knight Variation"
    const viaRow = lookupEcoName(fenAfter(['d4', 'Nf6', 'Nf3', 'g6', 'c4']))
    const transposed = lookupEcoName(fenAfter(['d4', 'Nf6', 'c4', 'g6', 'Nf3']))
    expect(viaRow?.name).toBe("King's Indian Defense: Normal Variation, King's Knight Variation")
    expect(transposed).toEqual(viaRow)
  })

  it('ignores move counters in the FEN', () => {
    const fen = fenAfter(['e4', 'c5'])
    expect(lookupEcoName(fen.split(' ').slice(0, 4).join(' '))?.name).toBe('Sicilian Defense')
    expect(lookupEcoName(fen.replace(/ \d+ \d+$/, ' 0 99'))?.name).toBe('Sicilian Defense')
  })

  it('returns null for unnamed positions, the start position and malformed input (never throws)', () => {
    expect(lookupEcoName(fenAfter(['a3', 'a6', 'h3', 'h6', 'a4', 'a5', 'h4', 'h5']))).toBeNull()
    expect(lookupEcoName(new Game().fen())).toBeNull()
    expect(lookupEcoName('not a fen')).toBeNull()
    expect(lookupEcoName('')).toBeNull()
    expect(lookupEcoName(undefined as unknown as string)).toBeNull()
  })

  it('every row position resolves to a row at least as specific as that row', () => {
    for (const r of data.rows) {
      const got = lookupEcoName(r.fen)
      expect(got, r.pgn).not.toBeNull()
      const best = data.rows.find((x) => x.name === got?.name && x.eco === got?.eco && x.pgn === got?.pgn)
      expect(best?.fen, r.pgn).toBe(r.fen)
      expect(best!.plies, r.pgn).toBeGreaterThanOrEqual(r.plies)
    }
  })
})

describe('most specific row for a shared position (deterministic)', () => {
  const row = (eco: string, name: string, pgn: string, plies: number): EcoRow => ({ eco, name, pgn, fen: 'K', plies })
  const rows = [
    row('B00', 'Short', '1. a 2. b', 2),
    row('B01', 'Long', '1. a 2. b 3. c 4. d', 4),
    row('B02', 'Longer tie Z', '1. x', 4),
    row('B01', 'Long tie earlier ECO and name', '1. y', 4),
  ]
  const pick = (rs: EcoRow[]) => new EcoNames({ ...data, rows: rs }).lookup('K')?.name

  it('prefers the longest pgn, then the smaller ECO, name and pgn', () => {
    expect(pick(rows)).toBe('Long')
    expect(moreSpecific(rows[1], rows[0])).toBe(true)
    expect(moreSpecific(rows[0], rows[1])).toBe(false)
  })

  it('does not depend on row order', () => {
    expect(pick([...rows].reverse())).toBe(pick(rows))
    expect(pick([rows[3], rows[0], rows[2], rows[1]])).toBe(pick(rows))
  })

  it('the shipped index names every distinct position of the data', () => {
    expect(ecoNames.positionCount).toBe(new Set(data.rows.map((r) => r.fen)).size)
    expect(ecoNames.positionCount).toBeGreaterThan(3000)
  })
})
