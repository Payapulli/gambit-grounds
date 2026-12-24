/**
 * Move classification: book / good / inaccuracy / mistake / blunder.
 *
 * Pure functions, no engine or DOM. The engine judgement is a port of the
 * Lichess server-side move advice (lila `Advice.scala`) and its
 * winning-chances formula (scalachess `eval.scala`). Constants are copied
 * exactly from those files; sources and the exact file URLs are listed in
 * docs/ARCHITECTURE.md ("Move classification").
 *
 * Book precedence: a move that keeps the game in book is `book`. Leaving
 * book, or playing a line the book has no data for, is never penalised in
 * itself: such moves are judged by the engine evaluation only.
 */
import { Chess } from 'chess.js'
import type { Color } from 'chess.js'
import type { Analysis, EngineMove, Score } from '../engine/engine'
import type { MoveReport } from '../openings/book'

export type { Color }

export type MoveClass = 'book' | 'good' | 'inaccuracy' | 'mistake' | 'blunder'

/**
 * Engine evaluation of a position, from White's point of view.
 * - `{ cp }`: centipawns, positive = White better.
 * - `{ mate }`: forced mate in `mate` moves, never 0; positive = White mates.
 * - `{ mated }`: the side to move (`mated`) is already checkmated (UCI
 *   `mate 0`, resolved from the game status).
 */
export type Eval = { cp: number } | { mate: number } | { mated: Color }

/**
 * Book status of the played move, a subset of `MoveReport` (src/openings/book.ts).
 * `in-book`: the move keeps the game in book. `left-book`: the previous
 * position was in book and the move leaves it. `no-book-data`: the previous
 * position has no book data (e.g. a non-Vienna opening).
 */
export interface BookInfo {
  status: 'in-book' | 'left-book' | 'no-book-data'
  /** Book name of the position after the move (null = book, unnamed). */
  name: string | null
  /** Book moves from the previous position (empty when there were none). */
  bookMoves: string[]
  /** Theory frequency from the explorer snapshot at the position before the move (T-206); absent = none. */
  theory?: TheoryNote | null
}

/** What the explorer snapshot says about the position before a move. */
export interface TheoryNote {
  /** Database the percentages come from, as shown to the user (e.g. "Lichess masters"). */
  database: string
  /** Share of the played move among the games at the position; null when it is not a theory move. */
  playedPercent: number | null
  /** Most played theory move (SAN) and its share. */
  top: { san: string; percent: number }
}

/** BookInfo from a book `MoveReport`; null for an illegal move. */
export function bookInfoFromReport(r: MoveReport): BookInfo | null {
  if (r.status === 'illegal') return null
  return { status: r.status, name: r.after?.name ?? null, bookMoves: r.bookAlternatives }
}

// ---------------------------------------------------------------------------
// Constants (verified against the Lichess sources; see docs/ARCHITECTURE.md)
// ---------------------------------------------------------------------------

/** scalachess eval.scala `WinPercent.winningChances`: `val MULTIPLIER = -0.00368208`. */
export const WIN_CHANCES_MULTIPLIER = -0.00368208

/**
 * lila tree/Advice.scala `CpAdvice.winningChanceJudgements`: drop in winning
 * chances (scale -1..+1, mover's view) at or above which each judgement
 * applies (`d <= delta`), checked from most to least severe.
 */
export const WIN_CHANCE_DROP = { blunder: 0.3, mistake: 0.2, inaccuracy: 0.1 } as const

/**
 * lila tree/Advice.scala `MateAdvice`. MateCreated (the mover now gets mated):
 * previous mover-view cp `< -999` => inaccuracy, `< -700` => mistake, else
 * blunder. MateLost (the mover had a forced mate and lost it): current
 * mover-view cp `> 999` => inaccuracy, `> 700` => mistake, else blunder. A
 * mate score counts as 0 cp here (`cp.so(_.centipawns)`).
 */
export const MATE_CP = { inaccuracy: 999, mistake: 700 } as const

// ---------------------------------------------------------------------------

/**
 * Winning chances in -1..+1 for a centipawn score (same point of view as the
 * input): `2 / (1 + exp(MULTIPLIER * cp)) - 1`, clamped to [-1, 1]. As in
 * scalachess `winningChances`, the cp value is not capped here.
 */
export function winningChances(cp: number): number {
  const w = 2 / (1 + Math.exp(WIN_CHANCES_MULTIPLIER * cp)) - 1
  return Math.min(1, Math.max(-1, w))
}

