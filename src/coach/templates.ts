/**
 * The ONLY place where user-facing explanation text is written (T-207).
 *
 * Every explanation sentence is produced by `sentence(templateId, inputs,
 * provenance)`: a fixed template filled with structured inputs computed by
 * the program (chess.js board facts, move detectors, engine output, book
 * data). The rendered text can always be reproduced with
 * `renderTemplate(templateId, inputs)`; tests check this for every sentence
 * and grep the rest of the source for sentence text built elsewhere.
 *
 * Wording rules: short plain sentences; a template states only what its
 * inputs prove. No opening theory or positional judgement lives here (that
 * belongs to the sourced ideas layer). There is no runtime LLM text.
 */
import type { PieceSymbol } from 'chess.js'
import { PIECE_NAME } from './facts'

export type ProvenanceKind = 'board-fact' | 'detector' | 'idea' | 'engine' | 'explorer'

/**
 * Where a sentence's claim comes from.
 * - board-fact: a chess.js check on the position (e.g. a mate in one, a capturable piece).
 * - detector: a move-pattern detector in src/coach/detectors.ts (ref = detector id).
 * - idea: an entry of the sourced ideas data (ref = idea id).
 * - engine: a datum from the engine analysis (ref names the field).
 * - explorer: the opening book / explorer data (ref names the field).
 */
export interface Provenance {
  kind: ProvenanceKind
  ref: string
  /** For `idea` provenance: the URL of the cited source the sentence rests on. */
  source?: string
}

/** A piece on a square, as used by several templates. */
export interface PieceOn {
  piece: PieceSymbol
  square: string
}

/** A target piece; `undefended` = no piece of its owner attacks its square. */
export interface Target extends PieceOn {
  undefended: boolean
}

/** A friendly line piece whose file, rank or diagonal the move opened. */
export interface OpenedLine extends PieceOn {
  line: 'file' | 'rank' | 'diagonal'
}

/** Engine lines shown in the main text are capped at this many moves (card item (d)). */
export const SHORT_LINE_MAX = 3

/** "a", "a and b", "a, b and c". */
function list(items: readonly string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

const target = (t: Target): string => `the ${t.undefended ? 'undefended ' : ''}${PIECE_NAME[t.piece]} on ${t.square}`
const pieceOn = (p: PieceOn): string => `the ${PIECE_NAME[p.piece]} on ${p.square}`
const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many)

