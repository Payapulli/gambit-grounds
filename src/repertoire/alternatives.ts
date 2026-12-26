/**
 * The moves shown after a missed drill move (T-601, D50): the correct moves
 * and the OTHER playable moves of the position. Pure, no engine at runtime:
 * every number comes from recorded data (D17/D45/D46: engine analysis or
 * explorer data only, no invented text).
 *
 * - Correct moves = the item's accepted moves, main first (expectedMoves in
 *   drill.ts; the main move alone when the engine disagrees with every
 *   candidate).
 * - Other playable moves = the union of
 *   (a) the RECORDED engine top lines of the position (MultiPV 3, the D44
 *       budget, data/repertoire/<id>.engine.json) that are within
 *       ALT_MAX_CP_LOSS centipawns of the best line from the side-to-move
 *       view (the same rule as the tree's ACCEPT_MAX_CP_LOSS and the top-lines
 *       dimming: a mating best line keeps only mating lines), and
 *   (b) the explorer candidates of the position (the tree node's
 *       `candidates`: every move with share >= 5 %, CANDIDATE_MIN_SHARE_PCT,
 *       plus since T-606 any owner-preferred move whatever its share; a
 *       preferred move is accepted, so it is a correct move and removed below),
 *   minus the correct moves and minus the move you played (shown on its own).
 * - Order: engine moves in engine order, then explorer-only moves by share
 *   (most played first; ties by SAN).
 * - Label: the engine eval from White's view as the eval bar writes it
 *   ("engine +0.3") when the move is one of the recorded top lines (whatever
 *   its loss), and the explorer share ("12.5% of games") when the move is a
 *   candidate; both when both are known. Nothing else.
 */
import { lineEvalLabel, stmValue } from '../coach/topLines'
import type { Score } from '../engine/uci'
import type { Candidate, RepertoireEnginePosition } from './types'
import { ACCEPT_MAX_CP_LOSS } from './tree'

/** Loss limit for an engine move to count as playable (side-to-move view, centipawns). */
export const ALT_MAX_CP_LOSS = ACCEPT_MAX_CP_LOSS

export interface AlternativeMove {
  san: string
  uci: string
  /** Engine eval from White's view ("+0.3", "M2"), or null when the move is not in the recorded top lines. */
  evalLabel: string | null
  /** Engine score from White's view, or null. */
  score: Score | null
  /** Explorer share in percent (one decimal), or null when the move is not a >= 5 % candidate. */
  sharePct: number | null
  /** Explorer games of the move, or null. */
  games: number | null
  /** Why it is listed: within the engine limit, a popular explorer move, or both. */
  source: 'engine' | 'explorer' | 'both'
}

export interface AlternativesInput {
  /** The correct moves already listed (SAN). */
  correct: readonly string[]
  /** The move you played (SAN): shown on its own, never in this list. */
  played: string
  /** The tree node's explorer candidates (share >= 5 %). */
  candidates: readonly Candidate[]
  /** The recorded engine search of the position, or null when there is none. */
  engine: Pick<RepertoireEnginePosition, 'lines'> | null
}

/** Whether `line` is within ALT_MAX_CP_LOSS of `best` (side-to-move scores). */
export function withinEngineLimit(best: Score, line: Score): boolean {
  const bestMates = 'mate' in best && best.mate > 0
  if (bestMates) return 'mate' in line && line.mate > 0
  if ('mate' in line && line.mate <= 0) return false
  return stmValue(best) - stmValue(line) <= ALT_MAX_CP_LOSS
}

function pct(share: number): number {
  return Math.round(share * 1000) / 10
}

/** The other playable moves of a missed position (see the header). */
export function otherPlayableMoves(input: AlternativesInput): AlternativeMove[] {
  const skip = new Set([...input.correct, input.played])
  const lines = input.engine?.lines ?? []
  const best = lines[0]?.scoreStm
  const bySan = new Map<string, AlternativeMove>()
  const out: AlternativeMove[] = []
  const cand = new Map(input.candidates.map((c) => [c.san, c]))
  const engineBySan = new Map(lines.map((l) => [l.san, l]))
  if (best) {
    for (const l of lines) {
      if (skip.has(l.san) || bySan.has(l.san) || !withinEngineLimit(best, l.scoreStm)) continue
      const c = cand.get(l.san)
      const alt: AlternativeMove = {
        san: l.san,
        uci: l.uci,
        evalLabel: lineEvalLabel(l.score),
        score: l.score,
        sharePct: c ? pct(c.share) : null,
        games: c ? c.games : null,
        source: c ? 'both' : 'engine',
      }
      bySan.set(l.san, alt)
      out.push(alt)
    }
  }
  const popular = [...input.candidates].sort((a, b) => b.share - a.share || b.games - a.games || (a.san < b.san ? -1 : a.san > b.san ? 1 : 0))
  for (const c of popular) {
    if (skip.has(c.san) || bySan.has(c.san)) continue
    const l = engineBySan.get(c.san)
    const alt: AlternativeMove = {
      san: c.san,
      uci: c.uci,
      evalLabel: l ? lineEvalLabel(l.score) : null,
      score: l ? l.score : null,
      sharePct: pct(c.share),
      games: c.games,
      source: 'explorer',
    }
    bySan.set(c.san, alt)
    out.push(alt)
  }
  return out
}

/** The one-line label of an alternative: "engine +0.3", "12.5% of games" or "engine +0.3 · 12.5% of games". */
export function alternativeLabel(a: Pick<AlternativeMove, 'evalLabel' | 'sharePct'>): string {
  const parts: string[] = []
  if (a.evalLabel !== null) parts.push(`engine ${a.evalLabel}`)
  if (a.sharePct !== null) parts.push(`${a.sharePct}% of games`)
  return parts.join(' \u00b7 ')
}
