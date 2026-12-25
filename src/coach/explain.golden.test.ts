import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { reportMove } from '../openings/book'
import { bookInfoFromReport, type BookInfo, type EngineView, type Eval, type MoveClass } from './classify'
import type { PreviousMove } from './detectors'
import { coachToneErrors, isCoachToneTemplate } from './coachTone'
import {
  composeExplanation,
  detectorSentence,
  explainMove,
  isDetectorFact,
  isReasonFact,
  reasonSentence,
  type Fact,
  type MoveExplanation,
} from './explain'
import { renderTemplate, SHORT_LINE_MAX, TEMPLATE_IDS, type Sentence, type TemplateId } from './templates'

/*
 * Golden tests for the explanation engine v2 (T-207).
 *
 * Positions: built by playing SAN moves from the start position with chess.js
 * (legal by construction). Book status: the real book data via reportMove
 * (src/openings/book.ts), never hand-written. Engine evaluations, best moves
 * and lines are TEST DATA (not Stockfish output, not a chess claim); every
 * engine line is checked to be legal by `view()`. Board-fact expectations
 * (mates, captures, attackers) are cross-checked with chess.js inside the
 * cases where they are not obvious from the moves.
 */

const BANNED = ['judged by engine evaluation only', "This is the engine's top move"]
const PROVENANCE_KINDS = ['board-fact', 'detector', 'idea', 'engine', 'explorer']
const BAD: ReadonlySet<MoveClass> = new Set(['inaccuracy', 'mistake', 'blunder'])

function play(moves: readonly string[]): Chess {
  const c = new Chess()
  for (const s of moves) c.move(s)
  return c
}

/** Build an EngineView, asserting that the line is legal from `fen`. */
function view(fen: string, evalue: Eval, line: readonly string[] = []): EngineView {
  const c = new Chess(fen)
  const moves = line.map((san) => c.move(san))
  const first = moves[0]
  return { eval: evalue, bestMove: first ? { uci: first.lan, san: first.san } : null, pv: moves.map((m) => m.san) }
}

interface GoldenCase {
  name: string
  /** Moves from the start position before the move under test. */
  moves: string[]
  move: string
  /** Engine view before the move (test data): eval (White's view) and best line. */
  before: { eval: Eval; line: string[] }
  /** Engine view after the move (test data). */
  after: { eval: Eval; line: string[] }
  previous?: PreviousMove
  /** Expected book status from the real book data (precondition). */
  bookStatus: BookInfo['status']
  label: MoveClass
  /** Template IDs of the main-text sentences, in order. */
  templates: TemplateId[]
  /** Facts that must be present (partial match). */
  facts?: Array<Partial<Fact> & { kind: Fact['kind'] }>
  /** Fact kinds that must be absent. */
  absent?: Fact['kind'][]
  /** Optional extra chess.js precondition on the position after the move. */
  check?: (after: Chess) => void
}

const NEUTRAL = { eval: { cp: 30 }, line: [] as string[] }

// Line prefixes (legal; see play()).
const V = ['e4', 'e5', 'Nc3']
const V_GAMBIT = [...V, 'Nf6', 'f4']
const V_STANLEY = [...V, 'Nf6', 'Bc4']
const V_MAX_LANGE = [...V, 'Nc6', 'Bc4', 'Bc5']
const KID = ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'Nf3']
const KID_MAIN = [...KID, 'O-O', 'Be2', 'e5']

