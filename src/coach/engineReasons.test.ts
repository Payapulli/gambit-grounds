import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import type { EngineView, Eval, MoveClass } from './classify'
import { coachToneErrors } from './coachToneLint'
import type { PreviousMove } from './detectors'
import { mateAlongLine } from './engineReasons'
import { explainMove, REASON_KINDS } from './explain'
import { cardSlots } from '../board/feedbackView'
import { COACH_TONE_TEMPLATES, DATA_TEMPLATES, TEMPLATE_IDS } from './templates'

/*
 * T-313: engine-and-detector-grounded reasons and the coach-tone fallback.
 *
 * Positions: SAN moves played from the start position with chess.js (legal by
 * construction; every FEN and move is re-checked by chess.js below).
 * ENGINE DATA ARE FIXTURES: every eval, best move and engine line here is
 * fixed test data, NOT Stockfish output and not a chess claim. Each line is
 * checked to be legal by `view()`. The board facts behind each expected
 * reason (undefended pieces, defenders, pins, threats, mates) are computed by
 * chess.js and the detectors in the code under test, and re-checked here with
 * plain chess.js calls where they are not obvious from the moves.
 */

const OFF = { status: 'no-book-data' as const, name: null, bookMoves: [] }

function play(moves: readonly string[]): string {
  const c = new Chess()
  for (const s of moves) c.move(s) // throws on an illegal move
  return c.fen()
}

/** FIXTURE engine view; the line must be legal from `fen`. */
function view(fen: string, evalue: Eval, line: readonly string[]): EngineView {
  const c = new Chess(fen)
  const moves = line.map((san) => c.move(san))
  return { eval: evalue, bestMove: moves[0] ? { uci: moves[0].lan, san: moves[0].san } : null, pv: moves.map((m) => m.san) }
}

interface Case {
  name: string
  moves: string[]
  move: string
  /** FIXTURE engine data (White's view). */
  before: { eval: Eval; line: string[] }
  after: { eval: Eval; line: string[] }
  previous?: PreviousMove
  label: MoveClass
  /** The ONE reason sentence on the card, or null ('no reason'). */
  reason: string | null
  /** Extra chess.js check of the board fact behind the reason. */
  check?: (before: Chess, after: Chess) => void
}

