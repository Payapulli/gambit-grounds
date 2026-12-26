/**
 * Review screen helpers (T-407): pure functions over the DailySession's drill
 * records. No chess text is produced here; the explanation for an expected
 * move comes from the existing DrillFeedback pipeline (src/coach/drillFeedback.ts).
 */
import { Chess } from 'chess.js'
import type { AttemptResult, DrillMoveRecord, DrillRecord } from '../progress/types'
import { moveNoteText } from '../coach/coachNotes'
import type { NoteRecord } from '../coach/notes/schema'
import { displayRating } from './strength'

/** One ply of a reviewed line. */
export interface ReviewPly {
  /** 1-based ply number from the initial position. */
  ply: number
  /** The move shown: the move you played for your judged moves, else the line's move. */
  san: string
  /** Set on your judged moves. */
  judged: ReviewJudged | null
}

export interface ReviewJudged {
  /** 1-based number of your judged move in the drill. */
  n: number
  result: AttemptResult
  played: string
  expected: string[]
  /** Full FEN before your move. */
  fenBefore: string
  /** The opponent's move just before yours, for the recapture rule of the explanation. */
  previous?: { to: string; captured?: string | null }
}

const posKey = (fen: string) => fen.split(' ').slice(0, 4).join(' ')

/** The drill's line as plies, marking each of your judged moves (matched in order by position key). */
export function reviewPlies(record: Pick<DrillRecord, 'line' | 'moves'>): ReviewPly[] {
  const chess = new Chess()
  const out: ReviewPly[] = []
  let j = 0
  let prev: { to: string; captured?: string | null } | undefined
  record.line.forEach((san, i) => {
    const fenBefore = chess.fen()
    const m = chess.move(san)
    const rec: DrillMoveRecord | undefined = record.moves[j]
    if (rec && rec.itemKey === posKey(fenBefore)) {
      out.push({
        ply: i + 1,
        san: rec.movePlayed,
        judged: { n: j + 1, result: rec.result, played: rec.movePlayed, expected: rec.expected, fenBefore, previous: prev },
      })
      j++
    } else {
      out.push({ ply: i + 1, san: m.san, judged: null })
    }
    prev = { to: m.to, captured: m.captured ?? null }
  })
  return out
}

/** UCI of `san` in `fen` (chess.js), or null when it is not legal there. */
export function uciForSan(fen: string, san: string): string | null {
  try {
    const m = new Chess(fen).move(san)
    return `${m.from}${m.to}${m.promotion ?? ''}`
  } catch {
    return null
  }
}

/** Every distinct accepted move of a judged move (not only the first), in order, each with its UCI; moves illegal in the position are kept with uci null. */
export function explainTargets(j: Pick<ReviewJudged, 'expected' | 'fenBefore'>): { san: string; uci: string | null }[] {
  return [...new Set(j.expected)].map((san) => ({ san, uci: uciForSan(j.fenBefore, san) }))
}

/** A coach note shown in the review in place of the engine explanation of one expected move (T-426). */
export interface ReviewCoachNote {
  san: string
  why: string
  watchFor: string
}

/** The coach note of each expected move of a judged move that has one (position before the move, the expected SAN); the others are absent. */
export function reviewCoachNotes(j: Pick<ReviewJudged, 'expected' | 'fenBefore'>, notes?: readonly NoteRecord[]): Map<string, ReviewCoachNote> {
  const out = new Map<string, ReviewCoachNote>()
  for (const { san } of explainTargets(j)) {
    const n = notes ? moveNoteText(j.fenBefore, san, notes) : moveNoteText(j.fenBefore, san)
    if (n) out.set(san, { san, ...n })
  }
  return out
}

export interface ReviewOpening {
  openingId: string
  /** The latest finished drill of this opening. */
  latest: DrillRecord
  /** How many drills of this opening the session recorded. */
  attempts: number
  /** True when the latest drill has a move that is not correct. */
  needsPractice: boolean
}

/** Latest drill per opening, in the session's opening order; openings never drilled are left out. */
export function reviewOpenings(openingOrder: readonly string[], drills: readonly DrillRecord[]): ReviewOpening[] {
  const out: ReviewOpening[] = []
  for (const id of openingOrder) {
    const mine = drills.filter((d) => d.openingId === id)
    if (mine.length === 0) continue
    const latest = mine.reduce((a, b) => (b.attempt >= a.attempt ? b : a))
    out.push({ openingId: id, latest, attempts: mine.length, needsPractice: latest.moves.some((m) => m.result !== 'correct') })
  }
  return out
}

/** Signed change of two unrounded ratings, as shown (displayed ratings subtracted): "+12", "-3", "0". */
export function signedRatingChange(before: number, after: number): string {
  const d = displayRating(after) - displayRating(before)
  return d > 0 ? `+${d}` : `${d}`
}
