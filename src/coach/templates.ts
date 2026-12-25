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

/** "knight on c3" (no article, no owner). */
const on = (p: PieceOn): string => `${PIECE_NAME[p.piece]} on ${p.square}`
const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many)

/** Mate counts as words (coach notes allow no digits outside squares and moves); beyond six: null. */
const COUNT_WORDS = ['one', 'two', 'three', 'four', 'five', 'six'] as const
const countWord = (n: number): string | null => (Number.isInteger(n) && n >= 1 && n <= COUNT_WORDS.length ? COUNT_WORDS[n - 1] : null)
/** "a mate in two", or "a mating line" when the count has no word. */
const mateIn = (n: number): string => {
  const w = countWord(n)
  return w ? `a mate in ${w}` : 'a mating line'
}

/** An engine evaluation from the mover's view, for the swing sentence. */
export type SwingEval = { cp: number } | { mate: number }

/** Same format as the eval bar label (src/board/evalBar.ts): +0.3, -1.2, 0.0, M3, -M2. */
export function swingText(e: SwingEval): string {
  if ('mate' in e) return e.mate < 0 ? `-M${-e.mate}` : `M${e.mate}`
  const pawns = Math.round(e.cp / 10) / 10
  if (pawns === 0) return '0.0'
  return `${pawns > 0 ? '+' : '-'}${Math.abs(pawns).toFixed(1)}`
}

