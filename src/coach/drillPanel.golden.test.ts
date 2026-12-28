import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import type { Analysis } from '../engine/engine'
import type { Score } from '../engine/uci'
import { viennaBook } from '../openings/book'
import type { AttemptResult } from '../progress/types'
import { bookInfoFromReport, type BookInfo } from './classify'
import { buildPanel, type PanelEngine, type PanelView } from './drillPanel'
import { bookFeedback, moveFeedback, type MoveFeedback } from './feedback'
import { toTopLine, type TopLinesResult } from './topLines'

/*
 * Golden test of the Daily Lines side panel (T-706): 12 real positions (4 correct, 4 playable,
 * 4 mistakes, including the 3.f4 repertoire move outside the top 3 and the g7 bishop and pawn
 * cases) pinning the three outputs: the top-3 rows (with the played-move marker and the tags),
 * the verdict tag and the ONE comment.
 *
 * Positions are built by playing SAN from the start with chess.js (legal by construction).
 * Book status comes from the real Vienna book. The comment sentences come from the real
 * explanation pipeline (moveFeedback / bookFeedback: detectors and board-confirmed reasons).
 * Engine evaluations and lines are TEST DATA (not Stockfish output, not a chess claim);
 * every engine move is checked to be legal by `lines()`.
 */

function fenOf(moves: readonly string[]): string {
  const c = new Chess()
  for (const s of moves) c.move(s)
  return c.fen()
}

/** White-view cp per top move; the scores are given best first for the side to move. */
function lines(fen: string, tops: readonly (readonly [string, number])[]): TopLinesResult {
  const white = fen.split(' ')[1] === 'w'
  return {
    fen,
    depth: 16,
    lines: tops.map(([san, cp]) => {
      const c = new Chess(fen)
      const m = c.move(san)
      const score: Score = { cp }
      const scoreStm: Score = { cp: white ? cp : -cp }
      return toTopLine({ move: { uci: `${m.from}${m.to}${m.promotion ?? ''}`, san: m.san }, scoreStm, score, pv: [m.san] })
    }),
  }
}

function analysis(fen: string, cp: number, best: string | null): Analysis {
  const c = new Chess(fen)
  const m = best ? c.move(best) : null
  return {
    fen,
    score: { cp },
    bestMove: m ? { uci: `${m.from}${m.to}${m.promotion ?? ''}`, san: m.san } : null,
    pv: m ? [m.san] : [],
    depth: 18,
  }
}

interface Case {
  name: string
  /** SAN moves before the move under test. */
  moves: string[]
  san: string
  result: AttemptResult
  expected: string[]
  /** Top 3 (White-view cp), best first. */
  top: [string, number][]
  /** Eval (White's view) after your move; before = the best top line. */
  playedCp: number
  /** Eval after each repertoire move outside the top 3 that is not yours. */
  expectedCp?: Record<string, number>
  /** The engine's best reply to your move (test data), which the mistake reasons use. */
  reply?: string
  /** Expected output. */
  rows: string[]
  comment: string
}

function judge(c: Case): { view: PanelView; fb: MoveFeedback } {
  const fen = fenOf(c.moves)
  const board = new Chess(fen)
  const m = board.move(c.san)
  const book: BookInfo = bookInfoFromReport(viennaBook.reportMove(fen, { from: m.from, to: m.to })) ?? { status: 'no-book-data', name: null, bookMoves: [] }
  const after = board.fen()
  const top = lines(fen, c.top)
  const bestCp = top.lines[0].score
  const fb =
    book.status === 'in-book'
      ? bookFeedback(c.san, book, { fenBefore: fen, move: c.san })
      : moveFeedback({
          fenBefore: fen,
          playedSan: c.san,
          move: c.san,
          book,
          before: analysis(fen, 'cp' in bestCp ? bestCp.cp : 0, c.top[0][0]),
          after: analysis(after, c.playedCp, c.reply ?? null),
        })
  const shown = new Set(c.top.map(([s]) => s))
  const engine: PanelEngine = {
    top,
    playedEval: { cp: c.playedCp },
    expectedEvals: c.expected.filter((s) => !shown.has(s) && s !== c.san).map((s) => ({ san: s, eval: c.expectedCp && s in c.expectedCp ? { cp: c.expectedCp[s] } : null })),
  }
  return { view: buildPanel({ fenBefore: fen, playedSan: c.san, result: c.result, expected: c.expected, engine, feedback: fb }), fb }
}

