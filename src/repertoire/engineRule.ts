/**
 * The engine acceptance rule of the line trees (D44/T-401), in its own module
 * so the tree builder (tree.ts) and the unusual-reply builder (unusual.ts,
 * T-661) share it without an import cycle. tree.ts re-exports both names.
 */
import type { Score } from '../engine/uci'

/** Accepted: within this many centipawns of the engine's best line. */
export const ACCEPT_MAX_CP_LOSS = 50

export function isMate(s: Score): s is { mate: number } {
  return 'mate' in s
}

/**
 * Whether a move with side-to-move score `s` is accepted against the best
 * line's score `best` (both side-to-move view). Mate: if the best line mates
 * for the side to move, only mating lines are accepted (any mate length); a
 * line in which the side to move gets mated is never accepted.
 */
export function acceptedScore(s: Score, best: Score): boolean {
  if (isMate(s) && s.mate <= 0) return false // the side to move gets mated
  if (isMate(best) && best.mate > 0) return isMate(s) && s.mate > 0
  if (isMate(best)) return false // best line loses by mate: nothing is acceptable
  if (isMate(s)) return true // mate for the side to move beats any cp (cannot happen below a cp best)
  return s.cp >= best.cp - ACCEPT_MAX_CP_LOSS
}
