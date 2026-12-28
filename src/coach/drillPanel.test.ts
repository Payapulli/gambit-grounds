import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { describeMove, panelComment, panelRows, VERDICT_TAG, type PanelEngine } from './drillPanel'
import type { MoveFeedback } from './feedback'
import { sentence, type Sentence } from './templates'
import type { TopLinesResult } from './topLines'

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const prov = { kind: 'engine', ref: 'test' } as const

/** A feedback whose sentences are exactly `s` (the rest of the shape is not read by the panel). */
function fbOf(s: Sentence[]): MoveFeedback {
  return { kind: 'evaluated', label: 'good', playedSan: 'e4', facts: [], sentences: s, text: s.map((x) => x.text).join(' '), engineDetails: null, plan: null, opening: null, book: { status: 'no-book-data', name: null, bookMoves: [] } }
}

const topOf = (...l: [string, number][]): TopLinesResult => ({
  fen: START,
  depth: 16,
  lines: l.map(([san, cp]) => ({ uci: 'x', san, score: { cp }, scoreStm: { cp }, pv: [san] })),
})

describe('the ONE comment (T-706)', () => {
  const develops = sentence('detect.develops', { piece: 'n', square: 'f3' }, { kind: 'detector', ref: 'develops' })
  const hanging = sentence('tactic.hanging', { piece: 'q', square: 'h5', captureSan: 'Nxh5', undefended: true }, { kind: 'board-fact', ref: 'hanging' })

  it('removed lines stay removed: the engine swing, the book share, the plan idea and the better-move sentence are never the comment', () => {
    const noise = [
      sentence('engine.no-tactic', { swing: { before: { cp: 30 }, after: { cp: -120 } } }, prov),
      sentence('book.share', { percent: 64.5, database: 'masters' }, { kind: 'explorer', ref: 'share' }),
      sentence('plan.on', { plan: 'Develop quickly.' }, { kind: 'idea', ref: 'x', source: 'https://example.org' }),
      sentence('engine.prefers', { san: 'Nf3', line: ['Nf3', 'Nc6'] }, prov),
      sentence('engine.top', {}, prov),
      sentence('reason.none', {}, prov),
      sentence('status.reason-unknown', {}, prov),
    ]
    // Only noise: the comment is the plain move description, never one of these.
    expect(panelComment(fbOf(noise), START, 'Nf3')).toBe('Knight to f3')
    // With a detector sentence present, that one sentence is the comment.
    expect(panelComment(fbOf([...noise, develops]), START, 'Nf3')).toBe('You develop your knight to f3.')
  })

  it('is exactly one sentence: a board-confirmed tactic first, else the first detector sentence', () => {
    const check = sentence('detect.check', {}, { kind: 'detector', ref: 'check' })
    expect(panelComment(fbOf([develops, check]), START, 'Nf3')).toBe('You develop your knight to f3.')
    expect(panelComment(fbOf([develops, hanging]), START, 'Nf3')).toBe('Your queen on h5 is open to capture, and your opponent takes it with Nxh5.')
  })

  it('no comment carries an eval, a percentage or a pawns phrase', () => {
    for (const s of [develops, hanging]) {
      const c = panelComment(fbOf([s]), START, 'Nf3')
      expect(c).not.toMatch(/[+-]?\d+\.\d|%|pawns?\b.*\bbest move|Stockfish|masters/)
    }
    expect(panelComment(null, START, 'e4')).toBe('Pawn to e4')
  })

  it('describes a move from the board alone', () => {
    expect(describeMove(START, 'e4')).toBe('Pawn to e4')
    expect(describeMove(START, 'Nf3')).toBe('Knight to f3')
    expect(describeMove('r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1', 'O-O')).toBe('Castles kingside')
    expect(describeMove('r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1', 'O-O-O')).toBe('Castles queenside')
    expect(describeMove('rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', 'exd5')).toBe('Pawn takes on d5')
  })
})

describe('the top-3 rows (T-706)', () => {
  const engine = (over: Partial<PanelEngine> = {}): PanelEngine => ({ top: topOf(['Nf3', 30], ['e4', 25], ['d4', 20]), playedEval: { cp: 25 }, expectedEvals: [], ...over })

  it('marks your move, tags the best move and the repertoire move, in White-view pawns', () => {
    const rows = panelRows({ fenBefore: START, playedSan: 'e4', result: 'correct', expected: ['e4'], engine: engine() })
    expect(rows).toEqual([
      { san: 'Nf3', evalLabel: '+0.3', played: false, tags: ['Best'] },
      { san: 'e4', evalLabel: '+0.3', played: true, tags: ['Correct'] },
      { san: 'd4', evalLabel: '+0.2', played: false, tags: [] },
    ])
  })

  it('a repertoire move outside the top 3 is a fourth row tagged "Your repertoire" with its own eval', () => {
    const rows = panelRows({ fenBefore: START, playedSan: 'd4', result: 'playable', expected: ['f4'], engine: engine({ expectedEvals: [{ san: 'f4', eval: { cp: -10 } }] }) })
    expect(rows).toHaveLength(4)
    expect(rows[3]).toEqual({ san: 'f4', evalLabel: '-0.1', played: false, tags: ['Your repertoire'] })
    expect(rows[2].played).toBe(true)
  })

  it('your own move outside the top 3 is added with its eval; the repertoire move too', () => {
    const rows = panelRows({ fenBefore: START, playedSan: 'h4', result: 'mistake', expected: ['f4'], engine: engine({ playedEval: { cp: -150 }, expectedEvals: [{ san: 'f4', eval: null }] }) })
    expect(rows.map((r) => r.san)).toEqual(['Nf3', 'e4', 'd4', 'h4', 'f4'])
    expect(rows[3]).toEqual({ san: 'h4', evalLabel: '-1.5', played: true, tags: [] })
    expect(rows[4].evalLabel).toBeNull()
  })

  it('shows mate scores like the eval bar and no rows when the engine gave nothing', () => {
    const rows = panelRows({ fenBefore: START, playedSan: 'e4', result: 'mistake', expected: [], engine: engine({ playedEval: { mate: -2 }, top: null }) })
    expect(rows).toEqual([{ san: 'e4', evalLabel: '-M2', played: true, tags: [] }])
    expect(panelRows({ fenBefore: START, playedSan: 'e4', result: 'correct', expected: [], engine: null })).toEqual([{ san: 'e4', evalLabel: null, played: true, tags: [] }])
  })

  it('the verdict is only a coloured word: Correct, Playable, Mistake', () => {
    expect(VERDICT_TAG).toEqual({ correct: 'Correct', playable: 'Playable', mistake: 'Mistake' })
  })
})

describe('the removed lines are gone from the Daily Lines panel source (T-706)', () => {
  const src = readFileSync(fileURLToPath(new URL('../board/DailyPage.tsx', import.meta.url)), 'utf8')
  it.each([
    'pawns below the best move',
    "Evaluations in pawns from White's view",
    'Stockfish in your browser',
    'masters games',
    'Idea:',
    'Engine verdict on your move',
    'Move feedback',
    'FeedbackBody',
    'drillEvalText',
    'preferredNote',
  ])('DailyPage no longer renders "%s"', (needle) => {
    expect(src).not.toContain(needle)
  })
})