/** "Nf3 +0.3 [played] (Best, Correct)" */
function rowText(r: PanelView['rows'][number]): string {
  return `${r.san} ${r.evalLabel ?? '-'}${r.played ? ' *' : ''}${r.tags.length ? ` (${r.tags.join(', ')})` : ''}`
}

const V = ['e4', 'e5', 'Nc3', 'Nf6']
const KID = ['d4', 'Nf6', 'c4', 'g6', 'Nc3']
const CARO = ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4']

const CASES: Case[] = [
  // ---- 4 correct ----
  {
    name: 'correct 1: Vienna Gambit 3.f4 is a repertoire move outside the top 3 (fourth row)',
    moves: V, san: 'f4', result: 'correct', expected: ['f4'],
    top: [['Bc4', 30], ['g3', 25], ['Nf3', 20]], playedCp: 10,
    rows: ['Bc4 +0.3 (Best)', 'g3 +0.3', 'Nf3 +0.2', 'f4 +0.1 * (Your repertoire)'],
    comment: "You threaten to take your opponent's pawn on e5.",
  },
  {
    name: 'correct 2: 2.Nc3 is second best and the repertoire move',
    moves: ['e4', 'e5'], san: 'Nc3', result: 'correct', expected: ['Nc3'],
    top: [['Nf3', 35], ['Nc3', 28], ['Bc4', 22]], playedCp: 28,
    rows: ['Nf3 +0.4 (Best)', 'Nc3 +0.3 * (Correct)', 'Bc4 +0.2'],
    comment: 'You develop your knight to c3.',
  },
  {
    name: 'correct 3 (g7): KID 3...Bg7',
    moves: KID, san: 'Bg7', result: 'correct', expected: ['Bg7'],
    top: [['Bg7', -30], ['d5', -25], ['d6', -20]], playedCp: -30,
    rows: ['Bg7 -0.3 * (Best, Correct)', 'd5 -0.2', 'd6 -0.2'],
    comment: 'You develop your bishop to g7.',
  },
  {
    name: 'correct 4: Caro-Kann 4...Bf5',
    moves: CARO, san: 'Bf5', result: 'correct', expected: ['Bf5'],
    top: [['Bf5', -20], ['Nd7', -15], ['Nf6', -10]], playedCp: -20,
    rows: ['Bf5 -0.2 * (Best, Correct)', 'Nd7 -0.1', 'Nf6 -0.1'],
    comment: "You threaten to take your opponent's knight on e4.",
  },
  // ---- 4 playable ----
  {
    name: 'playable 1: Vienna 3.g3 instead of 3.f4',
    moves: V, san: 'g3', result: 'playable', expected: ['f4'],
    top: [['Bc4', 30], ['g3', 25], ['Nf3', 20]], playedCp: 25, expectedCp: { f4: 10 },
    rows: ['Bc4 +0.3 (Best)', 'g3 +0.3 *', 'Nf3 +0.2', 'f4 +0.1 (Your repertoire)'],
    comment: 'You open the diagonal for your bishop on f1.',
  },
  {
    name: 'playable 2: KID 3...d6 instead of 3...Bg7',
    moves: KID, san: 'd6', result: 'playable', expected: ['Bg7'],
    top: [['Bg7', -30], ['d5', -25], ['d6', -20]], playedCp: -20,
    rows: ['Bg7 -0.3 (Best, Your repertoire)', 'd5 -0.2', 'd6 -0.2 *'],
    comment: 'You attack the centre square e5.',
  },
  {
    name: 'playable 3: Caro-Kann 4...Nd7 instead of 4...Bf5',
    moves: CARO, san: 'Nd7', result: 'playable', expected: ['Bf5'],
    top: [['Bf5', -20], ['Nd7', -15], ['Nf6', -10]], playedCp: -15,
    rows: ['Bf5 -0.2 (Best, Your repertoire)', 'Nd7 -0.1 *', 'Nf6 -0.1'],
    comment: 'You develop your knight to d7.',
  },
  {
    name: 'playable 4: Vienna 3.Nf3 instead of 3.f4',
    moves: V, san: 'Nf3', result: 'playable', expected: ['f4'],
    top: [['Bc4', 30], ['Nf3', 28], ['g3', 25]], playedCp: 28, expectedCp: { f4: 10 },
    rows: ['Bc4 +0.3 (Best)', 'Nf3 +0.3 *', 'g3 +0.3', 'f4 +0.1 (Your repertoire)'],
    comment: "You threaten to take your opponent's pawn on e5.",
  },
  // ---- 4 mistakes ----
  {
    name: 'mistake 1: Vienna 3.Qh5 hangs the queen (3.f4 is shown as the repertoire row)',
    moves: V, san: 'Qh5', result: 'mistake', expected: ['f4'], reply: 'Nxh5',
    top: [['Bc4', 30], ['Nf3', 28], ['g3', 25]], playedCp: -700, expectedCp: { f4: 10 },
    rows: ['Bc4 +0.3 (Best)', 'Nf3 +0.3', 'g3 +0.3', 'Qh5 -7.0 *', 'f4 +0.1 (Your repertoire)'],
    comment: 'Your queen on h5 is open to capture, and your opponent takes it with Nxh5.',
  },
  {
    name: 'mistake 2 (g7): KID 4...Nxe4 with the bishop already on g7 drops a knight',
    moves: [...KID, 'Bg7', 'e4'], san: 'Nxe4', result: 'mistake', expected: ['d6'], reply: 'Nxe4',
    top: [['d6', 15], ['O-O', 20], ['c5', 25]], playedCp: 150,
    rows: ['d6 +0.2 (Best, Your repertoire)', 'O-O +0.2', 'c5 +0.3', 'Nxe4 +1.5 *'],
    comment: 'Your knight on e4 is open to capture, and your opponent takes it with Nxe4.',
  },
  {
    name: 'mistake 3: KID 5.Qh5 walks the queen into the g6 pawn',
    moves: [...KID, 'Bg7', 'e4', 'd6'], san: 'Qh5', result: 'mistake', expected: ['Nf3'], reply: 'gxh5',
    top: [['Nf3', 30], ['Be2', 25], ['Be3', 20]], playedCp: -600, expectedCp: {},
    rows: ['Nf3 +0.3 (Best, Your repertoire)', 'Be2 +0.3', 'Be3 +0.2', 'Qh5 -6.0 *'],
    comment: 'Your queen on h5 is open to capture, and your opponent takes it with gxh5.',
  },
  {
    name: 'mistake 4: Black answers the Scholar-style 3.Bc4 with 3...Nf6, which allows mate',
    moves: ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4'], san: 'Nf6', result: 'mistake', expected: ['g6'], reply: 'Qxf7#',
    top: [['g6', 20], ['Qe7', 30], ['Nh6', 60]], playedCp: 1000, expectedCp: {},
    rows: ['g6 +0.2 (Best, Your repertoire)', 'Qe7 +0.3', 'Nh6 +0.6', 'Nf6 +10.0 *'],
    comment: 'Your opponent answers with Qxf7#, which is mate.',
  },
]

describe('Daily Lines side panel golden (T-706)', () => {
  it('has 12 positions: 4 correct, 4 playable, 4 mistakes', () => {
    expect(CASES).toHaveLength(12)
    for (const r of ['correct', 'playable', 'mistake'] as const) expect(CASES.filter((c) => c.result === r)).toHaveLength(4)
  })

  for (const c of CASES) {
    it(c.name, () => {
      const { view } = judge(c)
      expect(view.rows.map(rowText)).toEqual(c.rows)
      expect(view.comment).toBe(c.comment)
    })
  }
})
