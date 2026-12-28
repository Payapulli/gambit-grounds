/**
 * The engine part of judging a drill move (T-406): the existing move feedback
 * (book lookup, `classify` via explain/moveFeedback, the explanation text and
 * the plan tag) for ONE move at a time, with the same analysis budget as
 * Explorer mode (ANALYSIS_BUDGET). It is the same pipeline as GameSession's
 * feedback task (src/coach/session.ts computeFeedback), without the bot,
 * advance-analysis loop or top-3 lines: a drill has no free analysis tools.
 *
 * - prefetch(fen): analyse your position while you think, so the feedback
 *   after your move needs one more search (the "existing 2 s budget").
 * - judge(req): analyses before/after are always run (T-607: the card shows
 *   the engine eval of your move and of the best line); a book move gets book
 *   feedback (class 'book', the engine numbers do not change it); otherwise
 *   (+ the plan tag's MultiPV check when needed) moveFeedback. Engine class =
 *   the feedback label, or null when the move could not be evaluated.
 * - The engine runs one request at a time (a new request stops the running
 *   one), so requests are serialised here: a request for the position being
 *   prefetched shares that search. A cancelled or failed search is retried
 *   once (a failed engine is replaced by a fresh one); after that the move is
 *   shown as not evaluated, never guessed.
 */
import { Chess } from 'chess.js'
import { isCancelled, isEngineFailure, type Analysis, type Budget } from '../engine/engine'
import { viennaBook, type OpeningBook } from '../openings/book'
import { explorerBook, theoryNote, type ExplorerBook } from '../openings/explorer'
import type { DrillJudge, JudgeAnswer, JudgeRequest } from '../repertoire/drill'
import { withPreferredBook } from '../repertoire/preferredNote'
import { bookInfoFromReport, engineView, resolveScore, type BookInfo, type Eval } from './classify'
import type { DrillEvals } from './drillEvals'
import { bookFeedback, moveFeedback, needsTopMoves, type FeedbackInput, type MoveFeedback } from './feedback'
import { OFF_PLAN_TOP_N } from './plan'
import type { PanelEngine } from './drillPanel'
import { ANALYSIS_BUDGET, TOP_LINES_BUDGET, type CoachEngine } from './session'
import { TOP_LINES_COUNT, topLinesResult, type TopLinesResult } from './topLines'

/** What the drill card shows for a judged move. */
export interface DrillCardDetail {
  feedback: MoveFeedback
  /** Engine eval after your move and of the best line before it (T-607); null when the engine gave none. */
  evals: DrillEvals | null
  /** The engine data of the side panel (T-706): top 3 of the position, eval after your move and after the other repertoire moves. */
  panel: PanelEngine | null
}

export interface DrillFeedbackOptions {
  createEngine: () => CoachEngine
  book?: OpeningBook
  explorer?: ExplorerBook
  budget?: Budget
}

const ATTEMPTS = 2

export class DrillFeedback implements DrillJudge<DrillCardDetail> {
  private readonly createEngine: () => CoachEngine
  private readonly book: OpeningBook
  private readonly explorer: ExplorerBook
  private readonly budget: Budget
  private engine: CoachEngine | null = null
  private readonly cache = new Map<string, Analysis>()
  private inflight: { fen: string; promise: Promise<Analysis>; engine: CoachEngine } | null = null
  private disposed = false
  private panelPending: Promise<void> | null = null
  private readonly listeners = new Set<() => void>()

  constructor(opts: DrillFeedbackOptions) {
    this.createEngine = opts.createEngine
    this.book = opts.book ?? viennaBook
    this.explorer = opts.explorer ?? explorerBook
    this.budget = opts.budget ?? ANALYSIS_BUDGET
  }

  /**
   * The engine eval of `fen` from the cache only (T-608: the Daily eval bar); null while not analysed.
   * It reads the position's own score, never a best move or candidate.
   */
  evalFor(fen: string): Eval | null {
    const a = this.cache.get(fen)
    return a ? resolveScore(fen, a.score) : null
  }

