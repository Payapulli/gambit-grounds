import { Chess } from 'chess.js'
import type { Square } from 'chess.js'
import { describe, expect, it } from 'vitest'
import type { BookInfo, EngineView, Eval, MoveClass } from './classify'
import { controllers, hangingPieces, pins } from './coachDetectors'
import { coachToneErrors, isCoachToneTemplate, type ToneContext } from './coachTone'
import type { PreviousMove } from './detectors'
import { detectorSentence, explainMove, isDetectorFact, isReasonFact, reasonSentence } from './explain'
import { lineEndsInMate, reasonFacts, REASON_ORDER, type ReasonKind } from './mistakeReasons'
import { TEMPLATE_IDS, type Sentence } from './templates'

/*
 * T-313: board-confirmed mistake reasons and the coach-tone lint.
 *
 * Positions are real opening lines played from the start position with
 * chess.js (legal by construction); each case states its FEN-before in a
 * test. Engine evaluations and lines are TEST DATA (not recorded Stockfish
 * output), chosen far from the classification thresholds and consistent with
 * the material on the board; every engine line is checked to be legal by
 * view(). Board facts behind each expected reason (the piece really hangs,
 * the guard really is the only one, the line really ends in mate, ...) are
 * re-checked with chess.js / the T-305 detectors inside the case.
 */

const OFF: BookInfo = { status: 'no-book-data', name: null, bookMoves: [] }
const BAD: ReadonlySet<MoveClass> = new Set(['inaccuracy', 'mistake', 'blunder'])

function play(moves: readonly string[]): Chess {
  const c = new Chess()
  for (const m of moves) c.move(m)
  return c
}

function view(fen: string, evalue: Eval, line: readonly string[] = []): EngineView {
  const c = new Chess(fen)
  const moves = line.map((san) => c.move(san))
  return { eval: evalue, bestMove: moves[0] ? { uci: moves[0].lan, san: moves[0].san } : null, pv: moves.map((m) => m.san) }
}

interface Case {
  name: string
  moves: string[]
  move: string
  before: { eval: Eval; line: string[] }
  after: { eval: Eval; line: string[] }
  previous?: PreviousMove
  /** Expected label (engine classification of the test-data evals; unchanged by T-313). Absent: not checked. */
  label?: MoveClass
  /** The ONE reason sentence shown (null: no reason; the card shows only the swing and the better move). */
  reason?: string | null
  /** Board preconditions checked with chess.js / the T-305 detectors. */
  check?: (before: Chess, after: Chess) => void
}

function context(c: Case): ToneContext & { board: Chess } {
  const board = play(c.moves)
  const fenBefore = board.fen()
  const fenAfter = new Chess(fenBefore).move(c.move).after
  return {
    board,
    line: c.moves,
    fenBefore,
    san: c.move,
    before: view(fenBefore, c.before.eval, c.before.line),
    after: view(fenAfter, c.after.eval, c.after.line),
  }
}

function explain(c: Case) {
  const ctx = context(c)
  return { ctx, e: explainMove({ fenBefore: ctx.fenBefore, move: c.move, before: ctx.before, after: ctx.after, book: OFF, previous: c.previous }) }
}

const LEGAL = ['e4', 'e5', 'Nf3', 'd6', 'Bc4', 'Bg4', 'Nc3', 'g6', 'Nxe5']
const CARO = ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Nd7', 'Qe2']
const FISHING = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'Nf6', 'O-O', 'Ng4', 'h3', 'h5', 'hxg4', 'hxg4']
const ELEPHANT = ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Nbd7', 'cxd5', 'exd5']
const NOAH = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'd6', 'd4', 'b5', 'Bb3', 'Nxd4', 'Nxd4', 'exd4']
const FORK_TRICK = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Nc3', 'Nxe4', 'Nxe4', 'd5']

