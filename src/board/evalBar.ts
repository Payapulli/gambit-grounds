/**
 * Eval bar maths (T-216). Pure functions, no React.
 *
 * Input is an evaluation from White's point of view: centipawns, a forced mate
 * (`mate` > 0: White mates in that many moves, < 0: Black mates), or a game
 * that is already checkmate (`mated`: the colour that has been checkmated).
 *
 * Formula (docs/DECISIONS.md D41): White's share of the bar, in percent, is
 *   50 + 45 * tanh(cp / 400)
 * tanh is smooth, odd and monotonic, so 0 cp is exactly 50 %, f(-x) = 100 - f(x),
 * and the share approaches but never passes 5 % .. 95 % (the explicit clamp
 * only guards float rounding). 100 cp is about 61 %, 300 cp about 80 %. Mate
 * for White is 100 %, mate for Black 0 %, so a mate is always visibly beyond
 * any centipawn score.
 */
import type { Color } from '../chess/game'

export type BarEval = { cp: number } | { mate: number } | { mated: Color }

export const BAR_MIN = 5
export const BAR_MAX = 95
const CP_SCALE = 400

/** White's share of the bar, 0..100. */
export function whiteShare(e: BarEval): number {
  if ('mated' in e) return e.mated === 'w' ? 0 : 100
  if ('mate' in e) return e.mate > 0 ? 100 : 0
  const share = 50 + ((BAR_MAX - 50) * Math.tanh(e.cp / CP_SCALE))
  return Math.min(BAR_MAX, Math.max(BAR_MIN, share))
}

/** Who is ahead: used for the bar's number position and the aria text. */
export function leader(e: BarEval): Color | null {
  if ('mated' in e) return e.mated === 'w' ? 'b' : 'w'
  if ('mate' in e) return e.mate > 0 ? 'w' : e.mate < 0 ? 'b' : null
  if (evalLabel(e) === '0.0') return null
  return e.cp > 0 ? 'w' : 'b'
}

/** Short label: +0.3, -1.2, 0.0, M3, -M2 (checkmate: 1-0 / 0-1). */
export function evalLabel(e: BarEval): string {
  if ('mated' in e) return e.mated === 'w' ? '0-1' : '1-0'
  if ('mate' in e) return e.mate < 0 ? `-M${-e.mate}` : `M${e.mate}`
  const pawns = Math.round(e.cp / 10) / 10
  if (pawns === 0) return '0.0'
  return `${pawns > 0 ? '+' : '-'}${Math.abs(pawns).toFixed(1)}`
}

/** Accessible name, e.g. "Evaluation +0.3, White better". */
export function evalAria(e: BarEval | null): string {
  if (e === null) return 'Evaluation not available'
  if ('mated' in e) return `Checkmate, ${e.mated === 'w' ? 'Black' : 'White'} wins`
  if ('mate' in e) {
    const n = Math.abs(e.mate)
    return `Evaluation ${evalLabel(e)}, ${e.mate > 0 ? 'White' : 'Black'} mates in ${n}`
  }
  const who = leader(e)
  return `Evaluation ${evalLabel(e)}, ${who === null ? 'equal' : who === 'w' ? 'White better' : 'Black better'}`
}