  /** Calls `cb` whenever a new analysis lands in the cache; returns the unsubscribe function. */
  onAnalysis(cb: () => void): () => void {
    this.listeners.add(cb)
    return () => {
      this.listeners.delete(cb)
    }
  }

  /** Analyse `fen` in advance (errors are ignored; judge() asks again). */
  prefetch(fen: string): void {
    if (this.disposed || this.cache.has(fen)) return
    // Wait for the panel search of the last move: the engine runs one search at a time (T-706).
    const run = () => this.analyse(fen).catch(() => {})
    if (this.panelPending) void this.panelPending.then(run)
    else void run()
  }

  async judge(req: JudgeRequest): Promise<JudgeAnswer<DrillCardDetail>> {
    const move = { from: req.uci.slice(0, 2), to: req.uci.slice(2, 4), promotion: req.uci[4] }
    // The previous move's panel search finishes first: a new request would cancel it (one search at a time).
    if (this.panelPending) await this.panelPending
    const info = this.bookInfo(req.fenBefore, move, req.san)
    // The two searches are always run (T-607): the card shows both evals even for a book move,
    // whose class still comes from the book alone.
    const before = await this.analyse(req.fenBefore)
    const after = await this.analyse(fenAfter(req.fenBefore, req.uci))
    let fb: MoveFeedback
    if (info.status === 'in-book') {
      fb = bookFeedback(req.san, info, { fenBefore: req.fenBefore, move: req.san, previous: req.previous })
    } else {
      const input: FeedbackInput = { fenBefore: req.fenBefore, playedSan: req.san, move: req.san, book: info, before, after, previous: req.previous }
      if (needsTopMoves(input)) input.topMoves = await this.topMoves(req.fenBefore)
      fb = moveFeedback(input)
    }
    // The panel's engine data (T-706) is filled in after the verdict, so the verdict is not slowed: the card
    // shows the tag and the comment at once and the top-3 rows when the search lands (a listener fires then).
    const detail: DrillCardDetail = { feedback: fb, evals: drillEvals(req.fenBefore, before, after), panel: null }
    const pending = this.panelEngine(req, after)
      .then((p) => {
        detail.panel = p
        for (const cb of this.listeners) cb()
      })
      .catch(() => {})
      .finally(() => {
        if (this.panelPending === pending) this.panelPending = null
      })
    this.panelPending = pending
    return { engineClass: fb.kind === 'evaluated' ? fb.label : null, detail }
  }

  /**
   * The side panel's engine data (T-706): a MultiPV 3 search of the position you moved in (the top-lines
   * budget), your move's eval (the search after it) and, for a repertoire move outside the top 3 that is
   * not your move, the eval after it. Anything the engine could not give stays null: never guessed.
   */
  private async panelEngine(req: JudgeRequest, after: Analysis | null): Promise<PanelEngine> {
    const top = await this.topLines(req.fenBefore)
    const shown = new Set(top?.lines.map((l) => l.san) ?? [])
    const expectedEvals: PanelEngine['expectedEvals'] = []
    for (const san of req.expected ?? []) {
      if (shown.has(san) || san === req.san) continue
      let e: Eval | null = null
      try {
        const m = new Chess(req.fenBefore).move(san)
        const a = await this.analyse(fenAfter(req.fenBefore, `${m.from}${m.to}${m.promotion ?? ''}`))
        e = a ? resolveScore(a.fen, a.score) : null
      } catch {
        e = null
      }
      expectedEvals.push({ san, eval: e })
    }
    return { top, playedEval: after ? resolveScore(after.fen, after.score) : null, expectedEvals }
  }

  /** Top 3 lines of `fen` (T-222 budget); null when the engine gave no complete set. */
  private async topLines(fen: string): Promise<TopLinesResult | null> {
    if (this.disposed) return null
    let used: CoachEngine | null = null
    try {
      this.inflight = null
      used = this.getEngine()
      const a = await used.analyse(fen, TOP_LINES_BUDGET, { multiPv: TOP_LINES_COUNT })
      return topLinesResult(fen, a)
    } catch (e) {
      if (isEngineFailure(e)) this.replaceFailed(used)
      return null
    }
  }

