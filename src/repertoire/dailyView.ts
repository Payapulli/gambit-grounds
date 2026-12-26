/**
 * What the Daily Lines start and finish screens show about each of today's
 * openings (T-604): a status and, when done, its result. Only counts and
 * names are derived here; the moves of the line are never part of it.
 */
import type { DailySession, DrillRecord } from '../progress/types'

export type OpeningStatus = 'not-started' | 'in-progress' | 'done'

export interface OpeningProgress {
  openingId: string
  status: OpeningStatus
  /** Your judged moves of the latest drill (done openings with a stored record only). */
  total: number
  correct: number
}

/** Status of one opening of the session: done, in progress (a drill begun or moves saved) or not started. */
export function openingStatus(s: DailySession, openingId: string): OpeningStatus {
  if (s.completedOpenings.includes(openingId)) return 'done'
  const saved = s.drillProgress?.[openingId]?.moves.length ?? 0
  return saved > 0 || (s.attemptCounters[openingId] ?? 0) > 0 ? 'in-progress' : 'not-started'
}

function latestRecord(drills: readonly DrillRecord[], openingId: string): DrillRecord | undefined {
  return drills.filter((d) => d.openingId === openingId).reduce<DrillRecord | undefined>((a, b) => (!a || b.attempt >= a.attempt ? b : a), undefined)
}

/** Every opening of the session, in order, with its status and result. */
export function sessionProgress(s: DailySession): OpeningProgress[] {
  return s.openings.map((openingId) => {
    const status = openingStatus(s, openingId)
    const rec = status === 'done' ? latestRecord(s.drills ?? [], openingId) : undefined
    return { openingId, status, total: rec?.moves.length ?? 0, correct: rec?.moves.filter((m) => m.result === 'correct').length ?? 0 }
  })
}

/** The opening the single Start / Continue button opens: the first one not done, in session order. */
export function nextOpeningId(s: DailySession): string | undefined {
  return s.openings.find((id) => !s.completedOpenings.includes(id))
}

/** True once anything of today's session has been started: the button then reads Continue. */
export function hasProgress(s: DailySession): boolean {
  return s.openings.some((id) => openingStatus(s, id) !== 'not-started')
}

export type DotState = 'done' | 'current' | 'upcoming'

/**
 * The progress strip of a drill: one dot per move of yours (`total` = the
 * line's target length), the first `answered` done, the next one current
 * (unless the drill is over) and the rest upcoming.
 */
export function progressDots(answered: number, total: number, over: boolean): DotState[] {
  return Array.from({ length: Math.max(total, 0) }, (_, i) => (i < answered ? 'done' : i === answered && !over ? 'current' : 'upcoming'))
}
