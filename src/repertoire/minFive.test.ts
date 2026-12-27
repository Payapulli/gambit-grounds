/**
 * T-651 (D54): drills reach at least 5 of your moves wherever the tree allows.
 * Fail-first: with MIN_PATH_YOUR_MOVES = 3 the planned-path check fails on
 * many dates of 2027; with 5 it passes on every date.
 */
import { readFileSync } from 'node:fs'
import { Chess } from 'chess.js'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BookEndNote, BOOK_ENDS_SENTENCE } from '../board/BookEndNote'
import { normaliseFen } from '../openings/book'
import { InMemoryProgressStore } from '../progress/memory'
import { createDrillWalker, DrillWalker, maxYourMoves, planSession, replyRng, type DrillWalkerOptions } from './daily'
import { getOrCreateDailySession } from './dailySession'
import { DrillController, type DrillJudge, type JudgeAnswer } from './drill'
import { addDays } from './strength'
import type { LineTree, TreeMove, TreeNode } from './types'

const MIN = 5
const loadTree = (id: string): LineTree =>
  JSON.parse(readFileSync(new URL(`../../data/repertoire/${id}.tree.json`, import.meta.url), 'utf8')) as LineTree
const TREES = ['vienna', 'kings-indian', 'caro-kann'].map(loadTree)

/** Every local date string of 2027. */
const DATES_2027 = Array.from({ length: 365 }, (_, i) => addDays('2027-01-01', i))

/** Plays a drill to its end: at your turn `choose` picks the edge (default main); returns the walker. */
function playOut(w: DrillWalker, choose: (n: TreeNode, yours: number) => TreeMove = (n) => n.moves.find((m) => m.main)!): DrillWalker {
  while (!w.done) {
    if (w.opponentToMove) expect(w.opponentReply()).not.toBeNull()
    else expect(w.playYourMove(choose(w.node as TreeNode, w.yourMoves).san)).not.toBeNull()
  }
  return w
}

describe('at least 5 of your moves (T-651, D54)', () => {
  it('sanity: the year has 365 local dates and every tree has a path of 5 of your moves from the root', () => {
    expect(DATES_2027[0]).toBe('2027-01-01')
    expect(DATES_2027[364]).toBe('2027-12-31')
    for (const t of TREES) expect(maxYourMoves(t, t.rootKey)).toBeGreaterThanOrEqual(MIN)
  })

  it('every planned line of every opening on every date of 2027 has at least 5 of your moves', () => {
    const failures: string[] = []
    for (const date of DATES_2027) {
      const s = planSession(TREES, {}, date)
      expect(s.openings).toHaveLength(TREES.length)
      for (const t of TREES) {
        const plan = s.plans[t.opening.id]
        if (maxYourMoves(t, t.rootKey) >= MIN && plan.itemKeys.length < MIN) failures.push(`${date} ${t.opening.id} ${plan.itemKeys.length}`)
      }
    }
    const dates = new Set(failures.map((f) => f.split(' ')[0])).size
    expect(failures, `${failures.length} short planned lines on ${dates} dates`).toEqual([])
  })

  it('the first try (attempt 0) played with main moves follows the plan to at least 5 of your moves and never shows the book-end note', () => {
    for (const date of DATES_2027) {
      const s = planSession(TREES, {}, date)
      for (const t of TREES) {
        const w = playOut(createDrillWalker(t, s, t.opening.id, 0))
        expect(w.yourMoves).toBeGreaterThanOrEqual(MIN)
        expect(w.endedShort).toBe(false)
      }
    }
  })

  it('Vienna 3.f4: after an accepted move that is not main, replies in its branch are steered the same way', () => {
    const vienna = TREES[0]
    const failures: string[] = []
    let played = 0
    for (const date of DATES_2027) {
      const s = planSession(TREES, {}, date)
      const w = createDrillWalker(vienna, s, 'vienna', 0)
      let reach = -1
      playOut(w, (n, yours) => {
        const f4 = n.moves.find((m) => m.san === 'f4')
        if (reach < 0 && f4 && !f4.main) {
          reach = yours + 1 + maxYourMoves(vienna, f4.to)
          return f4
        }
        return n.moves.find((m) => m.main)!
      })
      if (reach < 0) continue
      played++
      if (w.yourMoves < Math.min(MIN, reach)) failures.push(`${date} ${w.moves.join(' ')} (${w.yourMoves} of reach ${reach})`)
      // ending short is the book-end case only when the branch itself cannot reach 5
      expect(w.endedShort).toBe(reach < MIN)
    }
    expect(played).toBeGreaterThan(100)
    expect(failures, `${failures.length} short lines after 3.f4`).toEqual([])
  })

  it('every opening: after the first accepted non-main move the line reaches min(5, what that branch allows)', () => {
    const failures: string[] = []
    let played = 0
    for (const date of DATES_2027) {
      const s = planSession(TREES, {}, date)
      for (const t of TREES) {
        const w = createDrillWalker(t, s, t.opening.id, 0)
        let reach = -1
        playOut(w, (n, yours) => {
          const alt = n.moves.find((m) => !m.main && !m.repeats)
          if (reach < 0 && alt) {
            reach = yours + 1 + maxYourMoves(t, alt.to)
            return alt
          }
          return n.moves.find((m) => m.main)!
        })
        if (reach < 0) continue
        played++
        if (w.yourMoves < Math.min(MIN, reach)) failures.push(`${date} ${t.opening.id} ${w.moves.join(' ')} (${w.yourMoves} of reach ${reach})`)
      }
    }
    expect(played).toBeGreaterThan(300)
    expect(failures, `${failures.length} short lines after a non-main move`).toEqual([])
  })

  it('T-652 e2e day 2026-12-25: every planned line has 5+ of your moves; the Vienna plan avoids 6...Bc5 (reach 4)', () => {
    const s = planSession(TREES, {}, '2026-12-25')
    for (const t of TREES) {
      expect(s.plans[t.opening.id].itemKeys.length, t.opening.id).toBeGreaterThanOrEqual(MIN)
      const w = playOut(createDrillWalker(t, s, t.opening.id, 0))
      expect(w.yourMoves, t.opening.id).toBeGreaterThanOrEqual(MIN)
      expect(w.endedShort, t.opening.id).toBe(false)
    }
    // The line a stale MIN = 3 planner chose on this day (seen in the e2e against an old dev server):
    // after 5...Na5 6.Nge2 Bc5 7.O-O O-O the snapshot ends with 4 of your moves.
    const stale = ['Nf6', 'Bc4', 'Nc6', 'd3', 'Na5', 'Nge2', 'Bc5', 'O-O', 'O-O']
    expect(s.plans.vienna.moves.slice(0, 7)).not.toEqual(stale.slice(0, 7))
    const vienna = TREES[0]
    const forced = playOut(new DrillWalker({ tree: vienna, targetLength: 10, rng: () => 0, plan: stale }))
    expect(forced.moves).toEqual(stale)
    expect(forced.yourMoves).toBe(4)
    expect(forced.endedShort).toBe(true) // so that line would show "Book data ends here."
  })

  it('practise-again streams (no plan) are steered the same way', () => {
    for (const date of DATES_2027.slice(0, 60)) {
      for (const t of TREES) {
        const opts: DrillWalkerOptions = { tree: t, targetLength: 5, rng: replyRng(date, t.opening.id, 1) }
        expect(playOut(new DrillWalker(opts)).yourMoves).toBe(5)
      }
    }
  })
})

