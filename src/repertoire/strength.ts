/**
 * Strength model (docs/milestones/M4-daily-lines.md sections 3 and 4, D47).
 *
 * Pure functions: no clock, no storage, no engine. "Today" and attempt dates
 * are passed in as LOCAL calendar dates `YYYY-MM-DD` (the caller derives them
 * from the device's local Date fields, see `localDateString`). Date arithmetic
 * parses the three components and works on `Date.UTC` day numbers, so a
 * daylight-saving change (a 23 or 25 hour local day) can never shift a date.
 *
 * Contents:
 * - judging a move of a line item (correct / playable / mistake, scores 1 / 0.5 / 0);
 * - Leitner spaced repetition (boxes 1..5, intervals 1/3/7/14/30 days);
 * - item strength (box value minus 5 per overdue day, floored at half) and
 *   opening strength (reach-weighted mean over ALL items, unseen = 0);
 * - Elo-style ratings (item difficulty, expected score, K 32 then 16, floor 100).
 *
 * Choices not spelled out in section 4 (recorded for D47):
 * - ACCEPTED WINS: a move in `item.accepted` is `correct` whatever `engineClass`
 *   says (the accepted rule is the repertoire's definition, section 3).
 * - ENGINE-DISAGREES ITEMS (`engineDisagrees: true`, `accepted: []`): no move
 *   is `correct` there, not even the item's `main` (the most played move the
 *   engine did not accept). Every move is judged by `engineClass` (and, since
 *   T-607, the explorer-book flag): 'book', 'good' or (T-607) 'inaccuracy' =>
 *   `playable` (score 0.5, a repertoire miss for scheduling), 'mistake' /
 *   'blunder' => `mistake`. So such an
 *   item can never rise above box 1 and is always weak; this is deliberate (we
 *   do not call a move "your line" when the engine rejects it) and makes the
 *   item visible as a problem in the repertoire screen.
 * - 'book' counts as good-level: a book move that is not accepted is `playable`.
 * - A new item (no box) enters box 1 after its first attempt whatever the
 *   result (D47 addendum, M4 planning).
 * - Days overdue = whole days from `nextDue` to today (0 on the due date and
 *   before it).
 * - The opening rating's attempted-item count is the count BEFORE the drill;
 *   K = 32 while it is < 30, else 16; after the update it grows by the number
 *   of items in the drill. The overall rating is updated once per session
 *   with every item of every drill of that session pooled into one update
 *   (Dmean and S over all pooled items, K from the overall attempted count).
 * - The rating floor (100) is applied to the stored value as well as to the
 *   displayed one, so a rating can never go below 100.
 * - An empty drill, a box outside 1..5, a malformed date, wMax <= 0 or an
 *   illegal played move THROW (never guessed). T-419 adds: non-finite or
 *   out-of-range rating inputs throw too (see updateRating and itemDifficulty).
 * - `attempted` counts every judged move, repeats included (an item judged
 *   twice counts 2).
 */
import { Chess } from 'chess.js'
import type { MoveClass } from '../coach/classify'
import type { AttemptResult, ItemState, RatingState } from '../progress/types'
import { MAX_BOX, MIN_BOX, MIN_RATING, START_RATING } from '../progress/types'
import type { LineItem } from './types'

export { MAX_BOX, MIN_BOX, MIN_RATING, START_RATING }

// ---------------------------------------------------------------------------
// Constants (M4 section 3 and 4, D47)
// ---------------------------------------------------------------------------

/** Score of one item attempt for rating purposes (section 3). */
export const RESULT_SCORE: Readonly<Record<AttemptResult, number>> = { correct: 1, playable: 0.5, mistake: 0 }

/**
 * Engine classes (classify.ts, Lichess win-chance drop) that make a non-accepted
 * move `playable` (T-607, D51 addendum): book, good and inaccuracy ("playable, a
 * little worse"). Until T-607 only book and good were here, so an inaccuracy was
 * a `mistake`.
 */
export const PLAYABLE_CLASSES: readonly MoveClass[] = ['book', 'good', 'inaccuracy']

