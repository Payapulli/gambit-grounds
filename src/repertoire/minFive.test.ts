/**
 * T-651 (D54) drill-length tests, updated by T-707 (D57): drills reach at
 * least 8 of your moves (was 5) wherever the tree allows. With the engine
 * continuation the trees allow it on every drill path, except where a line
 * stops on a decided position (Stockfish's best line beyond 400 cp, or mate).
 * Reason for the new numbers: the owner asked that lines no longer end where
 * the book data ends (T-707); the minimum moved from 5 to 8 and no check was
 * lowered below 5. Fail-first: on the trees before T-707 these checks fail
 * (a drill can end at 4 of your moves after 5...Na5 6.Nge2 Bc5 7.O-O O-O).
 */
import { readFileSync } from 'node:fs'
import { Chess } from 'chess.js'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BookEndNote, BOOK_ENDS_SENTENCE } from '../board/BookEndNote'
import { normaliseFen } from '../openings/book'
import { InMemoryProgressStore } from '../progress/memory'
import { createDrillWalker, drillLength, DrillWalker, maxYourMoves, MIN_PATH_YOUR_MOVES, planSession, replyRng, type DrillWalkerOptions } from './daily'
import { getOrCreateDailySession } from './dailySession'
import { DrillController, type DrillJudge, type JudgeAnswer } from './drill'
import { addDays } from './strength'
import type { LineTree, TreeMove, TreeNode } from './types'

const MIN = 8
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

/** The drill stopped on a position Stockfish scores as decided (the only allowed early end, T-707). */
const decided = (w: DrillWalker): boolean => w.node?.end === 'decided'

