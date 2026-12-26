/**
 * The engine numbers on the Daily Lines result card (T-607), so every verdict
 * can be checked: the engine eval after your move and the eval of the
 * position before it (= the engine's best line, with its best move), in plain
 * pawns from White's view (the eval bar format) and as a win chance for you.
 *
 * Win chance = the Lichess winning-chances formula (scalachess eval.scala,
 * the same function classify.ts uses for the labels) mapped to percent:
 * 50 + 50 * winningChances(cp), cp from your view; a forced mate is 100 % for
 * the mating side and 0 % for the other. Pure, no engine.
 */
import type { Color } from 'chess.js'
import { evalLabel } from '../board/evalBar'
import { toPov, winningChances, type Eval } from './classify'

export interface DrillEvals {
  /** The side that played the judged move. */
  mover: Color
  /** Engine eval of the position before your move (its best line), White's view. */
  best: Eval
  /** Engine eval of the position after your move, White's view. */
  played: Eval
  /** The engine's best move (SAN) before your move, or null when not known. */
  bestSan: string | null
}

/** Win chance in whole percent for `side` (Lichess formula; mates 100 / 0). */
export function winChancePct(e: Eval, side: Color): number {
  const p = toPov(e, side)
  if ('mateGiven' in p) return 100
  if ('mated' in p) return 0
  if ('mate' in p) return p.mate > 0 ? 100 : 0
  return Math.round(50 + 50 * winningChances(p.cp))
}

/** Centipawns your move is below the best line, from your view (best minus yours); null when a score is a mate. */
export function lossForMoverCp(ev: DrillEvals): number | null {
  const b = toPov(ev.best, ev.mover)
  const p = toPov(ev.played, ev.mover)
  if (!('cp' in b) || !('cp' in p)) return null
  return b.cp - p.cp
}

export interface DrillEvalText {
  scale: string
  played: string
  best: string
  /** Null when a mate score makes a pawn difference meaningless. */
  difference: string | null
}

/** The card lines. `moveLabel` turns a SAN into the numbered move ("3.f4"). */
export function drillEvalText(ev: DrillEvals, playedSan: string, moveLabel: (san: string) => string): DrillEvalText {
  const you = (e: Eval) => `${evalLabel(e)} (win chance for you ${winChancePct(e, ev.mover)}%)`
  const loss = lossForMoverCp(ev)
  let difference: string | null = null
  if (loss !== null) {
    const pawns = Math.round(loss / 10) / 10
    difference = pawns > 0 ? `Your move is ${pawns.toFixed(1)} pawns below the best move for you.` : 'Your move scores the same as the best move.'
  }
  return {
    scale: "Evaluations in pawns from White's view (+ = White better), Stockfish in your browser.",
    played: `Your move ${moveLabel(playedSan)}: ${you(ev.played)}`,
    best: ev.bestSan ? `Engine's best move ${moveLabel(ev.bestSan)}: ${you(ev.best)}` : `Best line before your move: ${you(ev.best)}`,
    difference,
  }
}