/** Real mistake positions: FEN (from the moves), move, expected reason or no reason. */
const MISTAKES: Case[] = [
  {
    name: "Legal's trap: 5...Bxd1?? allows mate in two (6.Bxf7+ Ke7 7.Nd5#)",
    moves: LEGAL,
    move: 'Bxd1',
    before: { eval: { cp: 250 }, line: ['dxe5', 'Qxg4'] },
    after: { eval: { mate: 2 }, line: ['Bxf7+', 'Ke7', 'Nd5#'] },
    label: 'blunder',
    reason: 'Your opponent has a mate in two with Bxf7+.',
    check: (_b, a) => {
      expect(lineEndsInMate(a.fen(), ['Bxf7+', 'Ke7', 'Nd5#'], 3)).toBe(true)
      expect(new Chess(a.fen()).move('Bxf7+').san).toBe('Bxf7+')
      const c = new Chess(a.fen())
      c.move('Bxf7+')
      expect(c.moves()).toEqual(['Ke7']) // the only reply
    },
  },
  {
    name: "Legal's trap: 6.Kxd1?? takes the queen back and misses mate in two",
    moves: [...LEGAL, 'Bxd1'],
    move: 'Kxd1',
    before: { eval: { mate: 2 }, line: ['Bxf7+', 'Ke7', 'Nd5#'] },
    after: { eval: { cp: -400 }, line: ['dxe5'] },
    label: 'blunder',
    reason: 'You had a mate in two with Bxf7+.',
    check: (b) => expect(lineEndsInMate(b.fen(), ['Bxf7+', 'Ke7', 'Nd5#'], 3)).toBe(true),
  },
  {
    name: 'Caro-Kann: 5...Ngf6?? allows the smothered mate 6.Nd6#',
    moves: CARO,
    move: 'Ngf6',
    before: { eval: { cp: 30 }, line: ['Ndf6'] },
    after: { eval: { mate: 1 }, line: ['Nd6#'] },
    label: 'blunder',
    reason: 'Your opponent answers with Nd6#, which is mate.',
    check: (_b, a) => expect(new Chess(a.fen()).move('Nd6#').san).toBe('Nd6#'),
  },
  {
    name: 'Caro-Kann: 6.Nf3 (instead of 6.Nd6#) misses mate in one',
    moves: [...CARO, 'Ngf6'],
    move: 'Nf3',
    before: { eval: { mate: 1 }, line: ['Nd6#'] },
    after: { eval: { cp: 0 }, line: ['Nxe4'] },
    label: 'blunder',
    reason: 'You had a mate in one with Nd6#.',
    check: (b) => expect(lineEndsInMate(b.fen(), ['Nd6#'], 1)).toBe(true),
  },
  {
    name: '1.e4 e5 2.Qh5 Nc6 3.Qxe5+?? leaves the queen to the knight',
    moves: ['e4', 'e5', 'Qh5', 'Nc6'],
    move: 'Qxe5+',
    before: { eval: { cp: 30 }, line: ['Bc4'] },
    after: { eval: { cp: -800 }, line: ['Nxe5'] },
    label: 'blunder',
    reason: 'Your queen on e5 is open to capture, and your opponent takes it with Nxe5.',
    check: (_b, a) => {
      expect(a.attackers('e5', 'w')).toEqual([])
      expect(hangingPieces(a.fen(), 'w').map((h) => h.square)).toContain('e5')
    },
  },
  {
    name: '3...Be7?? blocks the check and misses 3...Nxe5 winning the queen',
    moves: ['e4', 'e5', 'Qh5', 'Nc6', 'Qxe5+'],
    move: 'Be7',
    before: { eval: { cp: -800 }, line: ['Nxe5'] },
    after: { eval: { cp: 100 }, line: ['Nf3'] },
    label: 'blunder',
    reason: "You had Nxe5, which takes your opponent's queen on e5.",
    check: (b) => expect(hangingPieces(b.fen(), 'w')).toContainEqual(expect.objectContaining({ piece: 'q', square: 'e5' })),
  },
  {
    name: 'Petrov: 4...Nf6?? allows the discovered check 5.Nc6+ against the queen on d8',
    moves: ['e4', 'e5', 'Nf3', 'Nf6', 'Nxe5', 'Nxe4', 'Qe2'],
    move: 'Nf6',
    before: { eval: { cp: 50 }, line: ['Qe7'] },
    after: { eval: { cp: 900 }, line: ['Nc6+', 'Be7', 'Nxd8'] },
    label: 'blunder',
    reason: 'Your opponent answers with Nc6+, which threatens your queen on d8.',
    check: (_b, a) => {
      const c = new Chess(a.fen())
      c.move('Nc6+')
      expect(c.inCheck()).toBe(true)
      expect(c.attackers('e8', 'w')).toEqual(['e2']) // discovered check by the queen
      expect(c.attackers('d8', 'w')).toContain('c6')
    },
  },
  {
    name: 'Fishing pole: 7.Nxe5? moves the one guard of h4 away, 7...Qh4',
    moves: FISHING,
    move: 'Nxe5',
    before: { eval: { cp: 150 }, line: ['Nh2'] },
    after: { eval: { cp: -300 }, line: ['Qh4'] },
    label: 'blunder',
    reason: 'Your knight on f3 was the one guard of h4, and your opponent plays Qh4.',
    check: (b, a) => {
      expect(controllers(b.fen(), 'h4', 'w')).toEqual(['f3'])
      expect(controllers(a.fen(), 'h4', 'w')).toEqual([])
    },
  },
  {
    name: 'Ruy Lopez: 3...d5?! leaves e5 guarded only by the pinned knight on c6',
    moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'],
    move: 'd5',
    before: { eval: { cp: 30 }, line: ['a6'] },
    after: { eval: { cp: 150 }, line: ['Nxe5'] },
    label: 'mistake',
    reason: 'Your knight on c6, the one guard of your pawn on e5, is pinned to your king, and your opponent plays Nxe5.',
    check: (_b, a) => {
      expect(controllers(a.fen(), 'e5', 'b')).toEqual(['c6'])
      expect(pins(a.fen())).toContainEqual(expect.objectContaining({ pinned: { piece: 'n', square: 'c6' }, absolute: true }))
      const c = new Chess(a.fen())
      c.move('Nxe5')
      expect(c.moves({ square: 'c6' as Square, verbose: true }).some((m) => m.to === 'e5')).toBe(false)
    },
  },
  {
    name: 'Two Knights fork trick: 6.d3? leaves the bishop on c4 to the d5 pawn',
    moves: FORK_TRICK,
    move: 'd3',
    before: { eval: { cp: 0 }, line: ['Bd3'] },
    after: { eval: { cp: -300 }, line: ['dxc4'] },
    label: 'blunder',
    reason: 'Your bishop on c4 is attacked by a pawn, and your opponent takes it with dxc4.',
    check: (_b, a) => {
      expect(a.attackers('c4', 'w')).toEqual(['d3']) // defended, but by a pawn
      expect(a.attackers('c4', 'b')).toEqual(['d5'])
    },
  },
  {
    name: 'Elephant trap: 6.Nxd5?? (the f6 knight is not really pinned): the knight on d5 has no guard',
    moves: ELEPHANT,
    move: 'Nxd5',
    before: { eval: { cp: 40 }, line: ['e3'] },
    after: { eval: { cp: -500 }, line: ['Nxd5', 'Bxd8', 'Bb4+'] },
    label: 'blunder',
    reason: 'Your knight on d5 is open to capture, and your opponent takes it with Nxd5.',
    check: (_b, a) => expect(a.attackers('d5', 'w')).toEqual([]),
  },
  // ---- negative cases: engine-classified bad, no detector confirms a reason -------
  {
    name: "Noah's Ark: 8.Qxd4?? (the bishop on b3 is trapped later): no board-confirmed reason",
    moves: NOAH,
    move: 'Qxd4',
    before: { eval: { cp: 0 }, line: ['c3'] },
    after: { eval: { cp: -400 }, line: ['c5', 'Qd5', 'Be6', 'Qc6+', 'Bd7', 'Qd5', 'c4'] },
    label: 'blunder',
    reason: null,
  },
  {
    name: 'Two Knights: 5...Nxd5?! allows the Fried Liver ideas: no board-confirmed reason',
    moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Ng5', 'd5', 'exd5'],
    move: 'Nxd5',
    before: { eval: { cp: 30 }, line: ['Na5'] },
    after: { eval: { cp: 150 }, line: ['d4'] },
    label: 'mistake',
    reason: null,
  },
  {
    name: '1.e4 e5 2.Na3?! (a rim knight): no board-confirmed reason',
    moves: ['e4', 'e5'],
    move: 'Na3',
    before: { eval: { cp: 30 }, line: ['Nf3'] },
    after: { eval: { cp: -40 }, line: ['Nf6'] },
    label: 'inaccuracy',
    reason: null,
  },
  {
    name: '1.f3 e5 2.Kf2?! (the king walks out): no board-confirmed reason',
    moves: ['f3', 'e5'],
    move: 'Kf2',
    before: { eval: { cp: -50 }, line: ['e4'] },
    after: { eval: { cp: -150 }, line: ['d5'] },
    label: 'inaccuracy',
    reason: null,
  },
]