/** Engine classes that make a non-accepted move a `mistake`: mistake and blunder only (T-607). */
export const MISTAKE_CLASSES: readonly MoveClass[] = ['mistake', 'blunder']

/** Days until next due for boxes 1..5 (index = box - 1). */
export const LEITNER_INTERVALS_DAYS: readonly number[] = [1, 3, 7, 14, 30]

/** Item strength for boxes 1..5 (index = box - 1). */
export const BOX_STRENGTH: readonly number[] = [20, 40, 60, 80, 100]

/** Strength of a new (never attempted) item. */
export const NEW_ITEM_STRENGTH = 0

/** Strength lost per whole day overdue. */
export const OVERDUE_PENALTY_PER_DAY = 5

/** Overdue decay never takes strength below this fraction of the box value. */
export const OVERDUE_FLOOR_FRACTION = 0.5

/** Item difficulty D = BASE + PER_MOVE * min(moveNumber, MOVE_CAP) + round(RARITY * (1 - w / wMax)). */
export const DIFFICULTY_BASE = 800
export const DIFFICULTY_PER_MOVE = 50
export const DIFFICULTY_MOVE_CAP = 10
export const DIFFICULTY_RARITY = 300

/** Elo scale of the expected-score formula. */
export const ELO_SCALE = 400

/** K factor while fewer than K_SWITCH_ATTEMPTED items were attempted, then the lower one. */
export const K_HIGH = 32
export const K_LOW = 16
export const K_SWITCH_ATTEMPTED = 30

const MS_PER_DAY = 86_400_000

// ---------------------------------------------------------------------------
// Local dates
// ---------------------------------------------------------------------------

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/** Day number (days since 1970-01-01) of a local date `YYYY-MM-DD`; throws on a malformed or impossible date. */
export function dayNumber(date: string): number {
  const m = DATE_RE.exec(date)
  if (!m) throw new Error(`not a YYYY-MM-DD date: ${JSON.stringify(date)}`)
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  const ms = Date.UTC(y, mo - 1, d)
  const check = new Date(ms)
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
    throw new Error(`not a calendar date: ${date}`)
  }
  return ms / MS_PER_DAY
}

function fromDayNumber(n: number): string {
  const t = new Date(n * MS_PER_DAY)
  const y = String(t.getUTCFullYear()).padStart(4, '0')
  const mo = String(t.getUTCMonth() + 1).padStart(2, '0')
  const d = String(t.getUTCDate()).padStart(2, '0')
  return `${y}-${mo}-${d}`
}

/** `date` plus `days` calendar days (days may be negative). */
export function addDays(date: string, days: number): string {
  if (!Number.isInteger(days)) throw new Error(`days must be an integer: ${days}`)
  return fromDayNumber(dayNumber(date) + days)
}