const CASES: GoldenCase[] = [
  // ---- Vienna Game (in book: label from the book data) ---------------------
  {
    name: 'Vienna 1.e4 (book, unnamed)',
    moves: [],
    move: 'e4',
    before: NEUTRAL,
    after: NEUTRAL,
    bookStatus: 'in-book',
    label: 'book',
    templates: ['book.in', 'detect.centre'],
    facts: [{ kind: 'book', name: null }, { kind: 'centre', occupies: 'e4', attacks: ['d5'] }],
  },
  {
    name: 'Vienna 1...e5',
    moves: ['e4'],
    move: 'e5',
    before: NEUTRAL,
    after: NEUTRAL,
    bookStatus: 'in-book',
    label: 'book',
    templates: ['book.in', 'detect.centre'],
    facts: [{ kind: 'centre', occupies: 'e5', attacks: ['d4'] }],
  },
  {
    name: 'Vienna 2.Nc3 develops',
    moves: ['e4', 'e5'],
    move: 'Nc3',
    before: NEUTRAL,
    after: NEUTRAL,
    bookStatus: 'in-book',
    label: 'book',
    templates: ['book.in', 'detect.develops'],
    facts: [{ kind: 'book', name: 'Vienna Game' }, { kind: 'develops', piece: 'n', square: 'c3' }],
  },
  {
    name: 'Vienna 2...Nf6 develops and attacks the defended e4 pawn',
    moves: V,
    move: 'Nf6',
    before: NEUTRAL,
    after: NEUTRAL,
    bookStatus: 'in-book',
    label: 'book',
    templates: ['book.in', 'detect.develops'],
    facts: [{ kind: 'attacks', targets: [{ piece: 'p', square: 'e4', undefended: false }] }],
    check: (a) => expect(a.attackers('e4', 'w')).toContain('c3'),
  },
  {
    name: 'Vienna Gambit 3.f4 threatens fxe5',
    moves: [...V, 'Nf6'],
    move: 'f4',
    before: NEUTRAL,
    after: NEUTRAL,
    bookStatus: 'in-book',
    label: 'book',
    templates: ['book.in', 'detect.threat'],
    facts: [{ kind: 'threat', piece: 'p', square: 'e5', undefended: true, captureSan: 'fxe5' }, { kind: 'pawn-break' }],
    check: (a) => expect(a.attackers('e5', 'b')).toEqual([]),
  },
  {
    name: 'Vienna Gambit 3...d5 pawn break',
    moves: V_GAMBIT,
    move: 'd5',
    before: NEUTRAL,
    after: NEUTRAL,
    bookStatus: 'in-book',
    label: 'book',
    templates: ['book.in', 'detect.pawn-break'],
    facts: [{ kind: 'pawn-break', targets: ['e4'] }],
  },
  {
    name: 'Vienna Gambit 4.fxe5 captures',
    moves: [...V_GAMBIT, 'd5'],
    move: 'fxe5',
    before: NEUTRAL,
    after: NEUTRAL,
    bookStatus: 'in-book',
    label: 'book',
    templates: ['book.in', 'detect.captures'],
    facts: [{ kind: 'captures', piece: 'p', square: 'e5', enPassant: false }],
  },
  {
    name: 'Vienna Gambit 4...Nxe4 is a capture, not a recapture (previous capture was on e5)',
    moves: [...V_GAMBIT, 'd5', 'fxe5'],
    move: 'Nxe4',
    previous: { to: 'e5', captured: 'p' },
    before: NEUTRAL,
    after: NEUTRAL,
    bookStatus: 'in-book',
    label: 'book',
    templates: ['book.in', 'detect.captures'],
    absent: ['recaptures'],
  },
  {
    name: 'Vienna Stanley 3.Bc4 develops',
    moves: [...V, 'Nf6'],
    move: 'Bc4',
    before: NEUTRAL,
    after: NEUTRAL,
    bookStatus: 'in-book',
    label: 'book',
    templates: ['book.in', 'detect.develops'],
    facts: [{ kind: 'develops', piece: 'b', square: 'c4' }],
  },
  {
    name: 'Vienna Frankenstein-Dracula 3...Nxe4 captures',
    moves: V_STANLEY,
    move: 'Nxe4',
    before: NEUTRAL,
    after: NEUTRAL,
    bookStatus: 'in-book',
    label: 'book',
    templates: ['book.in', 'detect.captures'],
    facts: [{ kind: 'captures', piece: 'p', square: 'e4' }],
  },
  {
    name: 'Vienna Frankenstein-Dracula 4.Qh5 threatens Qxe5+',
    moves: [...V_STANLEY, 'Nxe4'],
    move: 'Qh5',
    before: NEUTRAL,
    after: NEUTRAL,
    bookStatus: 'in-book',
    label: 'book',
    templates: ['book.in', 'detect.threat'],
    facts: [{ kind: 'threat', piece: 'p', square: 'e5', undefended: true, captureSan: 'Qxe5+' }],
  },
  {
    name: 'Vienna Max Lange 4.Qg4 threatens Qxg7',
    moves: V_MAX_LANGE,
    move: 'Qg4',
    before: NEUTRAL,
    after: NEUTRAL,
    bookStatus: 'in-book',
    label: 'book',
    templates: ['book.in', 'detect.threat'],
    facts: [{ kind: 'threat', piece: 'p', square: 'g7', undefended: true, captureSan: 'Qxg7' }],
    check: (a) => expect(a.attackers('g7', 'b')).toEqual([]),
  },
  {
    name: 'Vienna Gambit with Max Lange 3...exf4 captures',
    moves: [...V, 'Nc6', 'f4'],
    move: 'exf4',
    before: NEUTRAL,
    after: NEUTRAL,
    bookStatus: 'in-book',
    label: 'book',
    templates: ['book.in', 'detect.captures'],
    facts: [{ kind: 'captures', piece: 'p', square: 'f4' }],
  },

  // ---- King's Indian (not in the Vienna book: engine-only labels) ----------
  {
    name: "KID 1.d4 leaves the book (book move e4), good, not the engine's best",
    moves: [],
    move: 'd4',
    before: { eval: { cp: 25 }, line: ['e4'] },
    after: { eval: { cp: 20 }, line: ['Nf6'] },
    bookStatus: 'left-book',
    label: 'good',
    templates: ['book.left', 'book.none', 'detect.centre'],
    facts: [{ kind: 'left-book', bookMoves: ['e4'] }],
    absent: ['top-move', 'alternative'],
  },
  {
    name: 'KID 1...Nf6 develops, top move',
    moves: ['d4'],
    move: 'Nf6',
    before: { eval: { cp: 20 }, line: ['Nf6', 'c4'] },
    after: { eval: { cp: 20 }, line: ['c4'] },
    bookStatus: 'no-book-data',
    label: 'good',
    templates: ['book.none', 'detect.develops', 'engine.top'],
  },
  {
    name: 'KID 2.c4 attacks the centre',
    moves: ['d4', 'Nf6'],
    move: 'c4',
    before: { eval: { cp: 20 }, line: ['c4'] },
    after: { eval: { cp: 25 }, line: ['g6'] },
    bookStatus: 'no-book-data',
    label: 'good',
    templates: ['book.none', 'detect.centre', 'engine.top'],
    facts: [{ kind: 'centre', occupies: null, attacks: ['d5'] }],
  },
  {
    name: 'KID 2...g6 opens the diagonal for the f8 bishop',
    moves: ['d4', 'Nf6', 'c4'],
    move: 'g6',
    before: { eval: { cp: 25 }, line: ['g6'] },
    after: { eval: { cp: 30 }, line: ['Nc3'] },
    bookStatus: 'no-book-data',
    label: 'good',
    templates: ['book.none', 'detect.opens-line', 'engine.top'],
    facts: [{ kind: 'opens-line', lines: [{ piece: 'b', square: 'f8', line: 'diagonal' }] }],
  },
  {
    name: 'KID 3...Bg7 develops',
    moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3'],
    move: 'Bg7',
    before: { eval: { cp: 30 }, line: ['Bg7'] },
    after: { eval: { cp: 30 }, line: ['e4'] },
    bookStatus: 'no-book-data',
    label: 'good',
    templates: ['book.none', 'detect.develops', 'engine.top'],
  },
  {
    name: 'KID 5...O-O castles kingside',
    moves: KID,
    move: 'O-O',
    before: { eval: { cp: 40 }, line: ['O-O'] },
    after: { eval: { cp: 40 }, line: ['Be2'] },
    bookStatus: 'no-book-data',
    label: 'good',
    templates: ['book.none', 'detect.castles', 'engine.top'],
    facts: [{ kind: 'castles', side: 'kingside' }],
  },
  {
    name: 'KID 6...e5 pawn break',
    moves: [...KID, 'O-O', 'Be2'],
    move: 'e5',
    before: { eval: { cp: 40 }, line: ['e5'] },
    after: { eval: { cp: 40 }, line: ['O-O'] },
    bookStatus: 'no-book-data',
    label: 'good',
    templates: ['book.none', 'detect.pawn-break', 'engine.top'],
    facts: [{ kind: 'pawn-break', targets: ['d4'] }],
  },
  {
    name: 'KID 7.dxe5 dxe5 recaptures',
    moves: [...KID_MAIN, 'dxe5'],
    move: 'dxe5',
    previous: { to: 'e5', captured: 'p' },
    before: { eval: { cp: 10 }, line: ['dxe5'] },
    after: { eval: { cp: 10 }, line: ['Qxd8'] },
    bookStatus: 'no-book-data',
    label: 'good',
    templates: ['book.none', 'detect.recaptures', 'engine.top'],
    facts: [{ kind: 'recaptures', piece: 'p', square: 'e5' }],
    absent: ['captures'],
  },
  {
    name: 'KID 8.d5 threatens dxc6 (lower-value attacker)',
    moves: [...KID_MAIN, 'O-O', 'Nc6'],
    move: 'd5',
    before: { eval: { cp: 50 }, line: ['d5'] },
    after: { eval: { cp: 50 }, line: ['Ne7'] },
    bookStatus: 'no-book-data',
    label: 'good',
    templates: ['book.none', 'detect.threat', 'engine.top'],
    facts: [{ kind: 'threat', piece: 'n', square: 'c6', undefended: false, captureSan: 'dxc6' }],
  },

  // ---- Non-book moves rated Inaccuracy or worse ---------------------------
  {
    name: 'KID 4...h6 (non-book) inaccuracy: long engine line goes to engine details only',
    moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4'],
    move: 'h6',
    before: { eval: { cp: 40 }, line: ['d6', 'Nf3', 'O-O', 'Be2', 'e5'] },
    after: { eval: { cp: 110 }, line: ['Nf3'] },
    bookStatus: 'no-book-data',
    label: 'inaccuracy',
    templates: ['book.none', 'reason.none', 'engine.prefers', 'engine.no-tactic', 'status.reason-unknown'],
    facts: [{ kind: 'alternative', san: 'd6' }],
  },
  {
    name: 'Vienna Max Lange 4...g6 (no detector fires) mistake',
    moves: [...V_MAX_LANGE, 'Qg4'],
    move: 'g6',
    before: { eval: { cp: 0 }, line: ['Qf6', 'Nd5'] },
    after: { eval: { cp: 150 }, line: ['Nf3'] },
    bookStatus: 'left-book',
    label: 'mistake',
    templates: ['book.left', 'book.none', 'reason.none', 'engine.prefers', 'engine.no-tactic', 'status.reason-unknown'],
    facts: [{ kind: 'no-pattern' }],
  },
  {
    name: 'KID 4...Nxe4 leaves the knight undefended (reply Nxe4)',
    moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4'],
    move: 'Nxe4',
    before: { eval: { cp: 40 }, line: ['d6', 'Nf3'] },
    after: { eval: { cp: 300 }, line: ['Nxe4'] },
    bookStatus: 'no-book-data',
    label: 'blunder',
    templates: ['book.none', 'detect.captures', 'tactic.hanging', 'engine.prefers'],
    facts: [{ kind: 'hanging', piece: 'n', square: 'e4', undefended: true, captureSan: 'Nxe4' }],
    check: (a) => expect(a.attackers('e4', 'b')).toEqual([]),
  },
  {
    name: '1.f3 e5 2.g4 allows mate in 1 (Qh4#)',
    moves: ['f3', 'e5'],
    move: 'g4',
    before: { eval: { cp: -50 }, line: ['e4', 'Nf6', 'Nc3', 'Bc5'] },
    after: { eval: { mate: -1 }, line: ['Qh4#'] },
    bookStatus: 'no-book-data',
    label: 'blunder',
    templates: ['book.none', 'detect.opens-line', 'tactic.allows-mate', 'engine.prefers'],
    facts: [{ kind: 'allows-mate', moves: 1, mateMove: 'Qh4#' }],
  },
  {
    name: '1.f3 e5 2.g4 Qh4# gives checkmate (top move, good)',
    moves: ['f3', 'e5', 'g4'],
    move: 'Qh4#',
    before: { eval: { mate: -1 }, line: ['Qh4#'] },
    after: { eval: { mated: 'w' }, line: [] },
    bookStatus: 'no-book-data',
    label: 'good',
    templates: ['book.none', 'detect.checkmate', 'engine.top'],
    check: (a) => expect(a.isCheckmate()).toBe(true),
  },
  {
    name: 'Vienna 4...Nf6 after 4.Qh5 (non-book): threat on the queen, allows mate in 1 (Qxf7#)',
    moves: [...V_STANLEY, 'Nxe4', 'Qh5'],
    move: 'Nf6',
    before: { eval: { cp: 0 }, line: ['Nd6', 'Bb3', 'Nc6', 'Nb5'] },
    after: { eval: { mate: 1 }, line: ['Qxf7#'] },
    bookStatus: 'left-book',
    label: 'blunder',
    templates: ['book.left', 'book.none', 'detect.threat', 'tactic.allows-mate', 'engine.prefers'],
    facts: [
      { kind: 'threat', piece: 'q', square: 'h5', captureSan: 'Nxh5' },
      { kind: 'allows-mate', moves: 1, mateMove: 'Qxf7#' },
    ],
  },
  {
    name: 'Vienna Gambit 3...h6 4.d3 (non-book) misses fxe5 against the undefended pawn',
    moves: [...V_GAMBIT, 'h6'],
    move: 'd3',
    before: { eval: { cp: 150 }, line: ['fxe5', 'Nh7', 'Nf3'] },
    after: { eval: { cp: 40 }, line: ['exf4'] },
    bookStatus: 'no-book-data',
    label: 'inaccuracy',
    templates: ['book.none', 'detect.defends', 'tactic.missed-capture', 'engine.prefers'],
    facts: [{ kind: 'missed-capture', piece: 'p', square: 'e5', undefended: true, captureSan: 'fxe5' }],
  },
]

