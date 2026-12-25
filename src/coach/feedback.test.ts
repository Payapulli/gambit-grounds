import { Chess } from 'chess.js'
import { describe, expect, it, vi } from 'vitest'
import type { Analysis, Score } from '../engine/engine'
import { reportMove } from '../openings/book'
import { bookInfoFromReport, type BookInfo } from './classify'
import { explainMove } from './explain'
import {
  bookFeedback,
  dropUnreliableMateFacts,
  moveFeedback,
  NOT_EVALUATED_TEXT,
  openingLabel,
  UNNAMED_BOOK,
  type FeedbackInput,
} from './feedback'

/*
 * Positions are built from legal SAN moves with chess.js. Scores, depths and
 * engine lines are TEST DATA (not real Stockfish output); every engine line
 * is checked to be legal in its position by `analysis()`.
 */
function fenAfter(...sans: string[]): string {
  const c = new Chess()
  for (const s of sans) c.move(s)
  return c.fen()
}

function afterOf(fen: string, san: string): string {
  const c = new Chess(fen)
  c.move(san)
  return c.fen()
}

function analysis(fen: string, score: Score | null, line: string[], depth: number): Analysis {
  const c = new Chess(fen)
  const moves = line.map((san) => c.move(san))
  return {
    fen,
    score,
    bestMove: moves[0] ? { uci: moves[0].lan, san: moves[0].san } : null,
    pv: moves.map((m) => m.san),
    depth,
  }
}

const OFF: BookInfo = { status: 'no-book-data', name: null, bookMoves: [] }
const START = new Chess().fen()

function input(fenBefore: string, san: string, before: Analysis | null, after: Analysis | null, book = OFF): FeedbackInput {
  return { fenBefore, playedSan: san, move: san, book, before, after }
}

// 1.e4 e5 2.Qh5 Nc6 3.Bc4 Nf6: White has Qxf7# (mate in 1).
const MATE_AVAILABLE = fenAfter('e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6')
// 1.e4 e5 2.Qh5 Nc6 3.Bc4: Black to move; Qxf7# is threatened.
const SCHOLAR = fenAfter('e4', 'e5', 'Qh5', 'Nc6', 'Bc4')

describe('moveFeedback: never classifies without a score (T-106 follow-up)', () => {
  it('before.score null: not evaluated, explain/classify not called', () => {
    const explain = vi.fn(explainMove)
    const fb = moveFeedback(
      input(START, 'd4', analysis(START, null, ['Nf3'], 0), analysis(afterOf(START, 'd4'), { cp: 20 }, ['d5'], 12)),
      explain,
    )
    expect(explain).not.toHaveBeenCalled()
    expect(fb.kind).toBe('not-evaluated')
    expect(fb.text).toBe(`No book data for this line. You occupy the centre square d4 and attack e5. ${NOT_EVALUATED_TEXT}`)
    expect(NOT_EVALUATED_TEXT).toBe('Not evaluated: the engine returned no usable score for this move.')
  })

  it('after.score null: not evaluated, explain/classify not called', () => {
    const explain = vi.fn(explainMove)
    const fb = moveFeedback(
      input(START, 'd4', analysis(START, { cp: 30 }, ['e4'], 12), analysis(afterOf(START, 'd4'), null, ['d5'], 0)),
      explain,
    )
    expect(explain).not.toHaveBeenCalled()
    expect(fb.kind).toBe('not-evaluated')
  })

  it('a missing analysis or an unconfirmed mate 0: not evaluated, explain not called', () => {
    const explain = vi.fn(explainMove)
    expect(moveFeedback(input(START, 'd4', null, null), explain).kind).toBe('not-evaluated')
    const bogusMate0 = analysis(afterOf(START, 'd4'), { mate: 0 }, ['d5'], 3)
    expect(moveFeedback(input(START, 'd4', analysis(START, { cp: 30 }, ['e4'], 12), bogusMate0), explain).kind).toBe(
      'not-evaluated',
    )
    expect(explain).not.toHaveBeenCalled()
  })

  it('with both scores, explain is called once and the label comes from it', () => {
    const explain = vi.fn(explainMove)
    const fb = moveFeedback(
      input(START, 'd4', analysis(START, { cp: 30 }, ['e4'], 12), analysis(afterOf(START, 'd4'), { cp: 25 }, ['d5'], 12)),
      explain,
    )
    expect(explain).toHaveBeenCalledTimes(1)
    expect(fb).toMatchObject({ kind: 'evaluated', label: 'good', opening: null })
  })
})