/** Template ID -> renderer. Each renderer must return exactly one sentence. */
const TEMPLATES = {
  // ---- book data (explorer) -------------------------------------------------
  'book.in': (i: { name: string | null }) => (i.name ? `Book move: ${i.name}.` : 'Book move.'),
  'book.left': (i: { bookMoves: readonly string[] }) => `Out of book (book moves here: ${i.bookMoves.join(', ')}).`,
  'book.share': (i: { percent: number; database: string }) => `Played in ${i.percent}% of ${i.database} games.`,
  'book.deviation': (i: { theoryMove: string; percent: number; played: string; database: string }) =>
    `Theory continues ${i.theoryMove} (played in ${i.percent}% of ${i.database} games); you played ${i.played}.`,
  'book.none': () => 'No book data for this line.',

  // ---- what the move does (detectors), coach tone (T-313) ------------------
  // Second person: "you" is the side that played the move, "your opponent" the
  // other side. Every sentence of the detect.* and tactic.* families must pass
  // the coach-note lint and word rules (src/coach/coachTone.ts; tested over the
  // golden positions and the T-313 positions). Moves are named only when they
  // are the played move's engine reply or the engine's better move.
  'detect.checkmate': () => 'You give checkmate.',
  'detect.check': () => 'You give check.',
  'detect.castles': (i: { side: 'kingside' | 'queenside' }) => `You castle ${i.side}.`,
  'detect.recaptures': (i: PieceOn) => `You recapture your opponent's ${on(i)}.`,
  'detect.captures': (i: PieceOn & { enPassant: boolean }) =>
    i.enPassant ? 'You capture a pawn en passant.' : `You capture your opponent's ${on(i)}.`,
  'detect.threat': (i: Target & { captureSan: string }) => `You threaten to take your opponent's ${on(i)}.`,
  'detect.pawn-break': (i: { targets: readonly string[] }) =>
    `Your pawn break hits your opponent's ${plural(i.targets.length, 'pawn', 'pawns')} on ${list(i.targets)}.`,
  'detect.develops': (i: PieceOn) => `You develop your ${PIECE_NAME[i.piece]} to ${i.square}.`,
  'detect.attacks': (i: { targets: readonly Target[] }) => `You attack your opponent's ${list(i.targets.map(on))}.`,
  'detect.defends': (i: { targets: readonly PieceOn[] }) => `You defend your ${list(i.targets.map(on))}.`,
  'detect.centre': (i: { occupies: string | null; attacks: readonly string[] }) =>
    i.occupies && i.attacks.length > 0
      ? `You occupy the centre square ${i.occupies} and attack ${list(i.attacks)}.`
      : i.occupies
        ? `You occupy the centre square ${i.occupies}.`
        : `You attack the centre ${plural(i.attacks.length, 'square', 'squares')} ${list(i.attacks)}.`,
  'detect.opens-line': (i: { lines: readonly OpenedLine[] }) =>
    `You open ${list(i.lines.map((l) => `the ${l.line} for your ${on(l)}`))}.`,
  /** No detector fired: an honest statement that makes no positional claim. */
  'reason.none': () => 'No simple board pattern found for this move.',

  // ---- why a move lost value (board-confirmed, src/coach/mistakeReasons.ts) --
  // `engineReply === false` (T-412): the chess.js mate in one is NOT the engine's best reply (or the
  // engine gave none), so the sentence says the mate is available ("has a mate in one with"), never
  // that the opponent answers with it. ("can answer with" is not used: "can" is a modal and is left
  // out of the coach vocabulary on purpose, D46.)
  'tactic.allows-mate': (i: { moves: number; mateMove: string | null; firstMove?: string | null; engineReply?: boolean | null }) =>
    i.mateMove
      ? i.engineReply === false
        ? `Your opponent has ${mateIn(i.moves)} with ${i.mateMove}.`
        : `Your opponent answers with ${i.mateMove}, which is mate.`
      : i.firstMove
        ? `Your opponent has ${mateIn(i.moves)} with ${i.firstMove}.`
        : `Your opponent has ${mateIn(i.moves)}.`,
  'tactic.misses-mate': (i: { moves: number; firstMove?: string | null }) =>
    i.firstMove ? `You had ${mateIn(i.moves)} with ${i.firstMove}.` : `You had ${mateIn(i.moves)}.`,
  'tactic.hanging': (i: Target & { captureSan: string; by?: PieceSymbol | null }) =>
    i.undefended
      ? `Your ${on(i)} is open to capture, and your opponent takes it with ${i.captureSan}.`
      : i.by
        ? `Your ${on(i)} is attacked by a ${PIECE_NAME[i.by]}, and your opponent takes it with ${i.captureSan}.`
        : `Your ${on(i)} is attacked, and your opponent takes it with ${i.captureSan}.`,
  'tactic.only-defender': (i: { piece: PieceSymbol; from: string; square: string; target: PieceSymbol | null; captureSan: string }) =>
    `Your ${PIECE_NAME[i.piece]} on ${i.from} was the one guard of ${i.target ? `your ${PIECE_NAME[i.target]} on ${i.square}` : i.square}, and your opponent plays ${i.captureSan}.`,
  'tactic.pinned-defender': (i: { piece: PieceSymbol; from: string; square: string; target: PieceSymbol | null; captureSan: string }) =>
    `Your ${PIECE_NAME[i.piece]} on ${i.from}, the one guard of ${i.target ? `your ${PIECE_NAME[i.target]} on ${i.square}` : i.square}, is pinned to your king, and your opponent plays ${i.captureSan}.`,
  'tactic.capture-threat': (i: { reply: string; targets: readonly PieceOn[] }) =>
    `Your opponent answers with ${i.reply}, which threatens your ${list(i.targets.map(on))}.`,
  'tactic.missed-capture': (i: Target & { captureSan: string }) =>
    `You had ${i.captureSan}, which takes your opponent's ${on(i)}.`,

  // ---- engine data ---------------------------------------------------------
  'engine.top': () => "Matches the engine's top move.",
  'engine.prefers': (i: { san: string; line: readonly string[] }) =>
    `Engine prefers ${i.san}${i.line.length > 0 ? ` (engine line: ${i.line.join(' ')})` : ''}.`,
  /**
   * No board-confirmed reason: the engine's evaluation swing (mover's view) and nothing else.
   * Coach voice (T-412): it passes the coach-note lint and word rules like the tactic.* sentences
   * (src/coach/coachTone.ts); its two evaluations are slots checked against the engine data.
   */
  'engine.no-tactic': (i: { swing: { before: SwingEval; after: SwingEval } }) =>
    `The engine rates your position at ${swingText(i.swing.before)} before your move and at ${swingText(i.swing.after)} after it.`,
  'engine.details': (i: { line: readonly string[] }) => `Engine line: ${i.line.join(' ')}.`,
  'status.not-evaluated': () => 'Not evaluated: the engine returned no usable score for this move.',
  /** Status line (not coach voice, no chess claim): an evaluated Inaccuracy or worse has no board-confirmed reason. */
  'status.reason-unknown': () => 'Reason for the lower evaluation not determined.',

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