const MISTAKES: Case[] = [
  {
    name: '1.e4 e5 2.Ba6: the bishop is left hanging (reply bxa6)',
    moves: ['e4', 'e5'],
    move: 'Ba6',
    before: { eval: { cp: 30 }, line: ['Nf3', 'Nc6'] },
    after: { eval: { cp: -300 }, line: ['bxa6', 'Nf3'] },
    label: 'blunder',
    reason: 'Your bishop on a6 is undefended, and your opponent takes it with bxa6.',
    check: (_b, a) => expect(a.attackers('a6', 'w')).toEqual([]),
  },
  {
    name: '1.e4 e5 2.Qh5 Nc6 3.Qxe5+: the queen is left hanging (reply Nxe5)',
    moves: ['e4', 'e5', 'Qh5', 'Nc6'],
    move: 'Qxe5+',
    before: { eval: { cp: -30 }, line: ['Bc4', 'g6'] },
    after: { eval: { cp: -800 }, line: ['Nxe5', 'Nc3'] },
    label: 'blunder',
    reason: 'Your queen on e5 is undefended, and your opponent takes it with Nxe5.',
    check: (_b, a) => expect(a.attackers('e5', 'w')).toEqual([]),
  },
  {
    name: '1.f3 e5 2.g4: allows mate in one (Qh4#)',
    moves: ['f3', 'e5'],
    move: 'g4',
    before: { eval: { cp: -50 }, line: ['Nc3', 'Nc6'] },
    after: { eval: { mate: -1 }, line: ['Qh4#'] },
    label: 'blunder',
    reason: 'After your move, your opponent has mate in one with Qh4#.',
    check: (_b, a) => {
      a.move('Qh4#')
      expect(a.isCheckmate()).toBe(true)
    },
  },
  {
    name: '1.e4 e5 2.Qh5 Nc6 3.Bc4 Nf6 4.d3: misses mate in one (Qxf7#); the mate comes before the hanging queen',
    moves: ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6'],
    move: 'd3',
    before: { eval: { mate: 1 }, line: ['Qxf7#'] },
    after: { eval: { cp: -600 }, line: ['Nxh5', 'Nf3'] },
    label: 'blunder',
    reason: 'Before your move, you had mate in one with Qxf7#.',
  },
  {
    name: '1.e4 e5 2.Ba6 Nf6: Black misses bxa6 against the undefended bishop',
    moves: ['e4', 'e5', 'Ba6'],
    move: 'Nf6',
    before: { eval: { cp: -300 }, line: ['bxa6', 'Nf3'] },
    after: { eval: { cp: 0 }, line: ['Bxb7', 'Bxb7'] },
    label: 'blunder',
    reason: 'Before your move, you had bxa6, taking the undefended bishop on a6.',
  },
  {
    name: '1.e4 e5 2.Nf3 Nc6 3.d3 Nb4: the knight was the only defender of e5',
    moves: ['e4', 'e5', 'Nf3', 'Nc6', 'd3'],
    move: 'Nb4',
    before: { eval: { cp: 20 }, line: ['Nf6', 'Be2'] },
    after: { eval: { cp: 150 }, line: ['Nxe5', 'Nf6'] },
    label: 'mistake',
    reason: 'Your knight on c6 was the one defender of your pawn on e5, and after Nb4 your opponent plays Nxe5.',
    check: (b, a) => {
      expect(b.attackers('e5', 'b')).toEqual(['c6'])
      expect(a.attackers('e5', 'b')).toEqual([])
    },
  },
  {
    name: '1.e4 e5 2.Nf3 Nc6 3.Bb5 d5: the only defender of e5 (Nc6) is now pinned by Bb5',
    moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'],
    move: 'd5',
    before: { eval: { cp: 30 }, line: ['a6', 'Ba4'] },
    after: { eval: { cp: 150 }, line: ['Nxe5', 'Bd7'] },
    label: 'mistake',
    reason: 'Your knight on c6 is the one defender of your pawn on e5, and the bishop on b5 pins it to your king.',
    check: (_b, a) => {
      expect(a.attackers('e5', 'b')).toEqual(['c6'])
      expect(a.get('d7')).toBeFalsy() // b5-c6-d7-e8 is open: the pin is absolute
      a.move('Nxe5')
      expect(a.moves({ square: 'c6' })).toEqual([]) // the pinned knight cannot take back
    },
  },
  {
    name: '1.e4 e5 2.Nf3 Nc6 3.Bc4 Nd4 4.Nxe5: allows Qg5, which newly hits the knight on e5',
    moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nd4'],
    move: 'Nxe5',
    before: { eval: { cp: 20 }, line: ['Nxd4', 'exd4'] },
    after: { eval: { cp: -250 }, line: ['Qg5', 'Nxf7'] },
    label: 'blunder',
    reason: 'After your move, your opponent plays Qg5, and the queen hits your knight on e5.',
    check: (_b, a) => {
      a.move('Qg5')
      expect(a.attackers('e5', 'b')).toContain('g5')
      expect(a.attackers('e5', 'w')).toEqual([])
    },
  },
  // ---- negative cases: no detector confirms a reason, so no reason sentence --------------
  {
    name: '1.e4 e5 2.Qh5 (reply Nc6): no reason',
    moves: ['e4', 'e5'],
    move: 'Qh5',
    before: { eval: { cp: 30 }, line: ['Nf3', 'Nc6'] },
    after: { eval: { cp: -40 }, line: ['Nc6', 'Bc4'] },
    label: 'inaccuracy',
    reason: null,
  },
  {
    name: '1.d4 d5 2.c4 Nf6 3.f3 (reply e5): no reason',
    moves: ['d4', 'd5', 'c4', 'Nf6'],
    move: 'f3',
    before: { eval: { cp: 54 }, line: ['Nc3', 'e6'] },
    after: { eval: { cp: -68 }, line: ['e5', 'dxe5'] },
    label: 'mistake',
    reason: null,
  },
  {
    name: '1.d4 Nf6 2.Bg5 d5 3.Bxf6: a trade, not a hanging piece: no reason',
    moves: ['d4', 'Nf6', 'Bg5', 'd5'],
    move: 'Bxf6',
    before: { eval: { cp: 20 }, line: ['e3', 'e6'] },
    after: { eval: { cp: -60 }, line: ['gxf6', 'e3'] },
    label: 'inaccuracy',
    reason: null,
  },
  {
    name: '3...g6 with an engine mate score but no mating line: no reason',
    moves: ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4'],
    move: 'g6',
    before: { eval: { cp: 0 }, line: ['Qe7', 'Nf3'] },
    after: { eval: { mate: 3 }, line: ['Qf3', 'Nf6'] },
    label: 'blunder',
    reason: null,
  },
  {
    name: "1.e4 rated lower but it is the engine's best move: no reason",
    moves: [],
    move: 'e4',
    before: { eval: { cp: 30 }, line: ['e4', 'e5'] },
    after: { eval: { cp: -40 }, line: ['e5', 'Nf3'] },
    label: 'inaccuracy',
    reason: null,
  },
  {
    name: '1.e4 e5 2.Nf3 Nc6: the e5 pawn is defended, the reply Nxe5 is no hanging piece: no reason',
    moves: ['e4', 'e5', 'Nf3'],
    move: 'Nc6',
    before: { eval: { cp: -30 }, line: ['Nf6', 'Nc3'] },
    after: { eval: { cp: 60 }, line: ['Nxe5', 'Nxe5'] },
    label: 'inaccuracy',
    reason: null,
  },
]