describe('moveFeedback: mate claims and search depth (T-106 follow-up)', () => {
  const missedMate = (afterDepth: number) =>
    moveFeedback(
      input(
        MATE_AVAILABLE,
        'd3',
        analysis(MATE_AVAILABLE, { mate: 1 }, ['Qxf7#'], 20),
        analysis(afterOf(MATE_AVAILABLE, 'd3'), { cp: 500 }, ['h6'], afterDepth),
      ),
    )

  it('same or deeper search after the move: "Misses mate" is shown', () => {
    const fb = missedMate(20)
    expect(fb.kind === 'evaluated' && fb.label).toBe('blunder')
    expect(fb.text).toContain('You had a mate in one with Qxf7#.')
    expect(fb.text).toContain('Engine prefers Qxf7# (engine line: Qxf7#).')
  })

  it('shallower search after the move: no "Misses mate" claim; plain reason-not-determined instead', () => {
    const fb = missedMate(12)
    expect(fb.text).not.toContain('You had a mate')
    // T-412: the label is withheld here (T-202), so "Reason ... not determined" is not shown either.
    expect(fb.text).toBe('No book data for this line. You defend your pawn on e4. Engine prefers Qxf7# (engine line: Qxf7#).')
  })

  it('shallower search: other verified reasons (hanging queen) stay, with "Better was"', () => {
    const fb = moveFeedback(
      input(
        MATE_AVAILABLE,
        'd3',
        analysis(MATE_AVAILABLE, { mate: 1 }, ['Qxf7#'], 20),
        analysis(afterOf(MATE_AVAILABLE, 'd3'), { cp: -600 }, ['Nxh5'], 10),
      ),
    )
    expect(fb.text).not.toContain('You had a mate')
    expect(fb.text).toContain('Your queen on h5 is open to capture, and your opponent takes it with Nxh5.')
    expect(fb.text).toContain('Engine prefers Qxf7#')
  })

  const allowedMate = (afterDepth: number) =>
    moveFeedback(
      input(
        SCHOLAR,
        'g6',
        analysis(SCHOLAR, { cp: 0 }, ['Qe7'], 18),
        // test data: an engine mate score (no mate in one on the board after 3...g6); T-313: the
        // claim is shown only because replaying the engine line ends in checkmate on the board.
        analysis(afterOf(SCHOLAR, 'g6'), { mate: 2 }, ['Qf3', 'a6', 'Qxf7#'], afterDepth),
      ),
    )

  it('same depth: engine "Allows mate in 2" is shown (line verified to end in checkmate)', () => {
    expect(new Chess(afterOf(afterOf(afterOf(afterOf(SCHOLAR, 'g6'), 'Qf3'), 'a6'), 'Qxf7#')).isCheckmate()).toBe(true)
    expect(allowedMate(18).text).toContain('Your opponent has a mate in two with Qf3.')
  })

  it('T-313: an engine mate score whose line does not end in checkmate on the board gives no mate claim', () => {
    const fb = moveFeedback(
      input(SCHOLAR, 'g6', analysis(SCHOLAR, { cp: 0 }, ['Qe7'], 18), analysis(afterOf(SCHOLAR, 'g6'), { mate: 3 }, ['Qf3'], 18)),
    )
    expect(fb.kind).toBe('evaluated')
    expect(fb.kind === 'evaluated' && fb.facts.some((f) => f.kind === 'allows-mate')).toBe(false)
    expect(fb.text).not.toContain('mate')
  })

  it('shallower search after the move: engine-only "Allows mate" is not shown', () => {
    const fb = allowedMate(9)
    expect(fb.text).not.toContain('has a mate')
    // T-412: the label is withheld here (T-202), so "Reason ... not determined" is not shown either.
    expect(fb.text).not.toContain('Reason for the lower evaluation not determined.')
  })

  it('shallower search: a chess.js-verified "Allows mate in 1 (Qxf7#)" is kept', () => {
    const fb = moveFeedback(
      input(
        SCHOLAR,
        'a6',
        analysis(SCHOLAR, { cp: 0 }, ['g6'], 18),
        analysis(afterOf(SCHOLAR, 'a6'), { mate: 1 }, ['Qxf7#'], 5),
      ),
    )
    expect(fb.text).toContain('Your opponent answers with Qxf7#, which is mate.')
  })

  it('dropUnreliableMateFacts on a top move keeps "top move" and uses the neutral fallback', () => {
    expect(
      dropUnreliableMateFacts([{ kind: 'no-book-data' }, { kind: 'top-move' }, { kind: 'misses-mate', moves: 2 }]),
    ).toEqual([{ kind: 'no-book-data' }, { kind: 'top-move' }, { kind: 'no-tactic' }])
  })
})

