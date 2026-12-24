import { describe, expect, it } from 'vitest'
import { Game } from '../chess/game'
import { ExplorerBook, theoryNote, type ExplorerSnapshot } from '../openings/explorer'
import type { BookInfo } from './classify'
import { bookFacts, composeExplanation } from './explain'
import type { Analysis } from '../engine/engine'
import { bookFeedback, moveFeedback } from './feedback'
import { pickTheoryMove } from './session'
import { renderTemplate } from './templates'

function fenAfter(moves: string[]): string {
  const g = new Game()
  for (const m of moves) expect(g.move(m), `move ${m}`).not.toBeNull()
  return g.fen()
}

// 1.e4 e5 2.Nc3 start; 100 games: 60 Nf6 / 30 Nc6 / 10 Bc5.
const fixture: ExplorerSnapshot = {
  source: 'https://explorer.lichess.ovh/masters',
  fetched: '2026-01-01',
  start: ['e2e4', 'e7e5', 'b1c3'],
  min_games: 1,
  min_share: 0,
  max_ply: 4,
  nodes: [
    {
      play: ['e2e4', 'e7e5', 'b1c3'],
      total: 100,
      opening: 'Vienna Game',
      moves: [
        { uci: 'b8c6', san: 'Nc6', white: 10, draws: 10, black: 10 },
        { uci: 'g8f6', san: 'Nf6', white: 30, draws: 20, black: 10 },
        { uci: 'f8c5', san: 'Bc5', white: 4, draws: 3, black: 3 },
      ],
    },
  ],
}
const book = new ExplorerBook([fixture])
const fen = fenAfter(['e4', 'e5', 'Nc3'])
const base: BookInfo = { status: 'no-book-data', name: null, bookMoves: [] }

describe('theory frequency in feedback (T-206)', () => {
  it('a deviation names the theory move, its share and the played move', () => {
    const theory = theoryNote(fen, 'Qh4', book)
    expect(theory).toEqual({ database: 'Lichess masters', playedPercent: null, top: { san: 'Nf6', percent: 60 } })
    const facts = bookFacts({ ...base, status: 'left-book', bookMoves: ['Nf6'], theory }, 'Qh4')
    const s = composeExplanation(facts).sentences[0]
    expect(s.text).toBe('Theory continues Nf6 (played in 60% of Lichess masters games); you played Qh4.')
    expect(s.templateId).toBe('book.deviation')
    expect(s.provenance.kind).toBe('explorer')
    expect(renderTemplate(s.templateId, s.inputs as never)).toBe(s.text)
  })

  it('never calls a deviation a mistake by itself', () => {
    const theory = theoryNote(fen, 'Qh4', book)
    const text = composeExplanation(bookFacts({ ...base, theory }, 'Qh4')).text
    expect(text).not.toMatch(/mistake|blunder|inaccura|wrong|bad/i)
  })

  it('a theory move shows its share', () => {
    const theory = theoryNote(fen, 'Nc6', book)
    expect(theory?.playedPercent).toBe(30)
    const s = composeExplanation(bookFacts({ ...base, theory }, 'Nc6')).sentences[0]
    expect(s.text).toBe('Played in 30% of Lichess masters games.')
    expect(s.provenance.kind).toBe('explorer')
  })

  it('an in-book move keeps the book sentence and adds the share', () => {
    const theory = theoryNote(fen, 'Nf6', book)
    const fb = bookFeedback('Nf6', { status: 'in-book', name: 'Vienna Game', bookMoves: [], theory })
    expect(fb.text).toContain('Book move: Vienna Game.')
    expect(fb.text).toContain('Played in 60% of Lichess masters games.')
    expect(fb.kind === 'evaluated' && fb.label).toBe('book')
  })

  it('a deviation the engine rates Good is shown as Good with the theory note', () => {
    const afterFen = fenAfter(['e4', 'e5', 'Nc3', 'Nc6'])
    const mk = (f: string, cp: number): Analysis => ({ fen: f, score: { cp }, bestMove: null, pv: [], depth: 18 })
    const g = new Game(fen)
    const theory = theoryNote(fen, 'Nc6', new ExplorerBook([{ ...fixture, nodes: [{ ...fixture.nodes[0], moves: [fixture.nodes[0].moves[1]] }] }]))
    expect(theory?.playedPercent).toBeNull() // Nc6 is not in this reduced tree: a deviation
    expect(g.move('Nc6')).not.toBeNull()
    const fb = moveFeedback({
      fenBefore: fen,
      playedSan: 'Nc6',
      move: 'Nc6',
      book: { status: 'left-book', name: null, bookMoves: ['Nf6'], theory },
      before: mk(fen, 20),
      after: mk(afterFen, -20), // Black to move after Nc6; 20 cp for White before, equal-ish after
    })
    expect(fb.kind).toBe('evaluated')
    if (fb.kind === 'evaluated') {
      expect(fb.label).toBe('good')
      expect(fb.text).toContain('Theory continues Nf6 (played in 60% of Lichess masters games); you played Nc6.')
    }
  })

  it('no theory note outside the tree', () => {
    expect(theoryNote(fenAfter(['d4']), 'd5', book)).toBeNull()
  })
})

describe('bot theory reply (T-206)', () => {
  const moves = book.lookup(fen).moves
  it('picks deterministically from the snapshot, weighted by games', () => {
    expect(pickTheoryMove(moves, 0)).toBe('Nf6')
    expect(pickTheoryMove(moves, 0.59)).toBe('Nf6')
    expect(pickTheoryMove(moves, 0.61)).toBe('Nc6')
    expect(pickTheoryMove(moves, 0.95)).toBe('Bc5')
    expect(pickTheoryMove(moves, 0.61)).toBe(pickTheoryMove(moves, 0.61))
  })
  it('only returns legal theory moves', () => {
    for (const r of [0, 0.3, 0.7, 0.99]) expect(new Game(fen).move(pickTheoryMove(moves, r))).not.toBeNull()
  })
})
