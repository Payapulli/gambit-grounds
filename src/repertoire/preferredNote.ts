/**
 * The plain note shown for an owner-preferred move in Daily Lines (T-606).
 *
 * A preferred move is always accepted, but nothing is hidden: when the engine
 * rule alone would not accept it, the note states the engine's real verdict
 * from the RECORDED D44 search (depth 16): which moves Stockfish prefers and
 * by about how many centipawns, with both evaluations from your view. Every
 * number and name comes from the tree data (LineItem.preferred): the snapshot
 * share and opening name, and the recorded engine lines. No invented claims.
 */
import type { Score } from '../engine/uci'
import type { BookInfo } from '../coach/classify'
import { THEORY_DATABASE } from '../openings/explorer'
import { isPreferredMove } from './openings'
import type { LineItem, PreferredMove } from './types'

/** "+0.10", "-0.19", "0.00", "mate in 3", "mated in 2" (your view). */
export function formatScore(s: Score): string {
  if ('mate' in s) return s.mate > 0 ? `mate in ${s.mate}` : `mated in ${Math.abs(s.mate)}`
  const p = s.cp / 100
  return p === 0 ? '0.00' : `${p > 0 ? '+' : '-'}${Math.abs(p).toFixed(2)}`
}

/** "Nf3", "Nf3 or Bc4", "Nf3, Bc4 or d4". */
function orList(xs: string[]): string {
  return xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} or ${xs[xs.length - 1]}`
}

function moveLabel(item: LineItem, san: string): string {
  const white = item.fen.split(' ')[1] === 'w'
  return `${item.moveNumber}${white ? '.' : '...'}${san}`
}

/** The PreferredMove of `san` at `item`, or null when the move is not preferred there. */
export function preferredMoveOf(item: LineItem, san: string): PreferredMove | null {
  return item.preferred?.find((p) => p.san === san) ?? null
}

/**
 * The note for playing `san` at `item`, or null when the move is not a
 * preferred move the engine rule alone would reject (then nothing needs
 * explaining: the engine accepts it too).
 */
export function preferredNote(item: LineItem, san: string): string | null {
  const p = preferredMoveOf(item, san)
  if (!p || p.engineAccepted) return null
  const label = moveLabel(item, san)
  const pct = Math.round(p.share * 100)
  const what = [p.name, p.games > 0 ? `played in ${pct}% of ${THEORY_DATABASE} games here` : null].filter((x): x is string => x !== null).join(', ')
  const head = `${label} is your repertoire choice${what ? ` (${what})` : ''}.`
  const top = p.engineTop.map((l) => l.san).filter((x) => x !== san)
  const best = p.engineTop[0]?.scoreStm
  if (!best || top.length === 0) return head
  if (p.scoreStm === null) return `${head} Stockfish at depth 16 prefers ${orList(top)}; there is no evaluation of ${label} in the recorded data.`
  const evals = `after ${label}: ${formatScore(p.scoreStm)} for you; its best line: ${formatScore(best)}`
  if ('cp' in p.scoreStm && 'cp' in best) {
    const behind = best.cp - p.scoreStm.cp
    if (behind <= 0) return `${head} Stockfish at depth 16 ranks ${orList(top)} higher but scores ${label} about the same (${evals}).`
    return `${head} Stockfish at depth 16 prefers ${orList(top)} by about ${behind} cp (${evals}).`
  }
  return `${head} Stockfish at depth 16 prefers ${orList(top)} (${evals}).`
}

/**
 * Explorer and drill book status (T-606): a move on a preferred line of the
 * repertoire shows as a book move; anything else is unchanged.
 */
export function withPreferredBook(info: BookInfo, fenBefore: string, san: string): BookInfo {
  if (info.status === 'in-book' || !isPreferredMove(fenBefore, san)) return info
  return { ...info, status: 'in-book' }
}