/** Good and book-like moves: the coach-tone fallback sentences (what the move does). FIXTURE engine data. */
const FALLBACK: Case[] = [
  { name: '2.Nf3 develops (top move)', moves: ['e4', 'e5'], move: 'Nf3', before: { eval: { cp: 30 }, line: ['Nf3', 'Nc6'] }, after: { eval: { cp: 30 }, line: ['Nc6', 'Bb5'] }, label: 'good', reason: null },
  { name: '4.O-O castles', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'], move: 'O-O', before: { eval: { cp: 30 }, line: ['O-O', 'Nf6'] }, after: { eval: { cp: 30 }, line: ['Nf6', 'd3'] }, label: 'good', reason: null },
  { name: '2.exd5 captures', moves: ['e4', 'd5'], move: 'exd5', before: { eval: { cp: 30 }, line: ['exd5', 'Qxd5'] }, after: { eval: { cp: 30 }, line: ['Qxd5', 'Nc3'] }, label: 'good', reason: null },
  { name: '2...Qxd5 recaptures', moves: ['e4', 'd5', 'exd5'], move: 'Qxd5', previous: { to: 'd5', captured: 'p' }, before: { eval: { cp: 30 }, line: ['Qxd5', 'Nc3'] }, after: { eval: { cp: 30 }, line: ['Nc3', 'Qa5'] }, label: 'good', reason: null },
  { name: '3.Bb5+ gives check', moves: ['e4', 'e5', 'Nf3', 'd6'], move: 'Bb5+', before: { eval: { cp: 40 }, line: ['d4', 'Nf6'] }, after: { eval: { cp: 40 }, line: ['c6', 'Ba4'] }, label: 'good', reason: null },
  { name: '3...Qh4# gives checkmate', moves: ['f3', 'e5', 'g4'], move: 'Qh4#', before: { eval: { mate: -1 }, line: ['Qh4#'] }, after: { eval: { mated: 'w' }, line: [] }, label: 'good', reason: null },
  { name: '3.c4 pawn break against d5', moves: ['d4', 'd5', 'Nf3', 'Nf6'], move: 'c4', before: { eval: { cp: 30 }, line: ['c4', 'e6'] }, after: { eval: { cp: 30 }, line: ['e6', 'Nc3'] }, label: 'good', reason: null },
  { name: '4...Ng4 attacks f2', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'd3'], move: 'Ng4', before: { eval: { cp: -30 }, line: ['Be7', 'O-O'] }, after: { eval: { cp: -10 }, line: ['O-O', 'Be7'] }, label: 'good', reason: null },
  { name: '2...Qe7 defends e5', moves: ['e4', 'e5', 'Nf3'], move: 'Qe7', before: { eval: { cp: -30 }, line: ['Nc6', 'Bb5'] }, after: { eval: { cp: -45 }, line: ['Nc3', 'c6'] }, label: 'good', reason: null },
  { name: '2.d4 occupies the centre', moves: ['Nf3', 'Nf6'], move: 'd4', before: { eval: { cp: 20 }, line: ['d4', 'd5'] }, after: { eval: { cp: 20 }, line: ['d5', 'c4'] }, label: 'good', reason: null },
  { name: '3.b3 opens the diagonal for the c1 bishop', moves: ['e4', 'e5', 'Nf3', 'Nc6'], move: 'b3', before: { eval: { cp: 30 }, line: ['Bb5', 'a6'] }, after: { eval: { cp: 10 }, line: ['Nf6', 'Bb2'] }, label: 'good', reason: null },
  { name: '3.f4 threatens fxe5', moves: ['e4', 'e5', 'Nc3', 'Nf6'], move: 'f4', before: { eval: { cp: 20 }, line: ['Nf3', 'Nc6'] }, after: { eval: { cp: 0 }, line: ['d5', 'fxe5'] }, label: 'good', reason: null },
  { name: '3.exd6 en passant', moves: ['e4', 'Nf6', 'e5', 'd5'], move: 'exd6', before: { eval: { cp: 40 }, line: ['exd6', 'Qxd6'] }, after: { eval: { cp: 40 }, line: ['Qxd6', 'd4'] }, label: 'good', reason: null },
]

