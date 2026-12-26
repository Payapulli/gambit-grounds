import type { MoveClass } from '../coach/classify'
import type { AttemptResult } from '../progress/types'

/** Result label, symbol and colour class; the word is always shown, colour is never the only signal. */
export const RESULT_META: Record<AttemptResult, { name: string; symbol: string; className: string }> = {
  correct: { name: 'Correct', symbol: '\u2713', className: 'drill-correct' },
  playable: { name: 'Playable, not your line', symbol: '!?', className: 'drill-playable' },
  mistake: { name: 'Mistake', symbol: '?', className: 'drill-mistake' },
}

/** Shown for a playable move the engine classes as an inaccuracy (T-607). */
export const PLAYABLE_INACCURACY_NAME = 'Playable, a little worse'

/** The result word on the card: a playable inaccuracy reads "Playable, a little worse" (T-607); otherwise RESULT_META. */
export function resultName(result: AttemptResult, engineClass: MoveClass | null): string {
  if (result === 'playable' && engineClass === 'inaccuracy') return PLAYABLE_INACCURACY_NAME
  return RESULT_META[result].name
}
