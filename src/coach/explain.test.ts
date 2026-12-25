import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { reportMove } from '../openings/book'
import { bookInfoFromReport, type BookInfo, type EngineView, type Eval } from './classify'
import { explainMove, type MoveExplanation } from './explain'
import { joinSentences, renderTemplate, TEMPLATE_IDS } from './templates'

/*
 * Positions are built by playing SAN moves with chess.js (legal by
 * construction). Engine evaluations, best moves and lines are TEST DATA (not
 * real Stockfish output); every engine move/line is checked to be legal in
 * its position by `view()`.
 */
function fenAfter(...sans: string[]): string {
  const c = new Chess()
  for (const s of sans) c.move(s)
  return c.fen()
}

/** Build an EngineView, asserting that the line is legal from `fen`. */
function view(fen: string, evalue: Eval, line: string[] = []): EngineView {
  const c = new Chess(fen)
  const moves = line.map((san) => c.move(san))
  const first = moves[0]
  return {
    eval: evalue,
    bestMove: first ? { uci: first.lan, san: first.san } : null,
    pv: moves.map((m) => m.san),
  }
}

function afterOf(fen: string, san: string): string {
  const c = new Chess(fen)
  c.move(san)
  return c.fen()
}

const OFF: BookInfo = { status: 'no-book-data', name: null, bookMoves: [] }
const START = new Chess().fen()

/** Banned boilerplate (M2 brief, T-207). */
const BANNED = ['judged by engine evaluation only', "This is the engine's top move"]

/**
 * Every explanation sentence must come from a fixed template with
 * provenance: its text is reproduced from its template ID and inputs, and
 * the explanation text is exactly its sentences joined.
 */
function expectTemplatesOnly(e: MoveExplanation): void {
  expect(e.text).toBe(joinSentences(e.sentences))
  expect(e.sentences.length).toBeGreaterThan(0)
  for (const s of [...e.sentences, ...(e.engineDetails ? [e.engineDetails] : [])]) {
    expect(TEMPLATE_IDS).toContain(s.templateId)
    expect(s.text).toBe(renderTemplate(s.templateId, s.inputs as never))
    expect(['board-fact', 'detector', 'idea', 'engine', 'explorer']).toContain(s.provenance.kind)
    expect(s.provenance.ref.length).toBeGreaterThan(0)
  }
  for (const b of BANNED) expect(e.text).not.toContain(b)
}

