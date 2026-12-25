/**
 * View mapping for the engine-lines box and the board arrows (T-224).
 * Pure: it only formats what the session's top-lines result holds (engine
 * numbers, T-222); nothing is invented here.
 */
import type { Color, Square } from '../chess/game'
import { formatLine, isDimmed, lineEvalLabel, type TopLinesResult } from '../coach/topLines'
import { displaySquares } from './view'

export interface LineRow {
  uci: string
  san: string
  from: Square
  to: Square
  promotion?: 'q' | 'r' | 'b' | 'n'
  /** Eval from White's view: '+0.4', '-1.2', '0.0', 'M5', '-M3'. */
  eval: string
  /** More than 50 cp worse than the best line for the side to move. */
  dimmed: boolean
  /** First moves of the line with move numbers. */
  text: string
  /** The collapsed row's moves: the first COLLAPSED_PLIES plies of `text` (T-302). */
  collapsed: string
}

/** Plies shown in a collapsed engine-line row; the expanded row shows the whole line. */
export const COLLAPSED_PLIES = 3

export function lineRows(result: TopLinesResult): LineRow[] {
  if (result.lines.length === 0) return []
  const best = result.lines[0].scoreStm
  return result.lines.map((l) => ({
    uci: l.uci,
    san: l.san,
    from: l.uci.slice(0, 2) as Square,
    to: l.uci.slice(2, 4) as Square,
    promotion: l.uci.length > 4 ? (l.uci[4] as LineRow['promotion']) : undefined,
    eval: lineEvalLabel(l.score),
    dimmed: isDimmed(best, l.scoreStm),
    text: formatLine(result.fen, l.pv),
    collapsed: formatLine(result.fen, l.pv.slice(0, COLLAPSED_PLIES)),
  }))
}

/** Centre of a square in board units (0..8, x right, y down) for the given orientation. */
export function squareCentre(sq: Square, bottom: Color): { x: number; y: number } {
  const i = displaySquares(bottom).indexOf(sq)
  return { x: (i % 8) + 0.5, y: Math.floor(i / 8) + 0.5 }
}

export interface ArrowSpec {
  uci: string
  x1: number
  y1: number
  x2: number
  y2: number
  /** The best line is prominent, the others subtle. */
  best: boolean
}

/** Arrows for the rows (best first), in board units. */
export function arrowSpecs(rows: readonly LineRow[], bottom: Color): ArrowSpec[] {
  return rows.map((r, i) => {
    const a = squareCentre(r.from, bottom)
    const b = squareCentre(r.to, bottom)
    return { uci: r.uci, x1: a.x, y1: a.y, x2: b.x, y2: b.y, best: i === 0 }
  })
}
