/**
 * Pure presentation helpers for move feedback (labels, symbols, move names).
 * The symbols are the usual chess annotation marks; each label is always
 * shown with its word too, so colour is never the only signal.
 */
import type { MoveClass } from '../coach/classify'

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

/** "3. Nf3" for White's move at ply 5, "3... Nc6" for Black's at ply 6. */
export function moveName(ply: number, san: string): string {
  const n = Math.ceil(ply / 2)
  return `${n}${ply % 2 === 1 ? '.' : '...'} ${san}`
}