describe('explainMove: book and off-book (owner feedback 2026-12-24)', () => {
  it('a Vienna book move is labelled book with the name from the book data', () => {
    const fen = fenAfter('e4', 'e5')
    const book = bookInfoFromReport(reportMove(fen, 'Nc3'))!
    expect(book.status).toBe('in-book')
    const e = explainMove({
      fenBefore: fen,
      move: 'Nc3',
      before: view(fen, { cp: 30 }, ['Nf3']),
      after: view(afterOf(fen, 'Nc3'), { cp: -300 }), // even a bad eval cannot override book
      book,
    })
    expect(e.label).toBe('book')
    expect(e.text).toBe(`${book.name ? `Book move: ${book.name}.` : 'Book move.'} You develop your knight to c3.`)
    expectTemplatesOnly(e)
  })

  it('a non-Vienna opening (1.d4) is not penalised: engine-only label and "no book data" text', () => {
    // The start position is in the book (book move e4), so 1.d4 leaves it.
    const book = bookInfoFromReport(reportMove(START, 'd4'))!
    expect(book).toEqual({ status: 'left-book', name: null, bookMoves: ['e4'] })
    const e = explainMove({
      fenBefore: START,
      move: 'd4',
      before: view(START, { cp: 25 }, ['e4']),
      after: view(afterOf(START, 'd4'), { cp: 20 }),
      book,
    })
    expect(e.label).toBe('good')
    expect(e.text).toBe('Out of book (book moves here: e4). No book data for this line. You occupy the centre square d4 and attack e5.')
    expect(e.text).not.toMatch(/mistake|inaccura|blunder|error/i)
    expectTemplatesOnly(e)
  })

  it('a position with no book data at all (1.d4 d5): neutral text, engine-only label', () => {
    const fen = fenAfter('d4')
    const book = bookInfoFromReport(reportMove(fen, 'd5'))!
    expect(book.status).toBe('no-book-data')
    const e = explainMove({
      fenBefore: fen,
      move: 'd5',
      before: view(fen, { cp: 20 }, ['Nf6']),
      after: view(afterOf(fen, 'd5'), { cp: 25 }),
      book,
    })
    expect(e.label).toBe('good')
    expect(e.text).toBe('No book data for this line. You occupy the centre square d5 and attack e4.')
    expectTemplatesOnly(e)
  })

  it('leaving a Vienna line is out of book, not an error, and names the book moves', () => {
    const fen = fenAfter('e4', 'e5', 'Nc3')
    const r = reportMove(fen, 'g6')
    const book = bookInfoFromReport(r)!
    // Precondition from the real book data: 2...g6 is not a book move here.
    expect(book.status).toBe('left-book')
    expect(book.bookMoves.length).toBeGreaterThan(0)
    expect(book.bookMoves).not.toContain('g6')
    const e = explainMove({
      fenBefore: fen,
      move: 'g6',
      before: view(fen, { cp: 30 }, [book.bookMoves[0]]),
      after: view(afterOf(fen, 'g6'), { cp: 40 }),
      book,
    })
    expect(e.label).toBe('good')
    expect(e.text).toContain(`Out of book (book moves here: ${book.bookMoves.join(', ')}).`)
    expect(e.text).toContain('No book data for this line')
    expectTemplatesOnly(e)
  })

  it('an off-book move is labelled by the engine only (same eval drop => same label in or out of the Vienna)', () => {
    const fen = fenAfter('e4', 'e5', 'Nc3')
    const book = bookInfoFromReport(reportMove(fen, 'g6'))!
    expect(book.status).toBe('left-book')
    const args = { fenBefore: fen, move: 'g6', before: view(fen, { cp: 0 }, ['Nf6']), after: view(afterOf(fen, 'g6'), { cp: 55 }) }
    expect(explainMove({ ...args, book }).label).toBe('inaccuracy')
    expect(explainMove({ ...args, book: OFF }).label).toBe('inaccuracy')
  })
})