function run(c: Case) {
  const fenBefore = play(c.moves)
  const before = view(fenBefore, c.before.eval, c.before.line)
  const board = new Chess(fenBefore)
  const fenAfter = board.move(c.move).after // throws on an illegal move
  const after = view(fenAfter, c.after.eval, c.after.line)
  const e = explainMove({ fenBefore, move: c.move, before, after, book: OFF, previous: c.previous })
  return { fenBefore, fenAfter, before, after, e }
}

describe('T-313: one engine-and-detector-grounded reason per inaccuracy or worse (fixture engine lines)', () => {
  it('has at least 8 mistake positions, including negative cases', () => {
    expect(MISTAKES.length).toBeGreaterThanOrEqual(8)
    expect(MISTAKES.filter((c) => c.reason === null).length).toBeGreaterThanOrEqual(3)
  })

  for (const c of MISTAKES) {
    it(c.name, () => {
      const { fenBefore, fenAfter, e } = run(c)
      // FEN and move verified with chess.js.
      expect(() => new Chess(fenBefore)).not.toThrow()
      expect(new Chess(fenBefore).moves()).toContain(e.playedSan)
      c.check?.(new Chess(fenBefore), new Chess(fenAfter))
      expect(e.label).toBe(c.label)

      const reasons = e.sentences.filter((s) => s.templateId.startsWith('tactic.'))
      expect(reasons.length).toBeLessThanOrEqual(1)
      const slots = cardSlots(e.sentences)
      // An inaccuracy or worse always shows the eval swing.
      expect(slots.swing?.templateId).toBe('engine.swing')
      if (c.reason === null) {
        expect(reasons).toEqual([])
        expect(slots.reason).toBeNull()
        expect(e.facts.some((f) => REASON_KINDS.has(f.kind))).toBe(false)
      } else {
        expect(reasons.map((s) => s.text)).toEqual([c.reason])
        expect(slots.reason?.text).toBe(c.reason)
      }
      const playedIsBest = c.before.line[0] === e.playedSan
      if (playedIsBest) expect(slots.alternative).toBeNull()
      else expect(slots.alternative?.text.startsWith(`The engine's move here is ${c.before.line[0]}`)).toBe(true)
    })
  }

  it('mateAlongLine counts the moves of the side to move and needs a real checkmate', () => {
    expect(mateAlongLine(play(['f3', 'e5', 'g4']), ['Qh4#'])).toBe(1)
    expect(mateAlongLine(play(['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'g6']), ['Qf3', 'a6', 'a3', 'a5', 'Qxf7#'])).toBe(3)
    expect(mateAlongLine(play(['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'g6']), ['Qf3', 'Nf6'])).toBeNull()
    expect(mateAlongLine(play(['f3', 'e5']), ['g4', 'Qh4#'])).toBeNull() // the other side mates
  })
})

describe('T-313: every coach-tone sentence passes the coach-note lint and word rules', () => {
  it('every template is classified as coach tone or as a data/status line', () => {
    const tone = Object.keys(COACH_TONE_TEMPLATES)
    for (const id of TEMPLATE_IDS) expect(tone.includes(id) !== DATA_TEMPLATES.includes(id)).toBe(true)
  })

  const ALL = [...MISTAKES, ...FALLBACK]
  it('covers at least 20 new positions and every coach-tone template', () => {
    expect(ALL.length).toBeGreaterThanOrEqual(20)
    const seen = new Set(ALL.flatMap((c) => run(c).e.sentences.map((s) => s.templateId)))
    const missing = Object.keys(COACH_TONE_TEMPLATES).filter((id) => !seen.has(id as never))
    expect(missing).toEqual([])
  })

  for (const c of ALL) {
    it(`lint: ${c.name}`, () => {
      const { fenBefore, before, after, e } = run(c)
      const results = coachToneErrors({ fenBefore, move: c.move, before, after }, e)
      expect(results.length).toBeGreaterThan(0)
      for (const r of results) expect({ text: r.text, errors: r.errors }).toEqual({ text: r.text, errors: [] })
    })
  }

  it('the lint does catch a coach-tone sentence that names a piece that is not there (self-check)', () => {
    const c = MISTAKES[0]
    const { fenBefore, before, after, e } = run(c)
    const bad = e.sentences.map((s) => (s.templateId === 'tactic.hanging' ? { ...s, text: s.text.replace('a6', 'a5') } : s))
    const errs = coachToneErrors({ fenBefore, move: c.move, before, after }, { sentences: bad }).flatMap((r) => r.errors)
    expect(errs.length).toBeGreaterThan(0)
  })
})