/** The provenance kind each template family must carry. */
function expectedProvenance(s: Sentence): string[] {
  const family = s.templateId.split('.')[0]
  switch (family) {
    case 'book':
      return ['explorer']
    case 'detect':
    case 'reason':
      return ['detector']
    case 'tactic':
      return ['board-fact', 'engine']
    case 'engine':
    case 'status':
      return ['engine']
    case 'plan':
      return ['idea']
    default:
      return []
  }
}

function expectSentenceContract(s: Sentence): void {
  expect(TEMPLATE_IDS).toContain(s.templateId)
  expect(s.text).toBe(renderTemplate(s.templateId, s.inputs as never))
  expect(PROVENANCE_KINDS).toContain(s.provenance.kind)
  expect(expectedProvenance(s)).toContain(s.provenance.kind)
  expect(s.provenance.ref.length).toBeGreaterThan(0)
  if (s.templateId.startsWith('detect.')) expect(s.provenance.ref).toBe(s.templateId.slice('detect.'.length))
  for (const b of BANNED) expect(s.text).not.toContain(b)
}

function run(c: GoldenCase): { e: MoveExplanation; book: BookInfo; afterBoard: Chess } {
  const board = play(c.moves)
  const fenBefore = board.fen()
  const book = bookInfoFromReport(reportMove(fenBefore, c.move))!
  const afterBoard = new Chess(fenBefore)
  afterBoard.move(c.move)
  const e = explainMove({
    fenBefore,
    move: c.move,
    before: view(fenBefore, c.before.eval, c.before.line),
    after: view(afterBoard.fen(), c.after.eval, c.after.line),
    book,
    previous: c.previous,
  })
  return { e, book, afterBoard }
}