describe('explainMove: grounded reasons', () => {
  it('allowed mate in 1, named with the mating move, plus the better move with its engine line', () => {
    const fen = fenAfter('e4', 'e5', 'Qh5', 'Nc6', 'Bc4')
    const after = afterOf(fen, 'Nf6')
    const e = explainMove({
      fenBefore: fen,
      move: 'Nf6',
      before: view(fen, { cp: 0 }, ['g6', 'Qf3', 'Nf6']),
      after: view(after, { mate: 1 }, ['Qxf7#']),
      book: OFF,
    })
    expect(e.label).toBe('blunder')
    expect(e.text).toBe(
      "No book data for this line. You threaten to take your opponent's queen on h5. Your opponent answers with Qxf7#, which is mate. Engine prefers g6 (engine line: g6 Qf3 Nf6).",
    )
    expect(e.sentences.find((s) => s.templateId === 'tactic.allows-mate')?.provenance).toEqual({
      kind: 'board-fact',
      ref: 'facts.mateInOneMoves',
    })
    expectTemplatesOnly(e)
  })

  it('allowed mate in N > 1 is rendered with the count in words and the first move of the verified line', () => {
    expect(renderTemplate('tactic.allows-mate', { moves: 2, mateMove: null })).toBe('Your opponent has a mate in two.')
    expect(renderTemplate('tactic.allows-mate', { moves: 2, mateMove: null, firstMove: 'Bxf7+' })).toBe('Your opponent has a mate in two with Bxf7+.')
    expect(renderTemplate('tactic.allows-mate', { moves: 9, mateMove: null, firstMove: 'Qh5' })).toBe('Your opponent has a mating line with Qh5.')
  })

  it('a mate in 1 left on the board is reported even if the engine score does not show it (chess.js-verified)', () => {
    const fen = fenAfter('e4', 'e5', 'Qh5', 'Nc6', 'Bc4')
    const e = explainMove({
      fenBefore: fen,
      move: 'Nf6',
      before: view(fen, { cp: 0 }, ['g6']),
      after: view(afterOf(fen, 'Nf6'), { cp: 400 }), // test data: shallow/unknown reply
      book: OFF,
    })
    expect(e.label).toBe('blunder')
    // T-412: the engine gave no reply, so the mate is marked as not the engine's reply.
    expect(e.facts).toContainEqual({ kind: 'allows-mate', moves: 1, mateMove: 'Qxf7#', engineReply: false })
  })

  it('missed mate in 1 (Lichess MateLost)', () => {
    const fen = fenAfter('e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6')
    const e = explainMove({
      fenBefore: fen,
      move: 'd3',
      before: view(fen, { mate: 1 }, ['Qxf7#']),
      after: view(afterOf(fen, 'd3'), { cp: 500 }, ['Nxh5']),
      book: OFF,
    })
    expect(e.label).toBe('blunder')
    expect(e.text).toContain('You had a mate in one with Qxf7#.')
    expect(e.text).toContain('Engine prefers Qxf7# (engine line: Qxf7#).')
    expectTemplatesOnly(e)
  })

  it('hanging piece: names the undefended bishop the engine reply captures', () => {
    const fen = fenAfter('e4', 'e5', 'Bc4', 'Nf6')
    const after = afterOf(fen, 'Bxf7+')
    expect(new Chess(after).moves().sort()).toEqual(['Ke7', 'Kxf7']) // Black is in check
    const e = explainMove({
      fenBefore: fen,
      move: 'Bxf7+',
      before: view(fen, { cp: 20 }, ['d3']),
      after: view(after, { cp: -250 }, ['Kxf7']),
      book: OFF,
    })
    expect(e.label).toBe('blunder')
    expect(e.text).toContain('Your bishop on f7 is open to capture, and your opponent takes it with Kxf7.')
    expect(e.text).toContain('Engine prefers d3 (engine line: d3).')
    expectTemplatesOnly(e)
  })

  it('no hanging claim for a trade: Bxf6 leaves the bishop capturable but it took a knight (1.d4 Nf6 2.Bg5 d5 3.Bxf6)', () => {
    const fen = fenAfter('d4', 'Nf6', 'Bg5', 'd5')
    const after = afterOf(fen, 'Bxf6')
    // Precondition: the bishop on f6 can be taken by a pawn and nothing of White's defends it.
    expect(new Chess(after).moves()).toEqual(expect.arrayContaining(['exf6', 'gxf6']))
    expect(new Chess(after).attackers('f6', 'w')).toEqual([])
    const e = explainMove({
      fenBefore: fen,
      move: 'Bxf6',
      before: view(fen, { cp: 20 }, ['e3']),
      after: view(after, { cp: -60 }, ['gxf6']), // test data
      book: OFF,
    })
    expect(e.label).toBe('inaccuracy')
    expect(e.facts.some((f) => f.kind === 'hanging')).toBe(false)
    expect(e.text).not.toMatch(/open to capture|takes it with/)
    expectTemplatesOnly(e)
  })

  it("hanging piece names the engine's actual reply, not the cheapest capture (1.e4 e5 2.Ba6, reply Nxa6)", () => {
    const fen = fenAfter('e4', 'e5')
    const after = afterOf(fen, 'Ba6')
    expect(new Chess(after).moves()).toEqual(expect.arrayContaining(['bxa6', 'Nxa6']))
    const e = explainMove({
      fenBefore: fen,
      move: 'Ba6',
      before: view(fen, { cp: 30 }, ['Nf3']),
      after: view(after, { cp: -300 }, ['Nxa6']), // test data
      book: OFF,
    })
    expect(e.text).toContain('Your bishop on a6 is open to capture, and your opponent takes it with Nxa6.')
    expectTemplatesOnly(e)
  })

  it('no false hanging claim when the attacked piece is adequately defended', () => {
    // 1.e4 e5 2.Nf3 Nc6: the e5 pawn is attacked by Nf3 but defended by Nc6.
    const fen = fenAfter('e4', 'e5', 'Nf3')
    const after = afterOf(fen, 'Nc6')
    const e = explainMove({
      fenBefore: fen,
      move: 'Nc6',
      before: view(fen, { cp: -30 }, ['Nf6']),
      after: view(after, { cp: 60 }, ['Nxe5']), // test data: engine reply even captures on e5
      book: OFF,
    })
    expect(e.label).toBe('inaccuracy')
    expect(e.facts.some((f) => f.kind === 'hanging')).toBe(false)
    expect(e.text).not.toMatch(/open to capture|takes it with/)
    expect(e.text).toContain('Engine prefers Nf6 (engine line: Nf6).')
    expect(e.text).toContain('The engine rates your position at +0.3 before your move and at -0.6 after it. Reason for the lower evaluation not determined.')
    expectTemplatesOnly(e)
  })

  it('missed capture of an undefended piece (1.e4 e5 2.Ba6, Black plays Nf6 instead of bxa6)', () => {
    const fen = fenAfter('e4', 'e5', 'Ba6')
    const e = explainMove({
      fenBefore: fen,
      move: 'Nf6',
      before: view(fen, { cp: -300 }, ['bxa6', 'Nf3']),
      after: view(afterOf(fen, 'Nf6'), { cp: 0 }, ['Bxb7']),
      book: OFF,
    })
    expect(e.label).toBe('blunder')
    expect(e.text).toContain("You had bxa6, which takes your opponent's bishop on a6.")
    expect(e.text).toContain('Engine prefers bxa6 (engine line: bxa6 Nf3).')
    expectTemplatesOnly(e)
  })

  it('missed capture with a lower-value piece of a defended piece (1.Nf3 e5 2.Nc3 e4 3.a3, Black plays a6)', () => {
    const fen = fenAfter('Nf3', 'e5', 'Nc3', 'e4', 'a3')
    const e = explainMove({
      fenBefore: fen,
      move: 'a6',
      before: view(fen, { cp: -250 }, ['exf3']),
      after: view(afterOf(fen, 'a6'), { cp: 0 }, ['Nxe4']),
      book: OFF,
    })
    // Both facts hold; only ONE reason is shown (T-313 order: a piece left hanging before a missed capture).
    expect(e.facts).toContainEqual({ kind: 'missed-capture', piece: 'n', square: 'f3', undefended: false, captureSan: 'exf3' })
    expect(e.facts).toContainEqual(expect.objectContaining({ kind: 'hanging', piece: 'p', square: 'e4', captureSan: 'Nxe4' }))
    expect(renderTemplate('tactic.missed-capture', { piece: 'n', square: 'f3', undefended: false, captureSan: 'exf3' })).toBe(
      "You had exf3, which takes your opponent's knight on f3.",
    )
    expect(e.sentences.filter((s) => s.templateId.startsWith('tactic.')).map((s) => s.text)).toEqual([
      'Your pawn on e4 is open to capture, and your opponent takes it with Nxe4.',
    ])
    expectTemplatesOnly(e)
  })

  it('no concrete reason found: says so plainly', () => {
    const e = explainMove({
      fenBefore: START,
      move: 'a3',
      before: view(START, { cp: 30 }, ['e4', 'e5']),
      after: view(afterOf(START, 'a3'), { cp: -40 }, ['e5']),
      book: OFF,
    })
    expect(e.label).toBe('inaccuracy')
    expect(e.text).toBe(
      'No book data for this line. No simple board pattern found for this move. Engine prefers e4 (engine line: e4 e5). The engine rates your position at +0.3 before your move and at -0.4 after it. Reason for the lower evaluation not determined.',
    )
    expectTemplatesOnly(e)
  })
})