/** Lichess judgement for a drop in winning chances; null = no advice (good). */
export function judgeWinChanceDrop(delta: number): Exclude<MoveClass, 'book' | 'good'> | null {
  if (WIN_CHANCE_DROP.blunder <= delta) return 'blunder'
  if (WIN_CHANCE_DROP.mistake <= delta) return 'mistake'
  if (WIN_CHANCE_DROP.inaccuracy <= delta) return 'inaccuracy'
  return null
}

/** An evaluation seen from one side. `mated` = that side is checkmated; `mateGiven` = it checkmated the other side. */
export type PovEval = { cp: number } | { mate: number } | { mated: true } | { mateGiven: true }

export function toPov(e: Eval, side: Color): PovEval {
  if ('mated' in e) return e.mated === side ? { mated: true } : { mateGiven: true }
  const sign = side === 'w' ? 1 : -1
  if ('cp' in e) return { cp: e.cp * sign || 0 }
  return { mate: e.mate * sign }
}

export type MateSequence = 'created' | 'lost' | null

/** lila `MateSequence.apply`, on mover-view evaluations before and after the move. */
export function mateSequence(prev: PovEval, cur: PovEval): MateSequence {
  if ('cp' in prev && 'mate' in cur && cur.mate < 0) return 'created'
  if ('cp' in prev && 'mated' in cur) return 'created'
  if ('mate' in prev && prev.mate > 0) {
    if ('cp' in cur) return 'lost'
    if ('mate' in cur && cur.mate < 0) return 'lost'
    if ('mated' in cur) return 'lost'
  }
  return null
}

const cpOrZero = (e: PovEval): number => ('cp' in e ? e.cp : 0)

/**
 * Engine-only judgement (no book): lila `Advice.apply` = CpAdvice, else
 * MateAdvice. Returns 'good' when Lichess gives no advice.
 */
export function engineJudgement(before: Eval, after: Eval, mover: Color): Exclude<MoveClass, 'book'> {
  const prev = toPov(before, mover)
  const cur = toPov(after, mover)
  if ('cp' in prev && 'cp' in cur) {
    const delta = winningChances(prev.cp) - winningChances(cur.cp)
    return judgeWinChanceDrop(delta) ?? 'good'
  }
  switch (mateSequence(prev, cur)) {
    case 'created': {
      const p = cpOrZero(prev)
      if (p < -MATE_CP.inaccuracy) return 'inaccuracy'
      if (p < -MATE_CP.mistake) return 'mistake'
      return 'blunder'
    }
    case 'lost': {
      const c = cpOrZero(cur)
      if (c > MATE_CP.inaccuracy) return 'inaccuracy'
      if (c > MATE_CP.mistake) return 'mistake'
      return 'blunder'
    }
    default:
      return 'good'
  }
}

/**
 * Classify a move. `before` / `after` are the engine evaluations (White's
 * view) of the positions before and after the move; `mover` is the colour
 * that played it. Book takes precedence; leaving book or having no book data
 * does not affect the engine judgement.
 */
export function classify(before: Eval, after: Eval, mover: Color, book: BookInfo): MoveClass {
  if (book.status === 'in-book') return 'book'
  return engineJudgement(before, after, mover)
}

/**
 * Turn an engine score for `fen` into an Eval. UCI `mate 0` has no sign; it
 * is resolved from the game status: if the side to move is checkmated it is
 * `{ mated: sideToMove }` (lost for the side to move). Returns null when the
 * score is unknown or `mate 0` is reported for a position that is not
 * checkmate (the result is then not trusted).
 */
export function resolveScore(fen: string, score: Score | null): Eval | null {
  if (score === null) return null
  if ('cp' in score) return { cp: score.cp }
  if (score.mate !== 0) return { mate: score.mate }
  const chess = new Chess(fen)
  return chess.isCheckmate() ? { mated: chess.turn() } : null
}

/** What the explanation layer needs from one engine analysis. */
export interface EngineView {
  eval: Eval
  bestMove: EngineMove | null
  /** SAN line starting at bestMove; empty if it does not start with bestMove. */
  pv: string[]
}

/** EngineView from an Analysis; null when its score is unknown. */
export function engineView(a: Analysis): EngineView | null {
  const e = resolveScore(a.fen, a.score)
  if (!e) return null
  const consistent = a.bestMove !== null && a.pv[0] === a.bestMove.san
  return { eval: e, bestMove: a.bestMove, pv: consistent ? a.pv : [] }
}
