/**
 * Top-3 engine lines (T-222): pure helpers, no engine, no React.
 *
 * A top-lines result comes from one MultiPV search (TOP_LINES_BUDGET in
 * session.ts) through `Analysis.topLines` (src/engine/engine.ts). Every number
 * here is the engine's; nothing is invented. These helpers only convert and
 * format:
 * - `lineEvalLabel`: the eval from White's point of view, as the eval bar
 *   writes it ('+0.4', '-1.2', '0.0', 'M5', '-M3').
 * - `stmValue`: a score from the side to move's view as one comparable
 *   number; a forced mate ranks beyond any centipawn score (a faster mate for
 *   the side to move ranks higher, a faster mate against it lower).
 * - `isDimmed`: a line more than DIM_CP centipawns worse than the best line,
 *   for the side to move. Two forced mates for the side to move (or two
 *   against it) are never dimmed against each other; a mate against a cp
 *   score always differs by more than DIM_CP.
 * - `pvPreview` / `formatLine`: the first plies of a line, with move numbers.
 */
import { Chess } from 'chess.js'
import type { Analysis, EngineLine } from '../engine/engine'
import type { Score } from '../engine/uci'
import { evalLabel } from '../board/evalBar'

/** Lines in a top-lines search (UCI MultiPV). */
export const TOP_LINES_COUNT = 3
/** A line more than this many centipawns worse than the best (side to move's view) is shown dimmed. */
export const DIM_CP = 50
/** Plies of each line kept for display (at least 4 when the engine's line is that long). */
export const TOP_LINE_PV_PLIES = 6

/** One line of the top-lines result the session exposes. */
export interface TopLine {
  /** First move, UCI (e2e4, e7e8q). */
  uci: string
  /** First move, SAN. */
  san: string
  /** Engine score from the side to move's view. */
  scoreStm: Score
  /** The same score from White's view. */
  score: Score
  /** The line's first plies in SAN (starts with `san`; up to TOP_LINE_PV_PLIES). */
  pv: string[]
}

/** Top lines of one position. */
export interface TopLinesResult {
  fen: string
  /** Depth of the engine iteration the lines come from. */
  depth: number
  /** Up to TOP_LINES_COUNT lines, best first. */
  lines: TopLine[]
}

/** Comparable value of a side-to-move score: mates beyond any cp score. */
export function stmValue(s: Score): number {
  if ('cp' in s) return s.cp
  // mate N > 0: the side to move mates (sooner is better); N < 0: it is mated (sooner is worse).
  if (s.mate > 0) return 1_000_000 - s.mate
  if (s.mate < 0) return -1_000_000 - s.mate
  return -1_000_000 // mate 0: the side to move is mated
}

/** Whether `line` is more than DIM_CP worse than `best` for the side to move. */
export function isDimmed(best: Score, line: Score): boolean {
  const b = stmValue(best)
  const l = stmValue(line)
  const bothMateFor = 'mate' in best && 'mate' in line && Math.sign(best.mate) === Math.sign(line.mate)
  if (bothMateFor) return false
  return b - l > DIM_CP
}

/** The eval label from White's view: '+0.4', '-1.2', '0.0', 'M5', '-M3' (same as the eval bar). */
export function lineEvalLabel(whiteScore: Score): string {
  return evalLabel(whiteScore)
}

/** The first `plies` moves of a SAN line. */
export function pvPreview(pv: readonly string[], plies: number = TOP_LINE_PV_PLIES): string[] {
  return pv.slice(0, Math.max(0, plies))
}

/**
 * A SAN line with move numbers, starting from `fen`: "4. Nf3 Nc6 5. Bb5" or,
 * with Black to move, "4... Nc6 5. Bb5".
 */
export function formatLine(fen: string, sans: readonly string[]): string {
  const parts = fen.trim().split(/\s+/)
  const blackToMove = parts[1] === 'b'
  let moveNo = Number.parseInt(parts[5] ?? '1', 10)
  if (!Number.isFinite(moveNo) || moveNo < 1) moveNo = 1
  const out: string[] = []
  let white = !blackToMove
  sans.forEach((san, i) => {
    if (white) out.push(`${moveNo}. ${san}`)
    else out.push(i === 0 ? `${moveNo}... ${san}` : san)
    if (!white) moveNo++
    white = !white
  })
  return out.join(' ')
}

/** Convert an engine line to the session's TopLine (keeps TOP_LINE_PV_PLIES plies). */
export function toTopLine(l: EngineLine): TopLine {
  return { uci: l.move.uci, san: l.move.san, scoreStm: l.scoreStm, score: l.score, pv: pvPreview(l.pv) }
}

/**
 * The session's result for `fen` from a MultiPV analysis, or null when the
 * engine gave no complete set of lines (fewer than min(TOP_LINES_COUNT,
 * legal moves) or none at all).
 */
export function topLinesResult(fen: string, a: Analysis): TopLinesResult | null {
  const t = a.topLines
  if (!t) return null
  const want = Math.min(TOP_LINES_COUNT, new Chess(fen).moves().length)
  if (want === 0 || t.lines.length !== want) return null
  return { fen, depth: t.depth, lines: t.lines.map(toTopLine) }
}