  dispose(): void {
    this.disposed = true
    this.inflight = null
    this.engine?.dispose()
    this.engine = null
  }

  private bookInfo(fenBefore: string, move: { from: string; to: string; promotion?: string }, san: string): BookInfo {
    const report = this.book.reportMove(fenBefore, { from: move.from, to: move.to, promotion: move.promotion as 'q' | 'r' | 'b' | 'n' | undefined })
    const base = bookInfoFromReport(report) ?? { status: 'no-book-data' as const, name: null, bookMoves: [] }
    // A move on an owner-preferred repertoire line is a book move here too (T-606): never labelled Mistake or Blunder.
    const info = report.status === 'illegal' ? base : withPreferredBook(base, fenBefore, san)
    return { ...info, theory: theoryNote(fenBefore, san, this.explorer) }
  }

  private getEngine(): CoachEngine {
    if (!this.engine) this.engine = this.createEngine()
    return this.engine
  }

  /** Cached single-line analysis; null when the engine gave no result after a retry. */
  private async analyse(fen: string): Promise<Analysis | null> {
    for (let i = 0; i < ATTEMPTS; i++) {
      const cached = this.cache.get(fen)
      if (cached) return cached
      if (this.disposed) return null
      let p: Promise<Analysis> | null = null
      let used: CoachEngine | null = null
      try {
        if (this.inflight && this.inflight.fen === fen) {
          p = this.inflight.promise
          used = this.inflight.engine
        } else {
          used = this.getEngine()
          p = used.analyse(fen, this.budget)
          this.inflight = { fen, promise: p, engine: used }
        }
        const a = await p
        if (this.inflight?.promise === p) this.inflight = null
        this.cache.set(fen, a)
        for (const cb of this.listeners) cb()
        return a
      } catch (e) {
        // Clear only this request's search: another waiter may already have started a new one (T-416).
        if (p && this.inflight?.promise === p) this.inflight = null
        if (isEngineFailure(e)) {
          this.replaceFailed(used)
          continue
        }
        if (isCancelled(e)) continue
        return null // the engine answered without a usable result
      }
    }
    return null
  }

  /** The engine's top moves for the plan tag's safety rule; null when not known. */
  private async topMoves(fen: string): Promise<readonly string[] | null> {
    if (this.disposed) return null
    let used: CoachEngine | null = null
    try {
      this.inflight = null
      used = this.getEngine()
      const a = await used.analyse(fen, this.budget, { multiPv: OFF_PLAN_TOP_N })
      return a.topMoves ?? null
    } catch (e) {
      if (isEngineFailure(e)) this.replaceFailed(used)
      return null
    }
  }

  /**
   * Disposes `failed` and forgets it when it is still the current engine. When
   * several requests waited on the same failed search, the first one to see the
   * failure replaces the engine; the others must not dispose the replacement
   * (T-416), so a later request uses (or shares the search of) the new engine.
   */
  private replaceFailed(failed: CoachEngine | null): void {
    if (!failed || this.engine !== failed) return
    failed.dispose()
    this.engine = null
  }
}

/** The card evals from the two searches (T-607); null when either has no usable score (never guessed). */
export function drillEvals(fenBefore: string, before: Analysis | null, after: Analysis | null): DrillEvals | null {
  if (!before || !after) return null
  const vb = engineView(before)
  const va = engineView(after)
  if (!vb || !va) return null
  return { mover: fenBefore.split(' ')[1] === 'b' ? 'b' : 'w', best: vb.eval, played: va.eval, bestSan: vb.bestMove?.san ?? null }
}

function fenAfter(fen: string, uci: string): string {
  const c = new Chess(fen)
  c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
  return c.fen()
}