describe('golden explanations (T-207): Vienna, King\'s Indian and non-book moves', () => {
  it('has at least 20 cases covering book, engine-only and Inaccuracy-or-worse moves', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(20)
    expect(CASES.some((c) => c.label === 'book')).toBe(true)
    expect(CASES.some((c) => c.bookStatus !== 'in-book')).toBe(true)
    expect(CASES.filter((c) => BAD.has(c.label)).length).toBeGreaterThanOrEqual(4)
  })

  for (const c of CASES) {
    it(c.name, () => {
      const { e, book, afterBoard } = run(c)
      expect(book.status).toBe(c.bookStatus)
      c.check?.(afterBoard)
      expect(e.label).toBe(c.label)
      expect(e.sentences.map((s) => s.templateId)).toEqual(c.templates)
      for (const f of c.facts ?? []) expect(e.facts).toContainEqual(expect.objectContaining(f))
      for (const k of c.absent ?? []) expect(e.facts.map((f) => f.kind)).not.toContain(k)

      // Provenance on every sentence; text = the sentences joined.
      expect(e.text).toBe(e.sentences.map((s) => s.text).join(' '))
      for (const s of e.sentences) expectSentenceContract(s)
      if (e.engineDetails) expectSentenceContract(e.engineDetails)
      for (const b of BANNED) expect(e.text).not.toContain(b)

      // At most one alternative, with a short line; a longer PV only in engine details.
      const alts = e.sentences.filter((s) => s.templateId === 'engine.prefers') as Sentence<'engine.prefers'>[]
      expect(alts.length).toBeLessThanOrEqual(1)
      if (BAD.has(c.label)) {
        for (const a of alts) expect(a.inputs.line.length).toBeLessThanOrEqual(SHORT_LINE_MAX)
        if (c.before.line.length > SHORT_LINE_MAX && alts.length === 1) {
          expect(e.engineDetails?.templateId).toBe('engine.details')
          expect((e.engineDetails as Sentence<'engine.details'>).inputs.line).toEqual(c.before.line)
          expect(e.text).not.toContain(c.before.line.join(' '))
          expect(e.text).not.toContain(e.engineDetails!.text)
        } else {
          expect(e.engineDetails).toBeNull()
        }
      } else {
        expect(alts).toHaveLength(0)
        expect(e.engineDetails).toBeNull()
      }
    })
  }
})

