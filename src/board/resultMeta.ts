import type { AttemptResult } from '../progress/types'

/** Result label, symbol and colour class; the word is always shown, colour is never the only signal. */
export const RESULT_META: Record<AttemptResult, { name: string; symbol: string; className: string }> = {
  correct: { name: 'Correct', symbol: '\u2713', className: 'drill-correct' },
  playable: { name: 'Playable, not your line', symbol: '!?', className: 'drill-playable' },
  mistake: { name: 'Mistake', symbol: '?', className: 'drill-mistake' },
}
