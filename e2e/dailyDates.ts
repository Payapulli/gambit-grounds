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
import { chooseUnusualBranch } from '../src/repertoire/unusualDrill'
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

/**
 * T-707: the first date from `from` on (ordinary line, `openingId` first) whose planned line passes the end of
 * the explorer data into Stockfish's continuation (a node with `engine: true`), with the planned plies (from the
 * tree root) and the index of the first planned ply that is a Stockfish move.
 */
export function dateWithEngineLine(openingId: string, from = '2026-12-25', span = 400): { date: string; moves: string[]; firstEnginePly: number } {
  const tree = TREES.find((t) => t.opening.id === openingId)!
  for (const date of datesWithFirst(openingId, 60, from, span)) {
    const plan = planSession(TREES, {}, date).plans[openingId]
    let key = tree.rootKey
    let first = -1
    plan.moves.forEach((san, i) => {
      const edge = tree.nodes[key]?.moves.find((m) => m.san === san)
      if (!edge) return
      if (edge.engine && first < 0) first = i
      key = edge.to
    })
    if (first >= 0) return { date, moves: plan.moves, firstEnginePly: first }
  }
  throw new Error(`no date with an engine-continued ${openingId} line`)
}

/**
 * The first `count` dates from `from` on (at most `span` days) on which `openingId` is first in a fresh session
 * AND its line is an ordinary one: on a fresh profile the default setting (Sometimes) would otherwise give some
 * dates an unusual reply (T-662), which specs written for the ordinary tree must not meet.
 * `unusual: true` instead keeps only the dates on which that opening's line DOES take an unusual reply.
 */
export function datesWithFirst(openingId: string, count: number, from = '2026-12-25', span = 400, unusual = false): string[] {
  const out: string[] = []
  const tree = TREES.find((t) => t.opening.id === openingId)!
  for (let i = 0; i < span && out.length < count; i++) {
    const date = addDays(from, i)
    if (freshSessionOrder(date)[0] !== openingId) continue
    if ((chooseUnusualBranch(tree, date, 'sometimes') !== null) === unusual) out.push(date)
  }
  if (out.length < count) throw new Error(`only ${out.length} dates with ${openingId} first in ${span} days from ${from}`)
  return out
}