describe('long engine line (Inaccuracy or worse)', () => {
  it('main text shows the alternative with its first 3 moves; the full 5-move line is only in engine details', () => {
    const c = CASES.find((x) => x.move === 'h6')!
    const { e } = run(c)
    expect(e.text).toContain('Engine prefers d6 (engine line: d6 Nf3 O-O).')
    expect(e.text).not.toContain('Be2')
    expect(e.engineDetails?.text).toBe('Engine line: d6 Nf3 O-O Be2 e5.')
    expect(e.engineDetails?.provenance.kind).toBe('engine')
  })

  it('composeExplanation shows at most one alternative even when given several', () => {
    const facts: Fact[] = [
      { kind: 'no-book-data' },
      { kind: 'no-pattern' },
      { kind: 'alternative', san: 'Nf3', line: ['Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4'] },
      { kind: 'alternative', san: 'd4', line: ['d4', 'exd4'] },
    ]
    const out = composeExplanation(facts)
    const alts = out.sentences.filter((s) => s.templateId === 'engine.prefers')
    expect(alts).toHaveLength(1)
    expect(alts[0].text).toBe('Engine prefers Nf3 (engine line: Nf3 Nc6 Bb5).')
    expect(out.text).not.toContain('d4')
    expect(out.engineDetails?.text).toBe('Engine line: Nf3 Nc6 Bb5 a6 Ba4.')
  })

  it('a line of exactly 3 moves stays in the main text and has no engine details', () => {
    const out = composeExplanation([{ kind: 'alternative', san: 'e4', line: ['e4', 'e5', 'Nf3'] }])
    expect(out.text).toBe('Engine prefers e4 (engine line: e4 e5 Nf3).')
    expect(out.engineDetails).toBeNull()
  })
})

