/**
 * Pure presentation helpers for move feedback (labels, symbols, move names).
 * The symbols are the usual chess annotation marks; each label is always
 * shown with its word too, so colour is never the only signal.
 */
import type { MoveClass } from '../coach/classify'
import type { Sentence } from '../coach/templates'

export interface LabelMeta {
  name: string
  symbol: string
  className: string
}

export const LABEL_META: Record<MoveClass, LabelMeta> = {
  book: { name: 'Book', symbol: 'Bk', className: 'label-book' },
  good: { name: 'Good', symbol: '\u2713', className: 'label-good' },
  inaccuracy: { name: 'Inaccuracy', symbol: '?!', className: 'label-inaccuracy' },
  mistake: { name: 'Mistake', symbol: '?', className: 'label-mistake' },
  blunder: { name: 'Blunder', symbol: '??', className: 'label-blunder' },
}

export const NOT_EVALUATED_META: LabelMeta = { name: 'Not evaluated', symbol: '\u2013', className: 'label-none' }

/** The feedback card's slots (T-208), built from the composer's sentences. */
export interface CardSlots {
  /** Book-data sentences (book.*), shown as a small context line above the reason; empty when a book sentence is the reason. */
  book: Sentence[]
  /** At most one primary reason sentence: null when there are no sentences, or for an inaccuracy or worse without a confirmed reason (T-313). */
  reason: Sentence | null
  /** The "Idea" line (a sentence with idea provenance), or null: the slot is then hidden. */
  idea: Sentence | null
  /** The single better alternative (engine.prefers), or null. */
  alternative: Sentence | null
  /** The eval swing of an inaccuracy or worse (engine.swing, T-313), or null. */
  swing: Sentence | null
  /** Every other sentence (e.g. the engine verdict, further tactics), in composer order, for the collapsed "More" region. */
  more: Sentence[]
}

/**
 * Reason priority, highest first. The first group that has a sentence gives
 * the reason; within a group the composer's order decides.
 * 1. tactic.*: why the move lost value (a verified board fact or engine mate).
 * 2. status.not-evaluated: why the badge is "Not evaluated".
 * 3. detect.*: what the move does (a verified detector fact).
 * 4. engine.top / engine.no-tactic: the engine verdict.
 * 5. reason.none: no simple pattern found.
 * 6. book.*: only when nothing else exists (the book line is then not repeated).
 */
export const REASON_PRIORITY: readonly ((s: Sentence) => boolean)[] = [
  (s) => s.templateId.startsWith('tactic.'),
  (s) => s.templateId === 'status.not-evaluated',
  (s) => s.templateId.startsWith('detect.'),
  (s) => s.templateId === 'engine.top' || s.templateId === 'engine.no-tactic',
  (s) => s.templateId === 'reason.none',
  (s) => s.templateId.startsWith('book.'),
]

/**
 * Split the composer's sentences into the card slots. No sentence is lost or
 * repeated: every input sentence lands in exactly one slot.
 *
 * T-313: an inaccuracy or worse carries an eval swing. Its reason slot holds
 * only a confirmed reason (a tactic.* sentence); without one the reason slot
 * stays empty, so the card shows only the eval swing and the engine's better
 * move, and what the move does goes to "More" (no guessed reason).
 */
export function cardSlots(sentences: readonly Sentence[]): CardSlots {
  const idea = sentences.find((s) => s.provenance.kind === 'idea') ?? null
  const alternative = sentences.find((s) => s.templateId === 'engine.prefers') ?? null
  const swing = sentences.find((s) => s.templateId === 'engine.swing') ?? null
  const rest = sentences.filter((s) => s !== idea && s !== alternative && s !== swing)
  let reason: Sentence | null = null
  const priority = swing ? REASON_PRIORITY.slice(0, 1) : REASON_PRIORITY
  for (const matches of priority) {
    reason = rest.find(matches) ?? null
    if (reason) break
  }
  if (!swing) reason ??= rest[0] ?? null
  const book = rest.filter((s) => s !== reason && s.templateId.startsWith('book.'))
  const more = rest.filter((s) => s !== reason && !book.includes(s))
  return { book, reason, idea, alternative, swing, more }
}

/** "3. Nf3" for White's move at ply 5, "3... Nc6" for Black's at ply 6. */
export function moveName(ply: number, san: string): string {
  const n = Math.ceil(ply / 2)
  return `${n}${ply % 2 === 1 ? '.' : '...'} ${san}`
}
