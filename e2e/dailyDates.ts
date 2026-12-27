/**
 * Test dates for Daily Lines e2e specs (T-604).
 *
 * The start screen has one Start / Continue button that opens the first
 * opening of today's session that is not done (src/repertoire/dailyView.ts
 * nextOpeningId), so a spec that drills one particular opening needs a
 * ?testDate on which that opening comes FIRST in the session. The order is a
 * pure function of the date and the progress (src/repertoire/daily.ts
 * planSession); with empty localStorage the progress is empty and no imported
 * games exist, so this helper plans the session in Node exactly as the app
 * does on a fresh profile and keeps the dates on which `openingId` is first.
 * Nothing here is a chess claim: it only reads the committed line trees.
 */
import { readFileSync } from 'node:fs'
import { planSession } from '../src/repertoire/daily'
import type { LineTree } from '../src/repertoire/types'

const OPENINGS = (JSON.parse(readFileSync('data/repertoire/openings.json', 'utf8')) as { openings: { id: string }[] }).openings
/** The trees in openings.json order, as src/repertoire/trees.ts loads them. */
const TREES: LineTree[] = OPENINGS.map((o) => JSON.parse(readFileSync(`data/repertoire/${o.id}.tree.json`, 'utf8')) as LineTree)

/** `YYYY-MM-DD` plus `days` calendar days. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

/** The opening ids of the session a fresh profile gets on `date`, in session order. */
export function freshSessionOrder(date: string): string[] {
  return planSession(TREES, {}, date).openings
}

/** The first `count` dates from `from` on (at most `span` days) on which `openingId` is first in a fresh session. */
export function datesWithFirst(openingId: string, count: number, from = '2026-12-25', span = 400): string[] {
  const out: string[] = []
  for (let i = 0; i < span && out.length < count; i++) {
    const date = addDays(from, i)
    if (freshSessionOrder(date)[0] === openingId) out.push(date)
  }
  if (out.length < count) throw new Error(`only ${out.length} dates with ${openingId} first in ${span} days from ${from}`)
  return out
}