// ---------------------------------------------------------------------------
// "Book data ends here." on the end card
// ---------------------------------------------------------------------------

class GoodJudge implements DrillJudge<string> {
  judge(): Promise<JudgeAnswer<string>> {
    return Promise.resolve({ engineClass: 'good', detail: '' })
  }
}

const uciOf = (fen: string, san: string): string => {
  const m = new Chess(fen).move(san)
  return `${m.from}${m.to}${m.promotion ?? ''}`
}

describe('book-end note (T-651)', () => {
  it('renders the one sentence only when asked', () => {
    expect(BOOK_ENDS_SENTENCE).toBe('Book data ends here.')
    const shown = renderToStaticMarkup(createElement(BookEndNote, { show: true }))
    expect(shown).toContain('>Book data ends here.</p>')
    expect(shown).toContain('data-testid="drill-book-end"')
    expect(renderToStaticMarkup(createElement(BookEndNote, { show: false }))).toBe('')
  })

  it('the drill controller reports bookEnded when you steer into a branch whose data ends before 5 moves, and not after a full line', async () => {
    const vienna = TREES[0]
    let short = 0
    let full = 0
    for (const date of DATES_2027.slice(0, 40)) {
      const now = new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)), 12)
      const clock = () => now
      // shortest steering: at each of your turns, the accepted move whose branch reaches the fewest of your moves
      const store = new InMemoryProgressStore()
      getOrCreateDailySession(store, TREES, clock)
      const d = DrillController.begin('vienna', { store, tree: vienna, judge: new GoodJudge(), clock })
      while (d.phase !== 'done') {
        expect(d.bookEnded).toBe(false)
        if (d.phase === 'correcting') {
          d.continueAfterMiss() // an engine-disagrees item: its main move is never "correct"
          continue
        }
        const n = vienna.nodes[normaliseFen(d.fen)]
        const pick = [...n.moves].sort((a, b) => maxYourMoves(vienna, a.to) - maxYourMoves(vienna, b.to))[0]
        await d.play(uciOf(d.fen, pick.san))
      }
      expect(d.bookEnded).toBe(d.yourMoves < MIN)
      if (d.bookEnded) short++
      // the same day played with main moves: full length, no note
      const store2 = new InMemoryProgressStore()
      getOrCreateDailySession(store2, TREES, clock)
      const m = DrillController.begin('vienna', { store: store2, tree: vienna, judge: new GoodJudge(), clock })
      while (m.phase !== 'done') {
        if (m.phase === 'correcting') {
          m.continueAfterMiss()
          continue
        }
        await m.play(uciOf(m.fen, vienna.nodes[normaliseFen(m.fen)].main!))
      }
      expect(m.yourMoves).toBeGreaterThanOrEqual(MIN)
      expect(m.bookEnded).toBe(false)
      full++
    }
    expect(short).toBeGreaterThan(0)
    expect(full).toBe(40)
  })
})