describe('no detector fires', () => {
  it('the reason is one short template sentence that makes no positional claim', () => {
    const c = CASES.find((x) => x.name.startsWith('Vienna Max Lange 4...g6'))!
    const { e } = run(c)
    const reasons = e.sentences.filter((s) => s.provenance.kind === 'detector')
    expect(reasons).toHaveLength(1)
    const r = reasons[0]
    expect(r.templateId).toBe('reason.none')
    expect(r.provenance).toEqual({ kind: 'detector', ref: 'none' })
    expect(r.text).toBe('No simple board pattern found for this move.')
    expect(r.text.length).toBeLessThanOrEqual(60)
    expect(r.text.split(/[.!?]/).filter((x) => x.trim().length > 0)).toHaveLength(1)
    expect(r.text).not.toMatch(
      /\b(centre|center|develop|attack|defend|threat|weak|strong|good|bad|better|worse|plan|idea|control|space|initiative|king safety|structure)/i,
    )
  })

  it('reason.none is never combined with a detector sentence', () => {
    const out = composeExplanation([{ kind: 'develops', piece: 'n', square: 'f3' }, { kind: 'no-pattern' }])
    expect(out.sentences.map((s) => s.templateId)).toEqual(['detect.develops'])
  })
})

describe('coach tone (T-313): every detector and reason sentence of every golden position passes the coach-note lint and word rules', () => {
  for (const c of CASES) {
    it(c.name, () => {
      const { e } = run(c)
      const fenBefore = play(c.moves).fen()
      const ctx = {
        line: c.moves,
        fenBefore,
        san: c.move,
        before: view(fenBefore, c.before.eval, c.before.line),
        after: view(new Chess(fenBefore).move(c.move).after, c.after.eval, c.after.line),
      }
      const sentences = [
        ...e.facts.filter(isDetectorFact).map(detectorSentence),
        ...e.facts.filter(isReasonFact).map(reasonSentence),
      ]
      for (const s of e.sentences) if (isCoachToneTemplate(s.templateId)) expect(sentences.map((x) => x.text)).toContain(s.text)
      for (const s of sentences) expect(coachToneErrors(s, ctx), s.text).toEqual([])
    })
  }
})

