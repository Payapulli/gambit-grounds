/**
 * T-303: rows of the Explore tab, from the bundled explorer snapshot (no network).
 * Share = move games / node total (both colours); rows sorted by game count.
 */
import { explorerUciToStandard } from '../chess/explorerUci'
import type { PromotionPiece, Square } from '../chess/game'
import { lookupTheory, THEORY_DATABASE } from '../openings/explorer'
import type { TheoryResult } from '../openings/explorer'
import source from '../../data/raw/explorer/SOURCE.json'

export interface ExploreRow {
  san: string
  uci: string
  games: number
  percentText: string
  whitePct: number
  drawPct: number
  blackPct: number
}

export interface BoardMove {
  from: Square
  to: Square
  promotion?: PromotionPiece
}

/** Whole-number White/draw/Black percentages that add up to 100. */
function resultPcts(w: number, d: number, b: number): [number, number, number] {
  const n = w + d + b
  if (n === 0) return [0, 0, 0]
  const white = Math.round((w / n) * 100)
  const black = Math.round((b / n) * 100)
  return [white, Math.max(0, 100 - white - black), black]
}

export function exploreRows(t: TheoryResult): ExploreRow[] {
  return [...t.moves]
    .sort((a, b) => b.games - a.games)
    .map((m) => {
      const [whitePct, drawPct, blackPct] = resultPcts(m.white, m.draws, m.black)
      return { san: m.san, uci: m.uci, games: m.games, percentText: `${m.percent.toFixed(1)}%`, whitePct, drawPct, blackPct }
    })
}

export function exploreView(fen: string): { rows: ExploreRow[] } {
  const t = lookupTheory(fen)
  return { rows: t.inTree ? exploreRows(t) : [] }
}

export function exploreSource(): string {
  return `Source: ${THEORY_DATABASE} (explorer snapshot, ${source.fetched})`
}

/** Board move for a snapshot UCI played in `fen` (Lichess writes castling as king takes rook; translated for a king only, T-420). */
export function uciToMove(fen: string, raw: string): BoardMove {
  const uci = explorerUciToStandard(fen, raw)
  return {
    from: uci.slice(0, 2) as Square,
    to: uci.slice(2, 4) as Square,
    ...(uci.length > 4 ? { promotion: uci[4] as PromotionPiece } : {}),
  }
}