describe('moveFeedback: a label is never kept from a dropped mate claim (T-202)', () => {
  // Same test data as the T-106 cases above; only the label is checked here.
  const missed = (afterDepth: number, afterScore: Score) =>
    moveFeedback(
      input(
        MATE_AVAILABLE,
        'd3',
        analysis(MATE_AVAILABLE, { mate: 1 }, ['Qxf7#'], 20),
        analysis(afterOf(MATE_AVAILABLE, 'd3'), afterScore, ['h6'], afterDepth),
      ),
    )

  it('missed mate, same depth: the mate rule label (blunder) stands', () => {
    expect(missed(20, { cp: 500 })).toMatchObject({ kind: 'evaluated', label: 'blunder' })
  })

  it('missed mate, shallower search after the move: "Misses mate" is dropped and the label is withheld', () => {
    const fb = missed(12, { cp: 500 })
    expect(fb.kind).toBe('not-evaluated')
    expect('label' in fb).toBe(false)
    expect(fb.text).not.toContain('You had a mate')
    expect(fb.text).not.toContain('Reason for the lower evaluation not determined.') // T-412
  })

  it('engine-only "Allows mate", shallower search: claim dropped, label withheld (not blunder)', () => {
    const fb = moveFeedback(
      input(
        SCHOLAR,
        'g6',
        analysis(SCHOLAR, { cp: 0 }, ['Qe7'], 18),
        analysis(afterOf(SCHOLAR, 'g6'), { mate: 3 }, ['Qf3'], 9),
      ),
    )
    expect(fb.kind).toBe('not-evaluated')
    expect(fb.text).not.toContain('has a mate')
  })

  it('chess.js-verified "Allows mate in 1", shallower search: the claim is kept, so its label stands', () => {
    const fb = moveFeedback(
      input(SCHOLAR, 'a6', analysis(SCHOLAR, { cp: 0 }, ['g6'], 18), analysis(afterOf(SCHOLAR, 'a6'), { mate: 1 }, ['Qxf7#'], 5)),
    )
    expect(fb).toMatchObject({ kind: 'evaluated', label: 'blunder' })
    expect(fb.text).toContain('Your opponent answers with Qxf7#, which is mate.')
  })

  it('T-412: a withheld label ("Not evaluated") never comes with "Reason ... not determined" (missed mate and engine-only allowed mate)', () => {
    const withheld = [
      missed(12, { cp: 500 }),
      moveFeedback(
        input(SCHOLAR, 'g6', analysis(SCHOLAR, { cp: 0 }, ['Qe7'], 18), analysis(afterOf(SCHOLAR, 'g6'), { mate: 2 }, ['Qf3', 'a6', 'Qxf7#'], 9)),
      ),
    ]
    for (const fb of withheld) {
      expect(fb.kind).toBe('not-evaluated')
      expect(fb.text).not.toMatch(/not determined/)
      expect(fb.sentences.map((s) => s.templateId)).not.toContain('engine.no-tactic')
      expect(fb.sentences.map((s) => s.templateId)).not.toContain('status.reason-unknown')
    }
  })

  it('both scores in cp, shallower search: the label is computed from the cp scores as usual', () => {
    // +30 -> -600 cp for White (test data): a blunder by win-chance drop
    // (lila CpAdvice); no mate claim is involved, so nothing is withheld.
    const fb = moveFeedback(
      input(START, 'd4', analysis(START, { cp: 30 }, ['e4'], 20), analysis(afterOf(START, 'd4'), { cp: -600 }, ['d5'], 10)),
    )
    expect(fb).toMatchObject({ kind: 'evaluated', label: 'blunder' })
    const small = moveFeedback(
      input(START, 'd4', analysis(START, { cp: 30 }, ['e4'], 20), analysis(afterOf(START, 'd4'), { cp: 25 }, ['d5'], 10)),
    )
    expect(small).toMatchObject({ kind: 'evaluated', label: 'good' })
  })
})

describe('moveFeedback: book', () => {
  it('a book move needs no engine analysis and shows the opening name', () => {
    const explain = vi.fn(explainMove)
    const book: BookInfo = { status: 'in-book', name: 'Vienna Game', bookMoves: ['Nc3'] }
    const fb = moveFeedback(input(fenAfter('e4', 'e5'), 'Nc3', null, null, book), explain)
    expect(explain).not.toHaveBeenCalled()
    expect(fb).toMatchObject({
      kind: 'evaluated',
      label: 'book',
      opening: 'Vienna Game',
      text: 'Book move: Vienna Game. You develop your knight to c3.',
    })
    expect(bookFeedback('Nc3', book).text).toBe('Book move: Vienna Game.') // no position given: book sentence only
  })

  it('a book position with name null is shown as "book, unnamed"', () => {
    expect(UNNAMED_BOOK).toBe('book, unnamed')
    expect(openingLabel(null)).toBe('book, unnamed')
    const fb = bookFeedback('e4', { status: 'in-book', name: null, bookMoves: ['e4'] })
    expect(fb).toMatchObject({ label: 'book', opening: 'book, unnamed' })
  })

  it('real book data: 1.d4 leaves book and says "No book data for this line" (engine-only label)', () => {
    const book = bookInfoFromReport(reportMove(START, 'd4'))!
    const fb = moveFeedback(
      input(START, 'd4', analysis(START, { cp: 30 }, ['e4'], 12), analysis(afterOf(START, 'd4'), { cp: 25 }, ['d5'], 12), book),
    )
    expect(fb.kind === 'evaluated' && fb.label).toBe('good')
    expect(fb.text).toContain('No book data for this line')
  })
})
