import { describe, expect, it } from 'vitest'
import { Game, START_FEN } from '../chess/game'
import { OpeningBook, lookupPosition, normaliseFen, reportMove, viennaBook } from './book'
import type { BookData } from './book'

function fenAfter(moves: string[]): string {
  const g = new Game()
  for (const m of moves) expect(g.move(m), `move ${m}`).not.toBeNull()
  return g.fen()
}

describe('book data file', () => {
  const d = viennaBook.data

  it('is versioned and cites its source and licence', () => {
    expect(d.version).toBeGreaterThanOrEqual(1)
    expect(d.source.id).toBe('lichess-org/chess-openings')
    expect(d.source.url).toMatch(/^https:\/\/github\.com\/lichess-org\/chess-openings/)
    expect(d.source.licence).toBe('CC0-1.0')
    expect(d.source.retrieved).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('has a source on every line and nothing unsourced', () => {
    expect(d.lines.length).toBeGreaterThan(0)
    for (const line of d.lines) {
      expect(line.source, line.name).toBe(d.source.id)
      expect(line.name.length, 'name').toBeGreaterThan(0)
      expect(line.eco, line.name).toMatch(/^C2[5-9]$/)
    }
    expect(d.repertoire.black.source).toBe(d.source.id)
  })

  it('replays every book line with the rules module (fails on any illegal move)', () => {
    for (const line of d.lines) {
      const g = new Game()
      line.moves.forEach((san, i) => {
        const rec = g.move(san)
        expect(rec, `${line.name}: illegal move ${san} at index ${i}`).not.toBeNull()
        // SAN in the data is already canonical (check marks etc.).
        expect(rec?.san, `${line.name}: non-canonical SAN ${san}`).toBe(san)
      })
    }
  })

  it('throws at build time on an illegal line', () => {
    const bad: BookData = {
      ...d,
      lines: [{ name: 'Bad', eco: 'C25', moves: ['e4', 'e5', 'Ke3'], source: d.source.id }],
    }
    expect(() => new OpeningBook(bad)).toThrow(/Illegal move Ke3/)
  })

  it('covers the Vienna Game, the Vienna Gambit and the required Black replies', () => {
    const names = d.lines.map((l) => l.name)
    expect(names).toContain('Vienna Game')
    expect(names).toContain('Vienna Game: Vienna Gambit')
    const afterNc3 = viennaBook.lookup(fenAfter(['e4', 'e5', 'Nc3'])).bookMoves
    for (const reply of ['Nf6', 'Nc6', 'Bc5']) expect(afterNc3).toContain(reply)
  })

  it('records a designated Black repertoire answer that is a book line', () => {
    const r = viennaBook.blackRepertoire()
    expect(r.reply).toBe('2...Nf6')
    expect(r.source).toBe(d.source.id)
    expect(r.note.length).toBeGreaterThan(0)
    const g = new Game()
    for (const m of r.moves) expect(g.move(m), m).not.toBeNull()
    const res = viennaBook.lookup(g.fen())
    expect(res.inBook).toBe(true)
    expect(res.name).toBe(r.lineName)
    expect(res.eco).toBe(r.eco)
  })
})

describe('lookup', () => {
  it('normalises a FEN to its first four fields', () => {
    expect(normaliseFen('a b c d 5 9')).toBe('a b c d')
    expect(normaliseFen(`${START_FEN}`)).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -')
  })

  it('has every ply of a scripted Vienna Gambit line in book, with source names', () => {
    const line = ['e4', 'e5', 'Nc3', 'Nf6', 'f4', 'd5', 'fxe5', 'Nxe4', 'd3']
    const expected: (string | null)[] = [
      null, // 1.e4: before the Vienna is named
      null, // 1...e5
      'Vienna Game',
      'Vienna Game: Falkbeer Variation',
      'Vienna Game: Vienna Gambit',
      'Vienna Game: Vienna Gambit, Main Line',
      'Vienna Game: Vienna Gambit, Main Line', // inherited: no own row
      'Vienna Game: Vienna Gambit, Main Line', // inherited: no own row
      'Vienna Game: Vienna Gambit, Modern Variation',
    ]
    const g = new Game()
    expect(lookupPosition(g.fen()).inBook).toBe(true)
    line.forEach((san, i) => {
      g.move(san)
      const r = lookupPosition(g.fen())
      expect(r.inBook, `ply ${i + 1} ${san}`).toBe(true)
      expect(r.noBookData).toBe(false)
      expect(r.name, `ply ${i + 1} ${san}`).toBe(expected[i])
    })
  })

  it('lists book moves from a position', () => {
    expect(lookupPosition(START_FEN).bookMoves).toEqual(['e4'])
    expect(lookupPosition(fenAfter(['e4', 'e5', 'Nc3', 'Nf6'])).bookMoves.sort()).toEqual(
      ['Bc4', 'a3', 'f4', 'g3'].sort(),
    )
    expect(lookupPosition(fenAfter(['e4', 'e5', 'Nc3'])).bookMoves.sort()).toEqual(
      ['Bb4', 'Bc5', 'Nc6', 'Nf6', 'd6'].sort(),
    )
  })

  it('ignores the move counters', () => {
    const a = fenAfter(['e4', 'e5', 'Nc3', 'Nf6'])
    const changedCounters = a.split(' ').slice(0, 4).join(' ') + ' 7 42'
    expect(lookupPosition(changedCounters).name).toBe('Vienna Game: Falkbeer Variation')
  })

  it('matches a real transposition (move order differs)', () => {
    // 1.Nc3 e5 2.e4 Nf6 reaches the same position as 1.e4 e5 2.Nc3 Nf6.
    const fen = fenAfter(['Nc3', 'e5', 'e4', 'Nf6'])
    const r = lookupPosition(fen)
    expect(r.inBook).toBe(true)
    expect(r.name).toBe('Vienna Game: Falkbeer Variation')
  })

  it('returns no book data (not an error) for 1.d4', () => {
    const r = lookupPosition(fenAfter(['d4']))
    expect(r).toEqual({ inBook: false, name: null, eco: null, bookMoves: [], noBookData: true })
  })

  it('returns no book data after 1.e4 c5 (non-Vienna reply)', () => {
    const r = lookupPosition(fenAfter(['e4', 'c5']))
    expect(r.inBook).toBe(false)
    expect(r.noBookData).toBe(true)
    expect(r.bookMoves).toEqual([])
  })

  it('returns no book data for a malformed FEN or input without throwing', () => {
    expect(lookupPosition('').noBookData).toBe(true)
    expect(lookupPosition('not a fen').noBookData).toBe(true)
    expect(() => lookupPosition(undefined as unknown as string)).not.toThrow()
  })
})

describe('reportMove', () => {
  it('reports in-book for a book move', () => {
    const r = reportMove(fenAfter(['e4', 'e5']), 'Nc3')
    expect(r.status).toBe('in-book')
    expect(r.playedSan).toBe('Nc3')
    expect(r.after?.name).toBe('Vienna Game')
  })

  it('reports the book alternatives when a move leaves book (after 2.Nc3)', () => {
    const r = reportMove(fenAfter(['e4', 'e5', 'Nc3']), 'g6')
    expect(r.status).toBe('left-book')
    expect(r.playedSan).toBe('g6')
    expect([...r.bookAlternatives].sort()).toEqual(['Bb4', 'Bc5', 'Nc6', 'Nf6', 'd6'].sort())
    expect(r.after?.noBookData).toBe(true)
  })

  it('reports the book alternatives for a deviation inside the Vienna Gambit', () => {
    const r = reportMove(fenAfter(['e4', 'e5', 'Nc3', 'Nf6', 'f4']), { from: 'f6', to: 'e4' })
    expect(r.status).toBe('left-book')
    expect(r.playedSan).toBe('Nxe4')
    expect(r.bookAlternatives).toEqual(['d5'])
  })

  it('reports White deviating from the book at move 3', () => {
    const r = reportMove(fenAfter(['e4', 'e5', 'Nc3', 'Nf6']), 'h3')
    expect(r.status).toBe('left-book')
    expect([...r.bookAlternatives].sort()).toEqual(['Bc4', 'a3', 'f4', 'g3'].sort())
  })

  it('gives no alternatives and no error when already out of book', () => {
    const r = reportMove(fenAfter(['e4', 'c5']), 'Nf3')
    expect(r.status).toBe('no-book-data')
    expect(r.bookAlternatives).toEqual([])
    const d = reportMove(START_FEN, 'd4')
    expect(d.status).toBe('left-book')
    expect(d.bookAlternatives).toEqual(['e4'])
  })

  it('reports illegal moves and bad FENs without throwing', () => {
    expect(reportMove(START_FEN, 'Ke3').status).toBe('illegal')
    expect(reportMove('garbage', 'e4').status).toBe('illegal')
  })
})