describe('explainMove: better-move text never contradicts itself (T-104 follow-up)', () => {
  it('omits the engine line when it does not start with the best move', () => {
    const fen = fenAfter('e4', 'e5', 'Ba6')
    const before = { ...view(fen, { cp: -300 }, ['bxa6', 'Nf3']), pv: [] } // engineView drops an inconsistent pv
    const e = explainMove({ fenBefore: fen, move: 'Nf6', before, after: view(afterOf(fen, 'Nf6'), { cp: 0 }), book: OFF })
    expect(e.text).toContain('Engine prefers bxa6.')
    expect(e.text).not.toContain('engine line')
  })

  it('never says "better was X" when X is the move played', () => {
    const e = explainMove({
      fenBefore: START,
      move: 'e4',
      before: view(START, { cp: 30 }, ['e4', 'e5']),
      after: view(afterOf(START, 'e4'), { cp: -40 }), // test data: inconsistent searches
      book: OFF,
    })
    expect(e.label).toBe('inaccuracy')
    expect(e.text).not.toMatch(/Better was|Engine prefers/)
    expect(e.text).toContain("Matches the engine's top move.")
    expect(e.text).toContain('The engine rates your position at +0.3 before your move and at -0.4 after it. Reason for the lower evaluation not determined.')
    expectTemplatesOnly(e)
  })

  it('top move rated bad with no reason uses neutral wording, not "engine rates this move lower"', () => {
    const e = explainMove({
      fenBefore: START,
      move: 'e4',
      before: view(START, { cp: 30 }, ['e4', 'e5']),
      after: view(afterOf(START, 'e4'), { cp: -40 }), // test data: inconsistent searches
      book: OFF,
    })
    expect(e.text).toBe(
      "No book data for this line. You occupy the centre square e4 and attack d5. Matches the engine's top move. The engine rates your position at +0.3 before your move and at -0.4 after it. Reason for the lower evaluation not determined.",
    )
    expect(e.text).not.toMatch(/Engine rates this move lower/)
    expectTemplatesOnly(e)
  })

  it('never claims "misses mate" when the engine\'s mating move was played (review item 1)', () => {
    // Reviewer's scenario on a legal position (1.e4 e5 2.Qh5 Nc6 3.Bc4 Nf6).
    // TEST DATA: before = mate 3 with best move d3; d3 is played; the
    // shallower search after the move reports cp 800.
    const fen = fenAfter('e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6')
    const e = explainMove({
      fenBefore: fen,
      move: 'd3',
      before: view(fen, { mate: 3 }, ['d3', 'Nxh5']),
      after: view(afterOf(fen, 'd3'), { cp: 800 }),
      book: OFF,
    })
    expect(e.label).toBe('mistake') // Lichess MateLost with cp 800 (> 700, <= 999)
    expect(e.facts.some((f) => f.kind === 'misses-mate')).toBe(false)
    expect(e.text).not.toMatch(/Misses mate|Better was|Engine prefers/)
    expect(e.text).toContain("Matches the engine's top move.")
    expectTemplatesOnly(e)
  })

  it('a good top move says so', () => {
    const e = explainMove({
      fenBefore: START,
      move: 'e4',
      before: view(START, { cp: 30 }, ['e4']),
      after: view(afterOf(START, 'e4'), { cp: 30 }),
      book: OFF,
    })
    expect(e.label).toBe('good')
    expect(e.text).toContain("Matches the engine's top move.")
    expectTemplatesOnly(e)
  })

  it('throws on an illegal move instead of explaining it', () => {
    expect(() =>
      explainMove({ fenBefore: START, move: 'e5', before: view(START, { cp: 0 }), after: view(START, { cp: 0 }), book: OFF }),
    ).toThrow()
  })
})