/** Whole calendar days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from)
}

/** The LOCAL calendar date of a Date (device timezone), as `YYYY-MM-DD`. The caller passes the Date in. */
export function localDateString(d: Date): string {
  const y = String(d.getFullYear()).padStart(4, '0')
  const mo = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${mo}-${day}`
}

// ---------------------------------------------------------------------------
// Judging a move (section 3)
// ---------------------------------------------------------------------------

export interface Judgement {
  result: AttemptResult
  /** RESULT_SCORE of the result. */
  score: number
  /** SAN of the played move in the item's position. */
  playedSan: string
}

/** SAN of a UCI move (e2e4, e1g1, e7e8q) in `fen`; throws when it is not legal there. */
export function uciToSan(fen: string, uci: string): string {
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) throw new Error(`not a UCI move: ${JSON.stringify(uci)}`)
  const c = new Chess(fen)
  try {
    return c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san
  } catch {
    throw new Error(`illegal move ${uci} in ${fen}`)
  }
}

/**
 * Judge your move at a line item. `engineClass` is the existing `classify`
 * result for the played move. correct = an accepted move of the item (even if
 * it is not the main move); playable = not accepted but an explorer book move
 * (`explorerBook`: a candidate with share >= 5 % at the item, T-607) or engine
 * class book/good/inaccuracy; mistake = engine class mistake or blunder only
 * (T-607, D51 addendum). See the header for `engineDisagrees` items.
 */
export function judgeMove(item: LineItem, playedUci: string, engineClass: MoveClass, explorerBook = false): Judgement {
  const playedSan = uciToSan(item.fen, playedUci)
  let result: AttemptResult
  if (item.accepted.includes(playedSan)) result = 'correct'
  else if (explorerBook || PLAYABLE_CLASSES.includes(engineClass)) result = 'playable'
  else result = 'mistake'
  return { result, score: RESULT_SCORE[result], playedSan }
}

// ---------------------------------------------------------------------------
// Leitner spaced repetition (section 4)
// ---------------------------------------------------------------------------

function checkBox(box: number): void {
  if (!Number.isInteger(box) || box < MIN_BOX || box > MAX_BOX) throw new Error(`box out of range ${MIN_BOX}..${MAX_BOX}: ${box}`)
}

/**
 * Box after an attempt. `box` null = a new item (treated as box 0): correct
 * 0 + 1 = 1, playable and mistake also 1 (min-1 / box-1 rule, D47 addendum).
 */
export function nextBox(box: number | null, result: AttemptResult): number {
  if (box !== null) checkBox(box)
  const b = box ?? 0
  switch (result) {
    case 'correct':
      return Math.min(MAX_BOX, b + 1)
    case 'playable':
      return Math.max(MIN_BOX, b - 1)
    case 'mistake':
      return MIN_BOX
  }
}

/** Next due date for an attempt on `date` that left the item in `box`. */
export function nextDueDate(date: string, box: number): string {
  checkBox(box)
  return addDays(date, LEITNER_INTERVALS_DAYS[box - 1])
}

/** Scheduling state after an attempt on local date `date`; `prev` null = new item. */
export function scheduleAttempt(prev: ItemState | null, result: AttemptResult, date: string): ItemState {
  dayNumber(date)
  const box = nextBox(prev ? prev.box : null, result)
  return { box, lastSeen: date, nextDue: nextDueDate(date, box) }
}

// ---------------------------------------------------------------------------
// Strength (section 4)
// ---------------------------------------------------------------------------

/** Whole days `today` is past `nextDue` (0 on or before the due date). */
export function daysOverdue(state: ItemState, today: string): number {
  return Math.max(0, daysBetween(state.nextDue, today))
}

/** Item strength 0..100 on `today`; `state` null/undefined = new item (0). */
export function itemStrength(state: ItemState | null | undefined, today: string): number {
  dayNumber(today)
  if (!state) return NEW_ITEM_STRENGTH
  checkBox(state.box)
  const value = BOX_STRENGTH[state.box - 1]
  const decayed = value - OVERDUE_PENALTY_PER_DAY * daysOverdue(state, today)
  return Math.max(value * OVERDUE_FLOOR_FRACTION, decayed)
}

/** Reach-weighted mean of strengths: sum(w * s) / sum(w); 0 when the weights sum to 0. */
export function weightedStrength(entries: readonly { w: number; strength: number }[]): number {
  let sw = 0
  let sws = 0
  for (const e of entries) {
    sw += e.w
    sws += e.w * e.strength
  }
  return sw > 0 ? sws / sw : 0
}

/**
 * Opening strength over ALL its items (unseen items count 0): `states` maps
 * item key -> state for attempted items only.
 */
export function openingStrength(
  items: readonly LineItem[],
  states: Readonly<Record<string, ItemState>>,
  today: string,
): number {
  return weightedStrength(items.map((it) => ({ w: it.w, strength: itemStrength(states[it.key], today) })))
}

// ---------------------------------------------------------------------------
// Ratings (section 4)
// ---------------------------------------------------------------------------

/** Largest reach weight of an opening's items (the wMax of the difficulty formula). */
export function maxReachWeight(items: readonly Pick<LineItem, 'w'>[]): number {
  return items.reduce((m, it) => Math.max(m, it.w), 0)
}

/**
 * Item difficulty D = 800 + 50 * min(moveNumber, 10) + round(300 * (1 - w / wMax)).
 * THROWS (D47 addendum T-419) unless moveNumber is an integer >= 1, wMax is
 * finite and > 0, and w is finite with 0 <= w <= wMax.
 */
export function itemDifficulty(moveNumber: number, w: number, wMax: number): number {
  if (!Number.isInteger(moveNumber) || moveNumber < 1) throw new Error(`moveNumber must be an integer >= 1: ${moveNumber}`)
  if (!Number.isFinite(wMax) || !(wMax > 0)) throw new Error(`wMax must be finite and > 0: ${wMax}`)
  if (!Number.isFinite(w) || w < 0 || w > wMax) throw new Error(`w must be finite and in 0..wMax (${wMax}): ${w}`)
  return (
    DIFFICULTY_BASE +
    DIFFICULTY_PER_MOVE * Math.min(moveNumber, DIFFICULTY_MOVE_CAP) +
    Math.round(DIFFICULTY_RARITY * (1 - w / wMax))
  )
}

/** Expected score E = 1 / (1 + 10^((Dmean - R) / 400)). */
export function expectedScore(rating: number, meanDifficulty: number): number {
  return 1 / (1 + Math.pow(10, (meanDifficulty - rating) / ELO_SCALE))
}

/** K = 32 while fewer than 30 items were attempted, then 16. */
export function kFactor(attempted: number): number {
  return attempted < K_SWITCH_ATTEMPTED ? K_HIGH : K_LOW
}

/** One judged item of a drill: its difficulty and its score (RESULT_SCORE). */
export interface DrillItemResult {
  difficulty: number
  score: number
}

/** A fresh rating state. */
export function initialRating(): RatingState {
  return { rating: START_RATING, attempted: 0 }
}

/**
 * Rating after one drill: E from the mean difficulty of the drill's items,
 * S = mean item score, R += K * (S - E), K from the attempted count before
 * the drill; the rating never goes below MIN_RATING; attempted grows by the
 * number of items (every judged move counts, so an item judged twice counts 2).
 *
 * THROWS (D47 addendum T-419; the same rules as stored progress validation)
 * on an empty drill, a rating that is not finite or below MIN_RATING
 * (exactly MIN_RATING is valid), an attempted count that is not a
 * non-negative integer, a difficulty that is not finite, or a score that is
 * not finite or outside 0..1.
 */
export function updateRating(state: RatingState, drill: readonly DrillItemResult[]): RatingState {
  if (drill.length === 0) throw new Error('a drill must have at least one item')
  if (!Number.isFinite(state.rating) || state.rating < MIN_RATING) {
    throw new Error(`rating must be finite and >= ${MIN_RATING}: ${state.rating}`)
  }
  if (!Number.isInteger(state.attempted) || state.attempted < 0) {
    throw new Error(`attempted must be a non-negative integer: ${state.attempted}`)
  }
  for (const x of drill) {
    if (!Number.isFinite(x.difficulty)) throw new Error(`difficulty must be finite: ${x.difficulty}`)
    if (!Number.isFinite(x.score) || x.score < 0 || x.score > 1) throw new Error(`score must be in 0..1: ${x.score}`)
  }
  const n = drill.length
  const dMean = drill.reduce((s, x) => s + x.difficulty, 0) / n
  const s = drill.reduce((acc, x) => acc + x.score, 0) / n
  const e = expectedScore(state.rating, dMean)
  const rating = Math.max(MIN_RATING, state.rating + kFactor(state.attempted) * (s - e))
  return { rating, attempted: state.attempted + n }
}

/** Overall rating after a session: one update with the items of all its drills pooled. */
export function updateOverallRating(state: RatingState, drills: readonly (readonly DrillItemResult[])[]): RatingState {
  return updateRating(state, drills.flat())
}

/** A rating as shown: rounded, never below MIN_RATING. */
export function displayRating(rating: number): number {
  return Math.max(MIN_RATING, Math.round(rating))
}