/** More positions (good moves) so every detector template is linted. */
const EXTRA: Case[] = [
  { name: 'French: 3.exd6 en passant', moves: ['e4', 'e6', 'e5', 'd5'], move: 'exd6', before: { eval: { cp: 30 }, line: ['exd6'] }, after: { eval: { cp: 30 }, line: [] } },
  { name: 'Philidor: 3.Bb5+ check', moves: ['e4', 'e5', 'Nf3', 'd6'], move: 'Bb5+', before: { eval: { cp: 30 }, line: [] }, after: { eval: { cp: 30 }, line: [] } },
  { name: 'Italian: 4.O-O castles', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'], move: 'O-O', before: { eval: { cp: 30 }, line: [] }, after: { eval: { cp: 30 }, line: [] } },
  {
    name: 'Scandinavian: 2...Qxd5 recaptures',
    moves: ['e4', 'd5', 'exd5'],
    move: 'Qxd5',
    previous: { to: 'd5', captured: 'p' },
    before: { eval: { cp: 40 }, line: [] },
    after: { eval: { cp: 40 }, line: [] },
  },
  { name: '1.g3 opens the long diagonal', moves: [], move: 'g3', before: { eval: { cp: 20 }, line: [] }, after: { eval: { cp: 20 }, line: [] } },
  { name: '2...Nc6 defends e5', moves: ['e4', 'e5', 'Nf3'], move: 'Nc6', before: { eval: { cp: 30 }, line: [] }, after: { eval: { cp: 30 }, line: [] } },
  { name: "Queen's Gambit 2.c4 pawn break", moves: ['d4', 'd5'], move: 'c4', before: { eval: { cp: 30 }, line: [] }, after: { eval: { cp: 30 }, line: [] } },
  { name: 'Ruy Lopez 3...a6 threatens the bishop', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'], move: 'a6', before: { eval: { cp: 30 }, line: [] }, after: { eval: { cp: 30 }, line: [] } },
  {
    name: "King's Indian 5...O-O (Black castles)",
    moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'Nf3'],
    move: 'O-O',
    before: { eval: { cp: 40 }, line: [] },
    after: { eval: { cp: 40 }, line: [] },
  },
  {
    name: "Scholar's mate 4.Qxf7#",
    moves: ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6'],
    move: 'Qxf7#',
    before: { eval: { mate: 1 }, line: ['Qxf7#'] },
    after: { eval: { mated: 'b' }, line: [] },
    check: (_b, a) => expect(a.isCheckmate()).toBe(true),
  },
]

const ALL = [...MISTAKES, ...EXTRA]

describe('T-313 real mistake positions: one board-confirmed reason or none', () => {
  it('has at least 8 mistake positions including negative cases', () => {
    expect(MISTAKES.length).toBeGreaterThanOrEqual(8)
    expect(MISTAKES.filter((c) => c.reason === null).length).toBeGreaterThanOrEqual(3)
  })

  for (const c of MISTAKES) {
    it(c.name, () => {
      const { ctx, e } = explain(c)
      const after = new Chess(new Chess(ctx.fenBefore).move(c.move).after)
      c.check?.(ctx.board, after)
      expect(BAD.has(e.label)).toBe(true)
      if (c.label) expect(e.label).toBe(c.label)
      const tactics = e.sentences.filter((s) => s.templateId.startsWith('tactic.'))
      expect(tactics.length).toBeLessThanOrEqual(1) // ONE reason sentence at most
      if (c.reason === null) {
        expect(tactics).toEqual([])
        expect(e.facts.some(isReasonFact)).toBe(false)
        // Only the eval swing (no guess) and the engine's better move.
        expect(e.sentences.map((s) => s.templateId)).toContain('engine.no-tactic')
        expect(e.text).toContain('Reason for the lower evaluation not determined.')
        expect(e.sentences.map((s) => s.templateId)).toContain('engine.prefers')
      } else {
        expect(tactics.map((s) => s.text)).toEqual([c.reason])
        expect(e.sentences.map((s) => s.templateId)).not.toContain('engine.no-tactic')
      }
    })
  }

  it('the reason order is documented and complete', () => {
    expect(REASON_ORDER).toEqual(['allows-mate', 'misses-mate', 'hanging', 'only-defender', 'pinned-defender', 'capture-threat', 'missed-capture'])
    const tacticTemplates = TEMPLATE_IDS.filter((t) => t.startsWith('tactic.')).map((t) => t.slice('tactic.'.length)).sort()
    expect(tacticTemplates).toEqual([...REASON_ORDER].sort())
  })

  it('Kxd1 took a bishop, so the knight on e5 (now capturable by dxe5) is a trade, not "hanging"; the missed mate is the reason', () => {
    const c = MISTAKES[1]
    const { ctx } = explain(c)
    const all = reasonFacts({ fenBefore: ctx.fenBefore, played: new Chess(ctx.fenBefore).move(c.move), before: ctx.before, after: ctx.after })
    expect(all.map((f) => f.kind)).toEqual(['misses-mate'] as ReasonKind[])
  })

  it('the sentence shown is the first fact in REASON_ORDER (two facts at once: explain.test.ts, hanging pawn over missed exf3)', () => {
    const c = MISTAKES[2]
    const { ctx } = explain(c)
    const played = new Chess(ctx.fenBefore).move(c.move)
    const facts = reasonFacts({ fenBefore: ctx.fenBefore, played, before: ctx.before, after: ctx.after })
    expect(facts[0].kind).toBe('allows-mate')
    const { e } = explain(c)
    expect(e.sentences.filter((s) => s.templateId.startsWith('tactic.')).map((s) => s.text)).toEqual([reasonSentence(facts[0]).text])
  })

  it('an engine mate score whose line does not end in mate on the board gives no mate reason', () => {
    const c: Case = { ...MISTAKES[0], after: { eval: { mate: 2 }, line: ['Bxf7+', 'Ke7'] } }
    const { e } = explain(c)
    expect(e.facts.some((f) => f.kind === 'allows-mate')).toBe(false)
  })

  it('a capture threat the engine line does not cash in gives no reason', () => {
    const c: Case = { ...MISTAKES[6], after: { eval: { cp: 900 }, line: ['Nc6+'] } }
    const { e } = explain(c)
    expect(e.facts.some((f) => f.kind === 'capture-threat')).toBe(false)
  })
})

describe('T-313 coach tone: every detector and reason sentence of the new positions passes the coach-note lint and word rules', () => {
  it('has at least 20 new positions', () => {
    expect(ALL.length).toBeGreaterThanOrEqual(20)
  })

  const covered = new Set<string>()
  for (const c of ALL) {
    it(c.name, () => {
      const { ctx, e } = explain(c)
      c.check?.(ctx.board, new Chess(new Chess(ctx.fenBefore).move(c.move).after))
      const sentences: Sentence[] = [...e.facts.filter(isDetectorFact).map(detectorSentence), ...e.facts.filter(isReasonFact).map(reasonSentence)]
      for (const s of e.sentences) if (isCoachToneTemplate(s.templateId)) expect(sentences.map((x) => x.text)).toContain(s.text)
      for (const s of sentences) {
        covered.add(s.templateId)
        expect(coachToneErrors(s, ctx), s.text).toEqual([])
        expect(s.text).toMatch(/\b(you|your)\b/i) // second person
      }
    })
  }

  it('every detect.* and tactic.* template was linted on at least one position', () => {
    const want = TEMPLATE_IDS.filter(isCoachToneTemplate)
    expect(want.filter((t) => !covered.has(t))).toEqual([])
  })

  it('the lint catches a sentence that names a piece that is not there or an unknown word (self-check)', () => {
    const ctx = context(MISTAKES[4])
    const bad = { ...reasonSentence({ kind: 'hanging', piece: 'q', square: 'e5', undefended: true, captureSan: 'Nxe5', by: 'n' }) }
    expect(coachToneErrors({ ...bad, text: 'Your rook on e5 is open to capture, and your opponent takes it with Nxe5.' }, ctx).length).toBeGreaterThan(0)
    expect(coachToneErrors({ ...bad, text: 'Your queen on e5 hangs, and your opponent takes it with Nxe5.' }, ctx).length).toBeGreaterThan(0)
    expect(coachToneErrors({ ...bad, text: 'You had a mate in one with Nxe5.' }, ctx).length).toBeGreaterThan(0)
  })
})

/*
 * T-412: fixes from the T-313 review. Engine evaluations and lines are TEST
 * DATA (as above; no recorded Stockfish output); every board fact behind an
 * expectation is re-checked with chess.js / the T-305 detectors in the case.
 */

const NO_REASON = MISTAKES.filter((c) => c.reason === null)

function swingOf(e: ReturnType<typeof explainMove>): Sentence {
  const s = e.sentences.find((x) => x.templateId === 'engine.no-tactic')
  if (!s) throw new Error('no eval-swing sentence')
  return s
}

describe('T-412 bug 1: the eval-swing sentence goes through the coach-note lint and word rules', () => {
  for (const c of NO_REASON) {
    it(`${c.name}: the swing sentence passes the lint`, () => {
      const { ctx, e } = explain(c)
      const s = swingOf(e)
      expect(coachToneErrors(s, ctx), s.text).toEqual([])
      expect(s.text).toMatch(/\b(you|your)\b/i) // second person
    })
  }

  it('a swing sentence with a banned or unbacked word, or an unbacked number, is rejected', () => {
    // 1.e4 e5 2.Na3: +0.3 before, -0.4 after for White (test data).
    const c = NO_REASON.find((x) => x.move === 'Na3')!
    const { ctx, e } = explain(c)
    const s = swingOf(e)
    expect(coachToneErrors(s, ctx)).toEqual([])
    const bad = (text: string) => coachToneErrors({ ...s, text }, ctx)
    // banned: a negator, a hedge, an unknown judgement word
    expect(bad(s.text.replace(/\.$/, ', and it is not a good move.')).length).toBeGreaterThan(0)
    expect(bad(s.text.replace(/\.$/, ', so you lose.')).length).toBeGreaterThan(0)
    // unbacked eval word: -0.4 for White is "slightly better" for Black, not a big advantage
    expect(bad(s.text.replace(/\.$/, ', a big advantage for your opponent.')).length).toBeGreaterThan(0)
    // unbacked number: the engine said +0.3, not +0.5
    expect(bad(s.text.replace('+0.3', '+0.5')).length).toBeGreaterThan(0)
    // inputs that do not match the engine evaluations are rejected even with matching text
    const forged = { ...s, inputs: { swing: { before: { cp: 90 }, after: { cp: -40 } } } } as unknown as Sentence
    expect(coachToneErrors(forged, ctx).length).toBeGreaterThan(0)
  })
})

// 1.e4 e5 2.Qh5 Nc6 3.Bc4: Black to move; after 3...Nf6?? White has Qxf7#.
const SCHOLAR = ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4']

describe("T-412 bug 2: a mate in one that is not the engine's reply is worded as available, not as the reply", () => {
  const scholarCase = (after: Case['after']): Case => ({
    name: 'Scholar 3...Nf6??',
    moves: SCHOLAR,
    move: 'Nf6',
    before: { eval: { cp: 30 }, line: ['g6'] },
    after,
  })

  it('board check: after 3...Nf6 the only mate in one is Qxf7#', () => {
    const after = new Chess(play(SCHOLAR).fen()).move('Nf6').after
    const mates = new Chess(after).moves({ verbose: true }).filter((m) => m.san.endsWith('#')).map((m) => m.san)
    expect(mates).toEqual(['Qxf7#'])
  })

  it("the mate IS the engine's best reply: the existing wording stays", () => {
    const c = scholarCase({ eval: { mate: 1 }, line: ['Qxf7#'] })
    const { ctx, e } = explain(c)
    expect(e.label).toBe('blunder')
    const t = e.sentences.filter((s) => s.templateId.startsWith('tactic.'))
    expect(t.map((s) => s.text)).toEqual(['Your opponent answers with Qxf7#, which is mate.'])
    expect(coachToneErrors(t[0], ctx)).toEqual([])
  })

  it("the engine's best reply is another move (test data): 'has a mate in one with', never 'answers with'", () => {
    const c = scholarCase({ eval: { cp: 900 }, line: ['Nf3'] })
    const { ctx, e } = explain(c)
    expect(e.label).toBe('blunder')
    const t = e.sentences.filter((s) => s.templateId.startsWith('tactic.'))
    expect(t.map((s) => s.text)).toEqual(['Your opponent has a mate in one with Qxf7#.'])
    expect(e.text).not.toContain('answers with Qxf7#')
    expect(coachToneErrors(t[0], ctx)).toEqual([])
  })

  it("the engine gave no best reply (test data): 'has a mate in one with'", () => {
    const c = scholarCase({ eval: { mate: 1 }, line: [] })
    const { ctx, e } = explain(c)
    const t = e.sentences.filter((s) => s.templateId.startsWith('tactic.'))
    expect(t.map((s) => s.text)).toEqual(['Your opponent has a mate in one with Qxf7#.'])
    expect(coachToneErrors(t[0], ctx)).toEqual([])
  })

  it('the lint still rejects a mate claim for a move that does not mate (self-check)', () => {
    const c = scholarCase({ eval: { cp: 900 }, line: ['Nf3'] })
    const { ctx, e } = explain(c)
    const t = e.sentences.find((s) => s.templateId === 'tactic.allows-mate')!
    expect(coachToneErrors({ ...t, text: 'Your opponent has a mate in one with Nf3.' }, ctx).length).toBeGreaterThan(0)
    expect(coachToneErrors({ ...t, text: 'Your opponent has a mate in one with Bxf7+.' }, ctx).length).toBeGreaterThan(0)
  })
})

describe("T-412 bug 3: no only-defender / pinned-defender reason when the engine's reply is quiet (D45 addendum T-412)", () => {
  it('positive (existing case): the reply captures the guarded pawn (Ruy Lopez 3...d5 Nxe5): pinned-defender shown', () => {
    const { e } = explain(MISTAKES.find((x) => x.moves.length === 5 && x.move === 'd5')!)
    expect(e.facts.some((f) => f.kind === 'pinned-defender')).toBe(true)
  })

  it('positive (existing case): the reply lands on the empty guarded square and threatens mate in one from it (fishing pole 7...Qh4): only-defender shown', () => {
    const c = MISTAKES.find((x) => x.move === 'Nxe5' && x.moves === FISHING)!
    const { ctx, e } = explain(c)
    const afterReply = new Chess(new Chess(ctx.fenBefore).move('Nxe5').after)
    afterReply.move('Qh4')
    const parts = afterReply.fen().split(' ')
    parts[1] = 'b' // if White passed: Black's queen on h4 mates at once
    const passed = new Chess(parts.join(' '))
    const mates = passed.moves({ verbose: true }).filter((m) => m.san.endsWith('#'))
    expect(mates.map((m) => m.san).sort()).toEqual(['Qh1#', 'Qh2#'])
    expect(mates.every((m) => m.from === 'h4')).toBe(true)
    expect(e.facts.some((f) => f.kind === 'only-defender')).toBe(true)
  })

  const QUIET: Case[] = [
    {
      name: 'Ruy Lopez 4...a5?! (the a6 pawn was the one guard of b5), quiet reply 5.Bb5: no only-defender reason',
      moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4'],
      move: 'a5',
      before: { eval: { cp: 30 }, line: ['Nf6'] },
      after: { eval: { cp: 100 }, line: ['Bb5'] },
      label: 'inaccuracy',
      reason: null,
      check: (b, a) => {
        expect(controllers(b.fen(), 'b5', 'b')).toEqual(['a6'])
        expect(controllers(a.fen(), 'b5', 'b')).toEqual([])
        const r = new Chess(a.fen())
        const m = r.move('Bb5')
        expect(m.captured).toBeUndefined()
        expect(r.inCheck()).toBe(false)
      },
    },
    {
      name: 'Moscow Sicilian 3...Qd7?! (the pinned queen is the one guard of h3), quiet reply 4.h3: no pinned-defender reason',
      moves: ['e4', 'c5', 'Nf3', 'd6', 'Bb5+'],
      move: 'Qd7',
      before: { eval: { cp: 30 }, line: ['Bd7'] },
      after: { eval: { cp: 100 }, line: ['h3'] },
      label: 'inaccuracy',
      reason: null,
      check: (_b, a) => {
        expect(controllers(a.fen(), 'h3', 'b')).toEqual(['d7'])
        expect(pins(a.fen())).toContainEqual(expect.objectContaining({ pinned: { piece: 'q', square: 'd7' }, absolute: true }))
        const r = new Chess(a.fen())
        const m = r.move('h3')
        expect(m.captured).toBeUndefined()
        expect(r.inCheck()).toBe(false)
      },
    },
  ]

  for (const c of QUIET) {
    it(c.name, () => {
      const { ctx, e } = explain(c)
      c.check?.(ctx.board, new Chess(new Chess(ctx.fenBefore).move(c.move).after))
      expect(e.label).toBe(c.label)
      expect(e.facts.some((f) => f.kind === 'only-defender' || f.kind === 'pinned-defender')).toBe(false)
      expect(e.sentences.filter((s) => s.templateId.startsWith('tactic.'))).toEqual([])
      expect(e.sentences.map((s) => s.templateId)).toContain('engine.no-tactic')
    })
  }
})
