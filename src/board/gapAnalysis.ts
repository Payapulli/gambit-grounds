/**
 * Engine ideas for one gap position (T-508). No React: one MultiPV 3 search at
 * the existing TOP_LINES_BUDGET (no new budget), turned into rows by the
 * existing topLinesResult / lineRows. dispose() cancels the search and
 * releases the engine worker (as the session does); it is safe to call twice.
 */
import { TOP_LINES_BUDGET } from '../coach/session'
import { TOP_LINES_COUNT, topLinesResult } from '../coach/topLines'
import type { Analysis, Budget, AnalyseOptions } from '../engine/engine'
import { isCancelled } from '../engine/engine'
import { lineRows, type LineRow } from './linesView'

/** The part of Engine this needs (tests pass a fake). */
export interface GapEngine {
  analyse(fen: string, budget?: Budget, options?: AnalyseOptions): Promise<Analysis>
  dispose(): void
}

export type GapAnalysisState = { kind: 'loading' } | { kind: 'ready'; rows: LineRow[] } | { kind: 'failed' }

export class GapAnalysis {
  private engine: GapEngine | null
  private disposed = false

  constructor(
    createEngine: () => GapEngine,
    private readonly fen: string,
    private readonly onState: (s: GapAnalysisState) => void,
  ) {
    this.engine = createEngine()
  }

  start(): void {
    const engine = this.engine
    if (!engine || this.disposed) return
    this.onState({ kind: 'loading' })
    engine
      .analyse(this.fen, TOP_LINES_BUDGET, { multiPv: TOP_LINES_COUNT })
      .then((a) => {
        if (this.disposed) return
        const result = topLinesResult(this.fen, a)
        this.onState(result ? { kind: 'ready', rows: lineRows(result) } : { kind: 'failed' })
      })
      .catch((e: unknown) => {
        if (this.disposed || isCancelled(e)) return
        this.onState({ kind: 'failed' })
      })
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.engine?.dispose()
    this.engine = null
  }
}

/** "3 games: 2 won, 0 drawn, 1 lost (score 67%)" or the not-yet-seen text. */
export function recordText(g: { games: number; wins: number; draws: number; losses: number; scoreRate: number | null }): string {
  if (g.games === 0) return 'Not yet seen in your games'
  const rate = g.scoreRate === null ? 'n/a' : `${Math.round(g.scoreRate * 100)}%`
  return `${g.games} ${g.games === 1 ? 'game' : 'games'}: ${g.wins} won, ${g.draws} drawn, ${g.losses} lost (score ${rate})`
}