/** Template ID -> renderer. Each renderer must return exactly one sentence. */
const TEMPLATES = {
  // ---- book data (explorer) -------------------------------------------------
  'book.in': (i: { name: string | null }) => (i.name ? `Book move: ${i.name}.` : 'Book move.'),
  'book.left': (i: { bookMoves: readonly string[] }) => `Out of book (book moves here: ${i.bookMoves.join(', ')}).`,
  'book.share': (i: { percent: number; database: string }) => `Played in ${i.percent}% of ${i.database} games.`,
  'book.deviation': (i: { theoryMove: string; percent: number; played: string; database: string }) =>
    `Theory continues ${i.theoryMove} (played in ${i.percent}% of ${i.database} games); you played ${i.played}.`,
  'book.none': () => 'No book data for this line.',

  // ---- what the move does (detectors) --------------------------------------
  'detect.checkmate': () => 'Gives checkmate.',
  'detect.check': () => 'Gives check.',
  'detect.castles': (i: { side: 'kingside' | 'queenside' }) => `Castles ${i.side}.`,
  'detect.recaptures': (i: PieceOn) => `Recaptures ${pieceOn(i)}.`,
  'detect.captures': (i: PieceOn & { enPassant: boolean }) =>
    i.enPassant ? 'Captures a pawn en passant.' : `Captures ${pieceOn(i)}.`,
  'detect.threat': (i: Target & { captureSan: string }) =>
    i.undefended
      ? `Threatens ${i.captureSan}, taking ${target(i)}.`
      : `Threatens ${i.captureSan}, taking ${pieceOn(i)} with a lower-value piece.`,
  'detect.pawn-break': (i: { targets: readonly string[] }) =>
    `Attacks the ${plural(i.targets.length, 'pawn', 'pawns')} on ${list(i.targets)} with a pawn (a pawn break).`,
  'detect.develops': (i: PieceOn) => `Develops the ${PIECE_NAME[i.piece]} to ${i.square}.`,
  'detect.attacks': (i: { targets: readonly Target[] }) => `Attacks ${list(i.targets.map(target))}.`,
  'detect.defends': (i: { targets: readonly PieceOn[] }) => `Defends ${list(i.targets.map(pieceOn))}.`,
  'detect.centre': (i: { occupies: string | null; attacks: readonly string[] }) =>
    i.occupies && i.attacks.length > 0
      ? `Occupies the centre square ${i.occupies} and attacks ${list(i.attacks)}.`
      : i.occupies
        ? `Occupies the centre square ${i.occupies}.`
        : `Attacks the centre ${plural(i.attacks.length, 'square', 'squares')} ${list(i.attacks)}.`,
  'detect.opens-line': (i: { lines: readonly OpenedLine[] }) =>
    `Opens ${list(i.lines.map((l) => `the ${l.line} for ${pieceOn(l)}`))}.`,
  /** No detector fired: an honest statement that makes no positional claim. */
  'reason.none': () => 'No simple board pattern found for this move.',

  // ---- why a move lost value (board facts / engine) ------------------------
  'tactic.allows-mate': (i: { moves: number; mateMove: string | null }) =>
    `Allows mate in ${i.moves}${i.mateMove ? ` (${i.mateMove})` : ''}.`,
  'tactic.misses-mate': (i: { moves: number }) => `Misses mate in ${i.moves}.`,
  'tactic.hanging': (i: Target & { captureSan: string }) =>
    i.undefended
      ? `Leaves ${pieceOn(i)} undefended and it can be captured (${i.captureSan}).`
      : `Leaves ${pieceOn(i)} attacked by a lower-value piece (${i.captureSan}).`,
  'tactic.missed-capture': (i: Target & { captureSan: string }) =>
    i.undefended
      ? `Misses winning ${pieceOn(i)} (${i.captureSan}).`
      : `Misses ${i.captureSan}, capturing ${pieceOn(i)} with a lower-value piece.`,

  // ---- engine data ---------------------------------------------------------
  'engine.top': () => "Matches the engine's top move.",
  'engine.prefers': (i: { san: string; line: readonly string[] }) =>
    `Engine prefers ${i.san}${i.line.length > 0 ? ` (engine line: ${i.line.join(' ')})` : ''}.`,
  'engine.no-tactic': () => 'Reason for the lower evaluation not determined.',
  'engine.details': (i: { line: readonly string[] }) => `Engine line: ${i.line.join(' ')}.`,
  'status.not-evaluated': () => 'Not evaluated: the engine returned no usable score for this move.',

  // ---- plan tag (sourced ideas layer, src/coach/plan.ts) --------------------
  // `plan` and `note` are the cited idea text from data/ideas, verbatim; the
  // fixed words here only say how the played move relates to that text.
  'plan.on': (i: { plan: string }) => `On plan: ${i.plan}`,
  /** Soft wording: used for a neutral move and for an off-plan move that fails the safety rule. */
  'plan.neutral': (i: { side: 'white' | 'black'; moves: readonly string[]; plan: string }) =>
    i.moves.length > 0
      ? `Another common idea here is ${orList(i.moves.map((m) => (i.side === 'black' ? `...${m}` : m)))}: ${i.plan}`
      : `Another common idea here: ${i.plan}`,
  /** Strong wording: only when the off-plan safety rule holds (plan.ts `offPlanSafetyRule`). */
  'plan.against': (i: { plan: string; note: string | null }) => `Against the plan: ${i.plan}${i.note ? ` ${i.note}` : ''}`,
} as const

/** "a", "a or b", "a, b or c". */
function orList(items: readonly string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`
}

export type TemplateId = keyof typeof TEMPLATES
export type TemplateInputs<K extends TemplateId> = Parameters<(typeof TEMPLATES)[K]> extends [infer I] ? I : Record<string, never>

export const TEMPLATE_IDS = Object.keys(TEMPLATES) as TemplateId[]

/** One explanation sentence: template, inputs, rendered text and provenance. */
export interface Sentence<K extends TemplateId = TemplateId> {
  templateId: K
  inputs: TemplateInputs<K>
  text: string
  provenance: Provenance
}

/** Render a template by ID from its inputs (used by `sentence` and by tests to re-check text). */
export function renderTemplate<K extends TemplateId>(templateId: K, inputs: TemplateInputs<K>): string {
  const render = TEMPLATES[templateId] as (i: TemplateInputs<K>) => string
  return render(inputs)
}

/** Build a sentence. The only way explanation text is produced. */
export function sentence<K extends TemplateId>(templateId: K, inputs: TemplateInputs<K>, provenance: Provenance): Sentence<K> {
  return { templateId, inputs, text: renderTemplate(templateId, inputs), provenance }
}

/** The user-facing text of a list of sentences. */
export function joinSentences(sentences: readonly Sentence[]): string {
  return sentences.map((s) => s.text).join(' ')
}
