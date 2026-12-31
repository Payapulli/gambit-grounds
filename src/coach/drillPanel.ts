/**
 * The Daily Lines side panel content (T-706), pure and engine-free.
 *
 * After you play, the panel shows exactly three things and nothing else:
 *  1. the moves so far (a table, src/board/moveList.ts; built in the view),
 *  2. the top 3 engine moves of the position you moved in (src/coach/topLines.ts),
 *     each as "Nf3  +0.3" (White's view, the eval bar's sign convention), with a
 *     marker on your move and the tags Best / Correct / Your repertoire. A
 *     repertoire move outside the top 3 (3.f4) and your own move outside the
 *     top 3 are added as extra rows,
 *  3. ONE plain-English comment on the move you played.
 * Eval numbers appear only in the rows, never in a sentence.
 *
 * The comment is one existing sentence (src/coach/explain.ts, composed from the
 * mistake reasons and move detectors; coach-tone lint D45/D46): what the move
 * does, or for a mistake what it allows or misses. When no such sentence exists
 * it is the plain move description ("Knight to f3"); never filler, never the
 * engine swing, the book share, the plan "Idea" or any number.
 */
import { Chess } from 'chess.js'
import { evalLabel } from '../board/evalBar'
import type { AttemptResult } from '../progress/types'
import type { Eval } from './classify'
import type { MoveFeedback } from './feedback'
import type { Sentence } from './templates'
import { lineEvalLabel, type TopLinesResult } from './topLines'

/** What the judge adds for the panel (all engine data; null/absent parts are simply not shown). */
export interface PanelEngine {
  /** Top 3 of the position you moved in; null when the engine gave no complete set. */
  top: TopLinesResult | null
  /** Eval (White's view) of the position after your move; null when unknown. */
  playedEval: Eval | null
  /** Eval (White's view) after each expected repertoire move that is not in `top` nor your own move. */
  expectedEvals: { san: string; eval: Eval | null }[]
}

export type RowTag = 'Best' | 'Correct' | 'Your repertoire'

export interface PanelRow {
  san: string
  /** '+0.3' (White's view); null when the engine gave no number for this row. */
  evalLabel: string | null
  /** The move you played. */
  played: boolean
  tags: RowTag[]
}

export interface PanelInput {
  fenBefore: string
  playedSan: string
  result: AttemptResult
  /** Repertoire moves of the position (main first). */
  expected: readonly string[]
  engine: PanelEngine | null
}

/** The rows: the top 3 in engine order, then your move and the repertoire moves that are not among them. */
export function panelRows(input: PanelInput): PanelRow[] {
  const { playedSan, expected, engine } = input
  const rows: PanelRow[] = []
  const lines = engine?.top?.lines ?? []
  lines.forEach((l, i) => {
    const played = l.san === playedSan
    const isExpected = expected.includes(l.san)
    const tags: RowTag[] = []
    if (i === 0) tags.push('Best')
    if (isExpected) tags.push(played ? 'Correct' : 'Your repertoire')
    rows.push({ san: l.san, evalLabel: lineEvalLabel(l.score), played, tags })
  })
  const shown = (san: string) => rows.some((r) => r.san === san)
  const evalOf = (e: Eval | null | undefined) => (e ? evalLabel(e) : null)
  if (!shown(playedSan)) {
    rows.push({ san: playedSan, evalLabel: evalOf(engine?.playedEval), played: true, tags: expected.includes(playedSan) ? ['Your repertoire'] : [] })
  }
  for (const san of expected) {
    if (shown(san)) continue
    const found = engine?.expectedEvals.find((e) => e.san === san)
    rows.push({ san, evalLabel: evalOf(found?.eval), played: false, tags: ['Your repertoire'] })
  }
  return rows
}

const PIECE_WORD: Record<string, string> = { p: 'Pawn', n: 'Knight', b: 'Bishop', r: 'Rook', q: 'Queen', k: 'King' }

/** The plain description of a move from the board alone: "Knight to f3", "Castles kingside", "Pawn takes on d5". */
export function describeMove(fenBefore: string, san: string): string {
  const m = new Chess(fenBefore).move(san)
  if (m.flags.includes('k')) return 'Castles kingside'
  if (m.flags.includes('q')) return 'Castles queenside'
  const piece = PIECE_WORD[m.piece] ?? 'Piece'
  return m.captured ? `${piece} takes on ${m.to}` : `${piece} to ${m.to}`
}

/** Sentences that say what the move does or what it allows or misses (in the composer's order). */
const isTactic = (s: Sentence) => s.templateId.startsWith('tactic.')
const isDetect = (s: Sentence) => s.templateId.startsWith('detect.')

/**
 * The ONE comment. A board-confirmed tactic reason first (what the move allows or
 * misses), then what the move does; else the plain move description.
 */
export function panelComment(feedback: MoveFeedback | null, fenBefore: string, playedSan: string, engineLine = false): string {
  const sentences = feedback?.sentences ?? []
  if (engineLine) {
    // T-707: past the end of the explorer data the comment is the plain description, plus the engine reason
    // sentence (a board-confirmed tactic) when there is one; never a detector idea, theory or opening name.
    const tactic = sentences.find(isTactic)
    const plain = `${describeMove(fenBefore, playedSan)}.`
    return tactic ? `${plain} ${tactic.text}` : plain
  }
  const pick = sentences.find(isTactic) ?? sentences.find(isDetect)
  return pick ? pick.text : describeMove(fenBefore, playedSan)
}

export interface PanelView {
  rows: PanelRow[]
  comment: string
}

export function buildPanel(input: PanelInput & { feedback: MoveFeedback | null; engineLine?: boolean }): PanelView {
  return { rows: panelRows(input), comment: panelComment(input.feedback, input.fenBefore, input.playedSan, input.engineLine === true) }
}

/** The verdict tag: a coloured word only (green Correct, yellow Playable, red Mistake). */
export const VERDICT_TAG: Record<AttemptResult, string> = { correct: 'Correct', playable: 'Playable', mistake: 'Mistake' }
