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
/** A square of the mover's: "your pawn on e5", or the bare square when it is empty. */
const ownTarget = (t: { piece: PieceSymbol | null; square: string }): string => (t.piece ? `your ${PIECE_NAME[t.piece]} on ${t.square}` : t.square)
/** The piece that makes a SAN move (a SAN without a piece letter is a pawn move). */
const sanPiece = (san: string): PieceSymbol => (/^[KQRBN]/.test(san) ? (san[0].toLowerCase() as PieceSymbol) : 'p')
/** Counts are words, never digits (coach voice rule 9; the closed vocabulary lists one to six). */
const COUNT_WORDS = ['one', 'two', 'three', 'four', 'five', 'six'] as const
/** "mate in three"; beyond six moves "a mating line". */
const mateIn = (n: number): string => (n >= 1 && n <= COUNT_WORDS.length ? `mate in ${COUNT_WORDS[n - 1]}` : 'a mating line')

/** Template ID -> renderer. Each renderer must return exactly one sentence. */
const TEMPLATES = {
  // ---- book data (explorer) -------------------------------------------------
  'book.in': (i: { name: string | null }) => (i.name ? `Book move: ${i.name}.` : 'Book move.'),
  'book.left': (i: { bookMoves: readonly string[] }) => `Out of book (book moves here: ${i.bookMoves.join(', ')}).`,
  'book.share': (i: { percent: number; database: string }) => `Played in ${i.percent}% of ${i.database} games.`,
  'book.deviation': (i: { theoryMove: string; percent: number; played: string; database: string }) =>
    `Theory continues ${i.theoryMove} (played in ${i.percent}% of ${i.database} games); you played ${i.played}.`,
  'book.none': () => 'No book data for this line.',

  // ---- what the move does (detectors), coach tone (T-313) -------------------
  // Second person ("you" = the side that played the move), concrete pieces and
  // squares, only words of the closed coach vocabulary (src/coach/notes/vocabulary.ts).
  'detect.checkmate': () => 'Your move gives checkmate.',
  'detect.check': () => 'Your move gives check.',
  'detect.castles': (i: { side: 'kingside' | 'queenside' }) => `You castle ${i.side}.`,
  'detect.recaptures': (i: PieceOn) => `You recapture ${pieceOn(i)}.`,
  'detect.captures': (i: PieceOn & { enPassant: boolean }) =>
    i.enPassant ? 'You capture a pawn en passant.' : `You capture ${pieceOn(i)}.`,
  'detect.threat': (i: Target & { captureSan: string }) =>
    i.undefended
      ? `You now threaten to take ${target(i)}.`
      : `You now threaten to take ${pieceOn(i)} with your ${PIECE_NAME[sanPiece(i.captureSan)]}.`,
  'detect.pawn-break': (i: { targets: readonly string[] }) =>
    `Your pawn move attacks the ${plural(i.targets.length, 'pawn', 'pawns')} on ${list(i.targets)}, a pawn break.`,
  'detect.develops': (i: PieceOn) => `You develop your ${PIECE_NAME[i.piece]} to ${i.square}.`,
  'detect.attacks': (i: { targets: readonly Target[] }) => `With this move you attack ${list(i.targets.map(target))}.`,
  'detect.defends': (i: { targets: readonly PieceOn[] }) => `With this move you defend ${list(i.targets.map(pieceOn))}.`,
  'detect.centre': (i: { occupies: string | null; attacks: readonly string[] }) =>
    i.occupies && i.attacks.length > 0
      ? `You occupy the centre square ${i.occupies} and attack ${list(i.attacks)}.`
      : i.occupies
        ? `You occupy the centre square ${i.occupies}.`
        : `You attack the centre ${plural(i.attacks.length, 'square', 'squares')} ${list(i.attacks)}.`,
  'detect.opens-line': (i: { lines: readonly OpenedLine[] }) =>
    `You open ${list(i.lines.map((l) => `the ${l.line} for your ${PIECE_NAME[l.piece]} on ${l.square}`))}.`,
  /** No detector fired: an honest statement that makes no positional claim. */
  'reason.none': () => 'No simple board pattern found for this move.',

  // ---- why a move lost value (T-313: board facts confirmed by a detector, engine lines) --
  // At most ONE of these is shown per move (explain.ts REASON_ORDER).
  /** `move`: the mating move (mate in 1) or the first move of the engine's mating line. */
  'tactic.allows-mate': (i: { moves: number; move: string }) =>
    `After your move, your opponent has ${mateIn(i.moves)} with ${i.move}.`,
  /** `move`: the first move of the engine's mating line (null: not known). */
  'tactic.misses-mate': (i: { moves: number; move: string | null }) =>
    `Before your move, you had ${mateIn(i.moves)}${i.move ? ` with ${i.move}` : ''}.`,
  /** `captureSan` is the engine's own reply; `attacker`: the replying piece and its square. */
  'tactic.hanging': (i: Target & { captureSan: string; attacker: PieceOn }) =>
    i.undefended
      ? `Your ${PIECE_NAME[i.piece]} on ${i.square} is undefended, and your opponent takes it with ${i.captureSan}.`
      : `Your ${PIECE_NAME[i.piece]} on ${i.square} is attacked by ${pieceOn(i.attacker)}, and your opponent takes it with ${i.captureSan}.`,
  /** `captureSan` is the engine's best move in the position before. */
  'tactic.missed-capture': (i: Target & { captureSan: string }) =>
    i.undefended
      ? `Before your move, you had ${i.captureSan}, taking ${target(i)}.`
      : `Before your move, you had ${i.captureSan}, taking ${pieceOn(i)} with your ${PIECE_NAME[sanPiece(i.captureSan)]}.`,
  'tactic.only-defender': (i: { defender: PieceOn; target: { piece: PieceSymbol | null; square: string }; played: string; reply: string }) =>
    `Your ${PIECE_NAME[i.defender.piece]} on ${i.defender.square} was the one defender of ${ownTarget(i.target)}, and after ${i.played} your opponent plays ${i.reply}.`,
  'tactic.only-defender-pinned': (i: { defender: PieceOn; pinner: PieceOn; target: { piece: PieceSymbol | null; square: string } }) =>
    `Your ${PIECE_NAME[i.defender.piece]} on ${i.defender.square} is the one defender of ${ownTarget(i.target)}, and ${pieceOn(i.pinner)} pins it to your king.`,
  'tactic.threat-allowed': (i: { reply: string; piece: PieceSymbol; targets: readonly PieceOn[] }) =>
    `After your move, your opponent plays ${i.reply}, and the ${PIECE_NAME[i.piece]} hits ${list(i.targets.map((t) => `your ${PIECE_NAME[t.piece]} on ${t.square}`))}.`,

  // ---- engine data ---------------------------------------------------------
  'engine.top': () => "You play the engine's best move here.",
  'engine.prefers': (i: { san: string; line: readonly string[] }) =>
    `The engine's move here is ${i.san}${i.line.length > 0 ? `, with the line ${i.line.join(' ')}` : ''}.`,
  /** The eval swing of an inaccuracy or worse (engine scores, White's view, same labels as the eval bar). */
  'engine.swing': (i: { before: string; after: string }) => `Engine eval: ${i.before} before your move, ${i.after} after it (White's view).`,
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

/**
 * Coach-tone templates (T-313): second person, concrete pieces and squares.
 * Every sentence they render is run through the coach-note lint and word
 * rules (src/coach/notes/lint.ts, words.ts) in src/coach/coachTone.test.ts.
 * `entry`: the sentence is about the engine's better move (it is linted as an
 * ifDeviates entry for that move, with the engine's line before the move as
 * its stored line); `main`: about the move played and the board after it.
 */
export const COACH_TONE_TEMPLATES: Readonly<Partial<Record<TemplateId, 'main' | 'entry'>>> = {
  'detect.checkmate': 'main',
  'detect.check': 'main',
  'detect.castles': 'main',
  'detect.recaptures': 'main',
  'detect.captures': 'main',
  'detect.threat': 'main',
  'detect.pawn-break': 'main',
  'detect.develops': 'main',
  'detect.attacks': 'main',
  'detect.defends': 'main',
  'detect.centre': 'main',
  'detect.opens-line': 'main',
  'tactic.allows-mate': 'main',
  'tactic.misses-mate': 'entry',
  'tactic.hanging': 'main',
  'tactic.missed-capture': 'entry',
  'tactic.only-defender': 'main',
  'tactic.only-defender-pinned': 'main',
  'tactic.threat-allowed': 'main',
  'engine.top': 'main',
  'engine.prefers': 'entry',
}

/**
 * Data and status lines, not coach prose (T-313): explorer numbers and book
 * moves, engine numbers and full engine lines, honest "not determined" /
 * "not evaluated" status lines (they need a negation the coach vocabulary
 * does not have), and the plan tag, whose text is a verbatim cited quote.
 * These are not run through the coach lint (digits, quotes and negations
 * would fail it by design).
 */
export const DATA_TEMPLATES: readonly TemplateId[] = [
  'book.in',
  'book.left',
  'book.share',
  'book.deviation',
  'book.none',
  'reason.none',
  'engine.swing',
  'engine.no-tactic',
  'engine.details',
  'status.not-evaluated',
  'plan.on',
  'plan.neutral',
  'plan.against',
]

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