// ---- source grep ------------------------------------------------------------

const SRC = fileURLToPath(new URL('../', import.meta.url))
const TEMPLATES_FILE = 'coach/templates.ts'

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p))
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) && !/\.spec\.(ts|tsx)$/.test(name)) out.push(p)
  }
  return out
}

/** String literals ('...', "...", `...`) in a source file, comments removed. */
function stringLiterals(code: string): string[] {
  const noComments = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')
  const out: string[] = []
  const re = /'((?:\\.|[^'\\\n])*)'|"((?:\\.|[^"\\\n])*)"|`((?:\\.|[^`\\])*)`/g
  for (const m of noComments.matchAll(re)) out.push(m[1] ?? m[2] ?? m[3] ?? '')
  return out
}

/**
 * Fixed text of every explanation template (the part that does not depend on
 * inputs). A string literal containing one of these outside templates.ts is
 * explanation text built elsewhere.
 */
const TEMPLATE_STEMS = [
  'Book move',
  'Out of book (book moves here',
  'No book data for this line.',
  'You give checkmate',
  'You give check',
  'You castle kingside',
  'You castle queenside',
  "You recapture your opponent's",
  "You capture your opponent's",
  'You capture a pawn en passant',
  "You threaten to take your opponent's",
  'Your pawn break hits',
  'You develop your',
  "You attack your opponent's",
  'You defend your',
  'You occupy the centre square',
  'You attack the centre',
  'You open the ',
  'No simple board pattern',
  ', which is mate.',
  'Your opponent has a mat',
  'You had a mat',
  'is open to capture, and your opponent takes it with',
  'and your opponent takes it with',
  'was the one guard of',
  'is pinned to your king, and your opponent plays',
  ', which threatens your',
  "which takes your opponent's",
  "Matches the engine's top move",
  'Engine prefers',
  'engine line:',
  'Reason for the lower evaluation',
  'The engine rates your position at',
  'Your opponent has a mate in one with',
  'Engine line:',
  'Not evaluated: the engine returned',
  'On plan: ',
  'Another common idea here',
  'Against the plan: ',
]

/**
 * Known UI strings that share wording with a template but are not move
 * explanations. Each entry is reviewed: the GamePage book-status line is a
 * panel header (data-testid="book-status"), not part of the explanation text.
 */
const ALLOWED: ReadonlyArray<{ file: string; literal: string }> = [{ file: 'board/GamePage.tsx', literal: 'No book data for this line' }]