describe('at least 8 of your moves (T-651/D54, raised to 8 by T-707/D57)', () => {
  it('sanity: the minimum is 8, the year has 365 local dates and every tree has a path of 8 of your moves from the root', () => {
    expect(MIN_PATH_YOUR_MOVES).toBe(MIN)
    expect(drillLength(5)).toBe(8)
    expect(drillLength(9)).toBe(9)
    expect(DATES_2027[0]).toBe('2027-01-01')
    expect(DATES_2027[364]).toBe('2027-12-31')
    for (const t of TREES) expect(maxYourMoves(t, t.rootKey)).toBeGreaterThanOrEqual(MIN)
  })

  it('every planned line of every opening on every date of 2027 has at least 8 of your moves', () => {
    const failures: string[] = []
    for (const date of DATES_2027) {
      const s = planSession(TREES, {}, date)
      expect(s.openings).toHaveLength(TREES.length)
      for (const t of TREES) {
        const plan = s.plans[t.opening.id]
        if (plan.itemKeys.length < MIN) failures.push(`${date} ${t.opening.id} ${plan.itemKeys.length}`)
      }
    }
    const dates = new Set(failures.map((f) => f.split(' ')[0])).size
    expect(failures, `${failures.length} short planned lines on ${dates} dates`).toEqual([])
  })

  it('the first try (attempt 0) played with main moves follows the plan to at least 8 of your moves and never shows the book-end note', () => {
    for (const date of DATES_2027) {
      const s = planSession(TREES, {}, date)
      for (const t of TREES) {
        const w = playOut(createDrillWalker(t, s, t.opening.id, 0))
        if (!decided(w)) expect(w.yourMoves).toBeGreaterThanOrEqual(MIN)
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
      if (!decided(w) && w.yourMoves < Math.min(MIN, reach)) failures.push(`${date} ${w.moves.join(' ')} (${w.yourMoves} of reach ${reach})`)
      // with the engine continuation the 3.f4 branch reaches 8: no book-end note
      expect(w.endedShort).toBe(false)
    }
    expect(played).toBeGreaterThan(100)
    expect(failures, `${failures.length} short lines after 3.f4`).toEqual([])
  })

  it('every opening: after the first accepted non-main move the line still reaches 8 of your moves (or a decided position)', () => {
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
        if (!decided(w) && w.yourMoves < MIN) failures.push(`${date} ${t.opening.id} ${w.moves.join(' ')} (${w.yourMoves} of reach ${reach})`)
      }
    }
    expect(played).toBeGreaterThan(300)
    expect(failures, `${failures.length} short lines after a non-main move`).toEqual([])
  })

  it('T-707 fail-first: the Vienna line that ended after 4 of your moves (5...Na5 6.Nge2 Bc5 7.O-O O-O) now goes on with Stockfish to at least 8', () => {
    const s = planSession(TREES, {}, '2026-12-25')
    for (const t of TREES) {
      expect(s.plans[t.opening.id].itemKeys.length, t.opening.id).toBeGreaterThanOrEqual(MIN)
      const w = playOut(createDrillWalker(t, s, t.opening.id, 0))
      if (!decided(w)) expect(w.yourMoves, t.opening.id).toBeGreaterThanOrEqual(MIN)
      expect(w.endedShort, t.opening.id).toBe(false)
    }
    // This line ended where the explorer snapshot ends, after 4 of your moves (T-651: "Book data ends here.").
    const stale = ['Nf6', 'Bc4', 'Nc6', 'd3', 'Na5', 'Nge2', 'Bc5', 'O-O', 'O-O']
    const vienna = TREES[0]
    const forced = playOut(new DrillWalker({ tree: vienna, targetLength: 10, rng: () => 0, plan: stale }))
    expect(forced.moves.slice(0, stale.length)).toEqual(stale)
    expect(forced.yourMoves).toBeGreaterThanOrEqual(MIN)
    expect(forced.endedShort).toBe(false)
    // every move after the snapshot's end is Stockfish's (flagged engine), never a book move
    let key = vienna.rootKey
    for (const [i, san] of forced.moves.entries()) {
      const edge = vienna.nodes[key].moves.find((m) => m.san === san)!
      if (i >= stale.length) {
        expect(edge.engine, `${san} after the snapshot's end`).toBe(true)
        expect(edge.games).toBe(0)
      } else expect(edge.engine).toBeUndefined()
      key = edge.to
    }
  })

  it('practise-again streams (no plan) are steered the same way: drillLength(5) = 8 of your moves', () => {
    for (const date of DATES_2027.slice(0, 60)) {
      for (const t of TREES) {
        const opts: DrillWalkerOptions = { tree: t, targetLength: drillLength(5), rng: replyRng(date, t.opening.id, 1) }
        const w = playOut(new DrillWalker(opts))
        if (!decided(w)) expect(w.yourMoves).toBe(8)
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

  it('T-707: steering into the shortest branch no longer ends the drill at the book end; it reaches 8 (or a decided position), as does a full line', async () => {
    const vienna = TREES[0]
    let steered = 0
    let full = 0
    let outOfBook = 0
    for (const date of DATES_2027.slice(0, 40)) {
      const now = new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)), 12)
      const clock = () => now
      // shortest steering: at each of your turns, the accepted move whose branch reaches the fewest of your moves
      const store = new InMemoryProgressStore()
      getOrCreateDailySession(store, TREES, clock)
      const d = DrillController.begin('vienna', { store, tree: vienna, judge: new GoodJudge(), clock })
      // the counter's limit is the walker's drill length, never the raw drawn N (5..7)
      expect(d.targetLength).toBeGreaterThanOrEqual(MIN)
      const visited = new Set<string>()
      while (d.phase !== 'done') {
        expect(d.bookEnded).toBe(false)
        visited.add(normaliseFen(d.fen))
        if (d.phase === 'correcting') {
          d.continueAfterMiss() // an engine-disagrees item: its main move is never "correct"
          continue
        }
        const n = vienna.nodes[normaliseFen(d.fen)]
        const pick = [...n.moves].sort((a, b) => maxYourMoves(vienna, a.to) - maxYourMoves(vienna, b.to))[0]
        await d.play(uciOf(d.fen, pick.san))
      }
      expect(d.bookEnded).toBe(false)
      // T-707 criteria: the line runs on unless the position is decided or repeats an earlier one
      const endKey = normaliseFen(d.fen)
      if (vienna.nodes[endKey]?.end !== 'decided' && !visited.has(endKey)) expect(d.yourMoves, `${date} ends at ${d.fen}`).toBeGreaterThanOrEqual(MIN)
      if (d.outOfBook) outOfBook++
      steered++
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
    expect(steered).toBe(40)
    expect(full).toBe(40)
    // the steered lines run past the end of the explorer data (the marker case)
    expect(outOfBook).toBeGreaterThan(0)
  })
})