describe('source grep (T-207 acceptance)', () => {
  const files = sourceFiles(SRC)

  it('finds the source files and the template module', () => {
    expect(files.length).toBeGreaterThan(5)
    expect(files.map((f) => relative(SRC, f))).toContain(TEMPLATES_FILE)
  })

  it('the template stems match the rendered templates (stems are not stale)', () => {
    const rendered = [
      renderTemplate('book.in', { name: 'X' }),
      renderTemplate('book.left', { bookMoves: ['e4'] }),
      renderTemplate('book.none', {}),
      renderTemplate('detect.checkmate', {}),
      renderTemplate('detect.check', {}),
      renderTemplate('detect.castles', { side: 'kingside' }),
      renderTemplate('detect.castles', { side: 'queenside' }),
      renderTemplate('detect.recaptures', { piece: 'p', square: 'e5' }),
      renderTemplate('detect.captures', { piece: 'p', square: 'e5', enPassant: false }),
      renderTemplate('detect.captures', { piece: 'p', square: 'e6', enPassant: true }),
      renderTemplate('detect.threat', { piece: 'p', square: 'e5', undefended: true, captureSan: 'fxe5' }),
      renderTemplate('detect.pawn-break', { targets: ['e5'] }),
      renderTemplate('detect.develops', { piece: 'n', square: 'c3' }),
      renderTemplate('detect.defends', { targets: [{ piece: 'p', square: 'e5' }] }),
      renderTemplate('detect.attacks', { targets: [{ piece: 'p', square: 'e5', undefended: false }] }),
      renderTemplate('detect.centre', { occupies: 'e4', attacks: [] }),
      renderTemplate('detect.centre', { occupies: null, attacks: ['d5'] }),
      renderTemplate('detect.opens-line', { lines: [{ piece: 'b', square: 'f1', line: 'diagonal' }] }),
      renderTemplate('reason.none', {}),
      renderTemplate('tactic.allows-mate', { moves: 1, mateMove: 'Qh4#' }),
      renderTemplate('tactic.allows-mate', { moves: 2, mateMove: null, firstMove: 'Bxf7+' }),
      renderTemplate('tactic.misses-mate', { moves: 1, firstMove: 'Qxf7#' }),
      renderTemplate('tactic.hanging', { piece: 'b', square: 'a6', undefended: true, captureSan: 'bxa6' }),
      renderTemplate('tactic.hanging', { piece: 'q', square: 'a6', undefended: false, captureSan: 'bxa6', by: 'p' }),
      renderTemplate('tactic.only-defender', { piece: 'n', from: 'f3', square: 'h4', target: null, captureSan: 'Qh4' }),
      renderTemplate('tactic.pinned-defender', { piece: 'n', from: 'c6', square: 'e5', target: 'p', captureSan: 'Nxe5' }),
      renderTemplate('tactic.capture-threat', { reply: 'Nc6+', targets: [{ piece: 'q', square: 'd8' }] }),
      renderTemplate('tactic.missed-capture', { piece: 'b', square: 'a6', undefended: true, captureSan: 'bxa6' }),
      renderTemplate('engine.top', {}),
      renderTemplate('engine.prefers', { san: 'e4', line: ['e4', 'e5'] }),
      renderTemplate('tactic.allows-mate', { moves: 1, mateMove: 'Qh4#', engineReply: false }),
      renderTemplate('status.reason-unknown', {}),
      renderTemplate('engine.no-tactic', { swing: { before: { cp: 40 }, after: { cp: -110 } } }),
      renderTemplate('engine.details', { line: ['e4', 'e5', 'Nf3', 'Nc6'] }),
      renderTemplate('status.not-evaluated', {}),
      renderTemplate('plan.on', { plan: 'X.' }),
      renderTemplate('plan.neutral', { side: 'black', moves: ['f5'], plan: 'X.' }),
      renderTemplate('plan.against', { plan: 'X.', note: null }),
    ].join('\n')
    for (const stem of TEMPLATE_STEMS) expect(rendered).toContain(stem)
  })

  it('explanation strings are built only in src/coach/templates.ts', () => {
    const offenders: string[] = []
    for (const f of files) {
      const rel = relative(SRC, f).split('\\').join('/')
      if (rel === TEMPLATES_FILE) continue
      for (const lit of stringLiterals(readFileSync(f, 'utf8'))) {
        if (ALLOWED.some((a) => a.file === rel && a.literal === lit)) continue
        for (const stem of TEMPLATE_STEMS) if (lit.includes(stem)) offenders.push(`${rel}: ${JSON.stringify(lit)} (${stem})`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('the grep would catch a template string built elsewhere (self-check)', () => {
    const fake = "const t = `Engine prefers ${san}.` // built outside templates\nconst u = 'Develops the knight to c3.'"
    const lits = stringLiterals(fake)
    expect(lits.some((l) => l.includes('Engine prefers'))).toBe(true)
    expect(lits.some((l) => l.includes('Develops the'))).toBe(true)
  })

  it('banned boilerplate appears nowhere in src (tests excluded)', () => {
    const offenders: string[] = []
    for (const f of files) {
      const text = readFileSync(f, 'utf8')
      for (const b of BANNED) if (text.includes(b)) offenders.push(`${relative(SRC, f)}: ${b}`)
    }
    expect(offenders).toEqual([])
  })
})
