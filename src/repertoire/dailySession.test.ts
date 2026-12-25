import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { InMemoryProgressStore } from '../progress/memory'
import { LocalStorageProgressStore } from '../progress/localStorage'
import { FakeStorage } from '../progress/testSupport'
import type { DailySession } from '../progress/types'
import { createDrillWalker, planSession, replySeed } from './daily'
import { finishDrill, getOrCreateDailySession, progressSnapshot, startDrill, type Clock } from './dailySession'
import { REPERTOIRE_OPENINGS } from './openings'
import type { LineTree } from './types'

const loadTree = (id: string): LineTree =>
  JSON.parse(readFileSync(new URL(`../../data/repertoire/${id}.tree.json`, import.meta.url), 'utf8')) as LineTree
const TREES = [loadTree('vienna'), loadTree('kings-indian')]
/** Every opening of data/repertoire/openings.json (3 since T-410: Vienna, KID, Caro-Kann). */
const ALL_TREES = REPERTOIRE_OPENINGS.map((o) => loadTree(o.id))

/** A clock fixed at a LOCAL date and time (month 1-based). */
const at = (y: number, mo: number, d: number, h = 12, mi = 0): Clock => () => new Date(y, mo - 1, d, h, mi)

describe('getOrCreateDailySession', () => {
  it('plans and persists the session at the first open of the local day', () => {
    const store = new InMemoryProgressStore()
    expect(store.getSession()).toBeNull()
    const s = getOrCreateDailySession(store, TREES, at(2026, 12, 25, 8))
    expect(s.date).toBe('2026-12-25')
    expect(store.getSession()).toEqual(s)
    expect(s).toEqual(planSession(TREES, progressSnapshot(store, TREES), '2026-12-25'))
  })

  it('a reload on the same date returns the stored session even when progress changed', () => {
    const storage = new FakeStorage()
    const first = getOrCreateDailySession(new LocalStorageProgressStore(storage), TREES, at(2026, 12, 25, 8))
    const store = new LocalStorageProgressStore(storage) // reload
    for (const t of TREES) {
      for (const item of t.items) store.setItemState(t.opening.id, item.key, { box: 5, lastSeen: '2026-12-25', nextDue: '2027-01-24' })
    }
    const fresh = planSession(TREES, progressSnapshot(store, TREES), '2026-12-25')
    const again = getOrCreateDailySession(new LocalStorageProgressStore(storage), TREES, at(2026, 12, 25, 22))
    expect(again).toEqual(first)
    // the progress change matters to planning, so the stored session is not just a coincidence
    expect(JSON.stringify([fresh.openings, fresh.plans])).not.toBe(JSON.stringify([first.openings, first.plans]))
  })

  it('a new local date creates a new session', () => {
    const store = new InMemoryProgressStore()
    const a = getOrCreateDailySession(store, TREES, at(2026, 12, 25))
    const b = getOrCreateDailySession(store, TREES, at(2026, 12, 26))
    expect(b.date).toBe('2026-12-26')
    expect(b).not.toEqual(a)
    expect(store.getSession()).toEqual(b)
  })

  it('a session started before midnight keeps its stored date until finished', () => {
    const store = new InMemoryProgressStore()
    const s = getOrCreateDailySession(store, TREES, at(2026, 12, 25, 23, 50))
    expect(startDrill(store, s.openings[0])).toBe(0)
    finishDrill(store, s.openings[0])
    // after local midnight, mid-session
    const after = getOrCreateDailySession(store, TREES, at(2026, 12, 26, 0, 10))
    expect(after.date).toBe('2026-12-25')
    expect(after.plans).toEqual(s.plans)
    expect(startDrill(store, s.openings[1])).toBe(0)
    expect(startDrill(store, s.openings[1])).toBe(1) // practise again
    const done = finishDrill(store, s.openings[1])
    expect(done.completed).toBe(true)
    expect(getOrCreateDailySession(store, TREES, at(2026, 12, 26, 0, 20)).date).toBe('2026-12-26')
  })

  it('practise again twice gives attempts 1 then 2, whose walkers are seeded differently (attempt 1 vs 2 isolates the seed, T-419)', () => {
    // Both practise-again drills draw every reply (no plan) and play the main
    // move, so the only difference between them is the attempt in the seed.
    const playMain = (w: ReturnType<typeof createDrillWalker>): string[] => {
      while (!w.done) {
        if (w.opponentToMove) expect(w.opponentReply()).not.toBeNull()
        else expect(w.playYourMove(w.expected()[0].san)).not.toBeNull()
      }
      return w.moves
    }
    let differing = 0
    const dates = 10
    for (let i = 0; i < dates; i++) {
      const store = new InMemoryProgressStore()
      const s = getOrCreateDailySession(store, TREES, at(2026, 12, 1 + i, 9))
      for (const id of s.openings) {
        const tree = TREES.find((t) => t.opening.id === id) as LineTree
        expect(startDrill(store, id)).toBe(0) // first try
        finishDrill(store, id)
        const a1 = startDrill(store, id) // practise again
        const a2 = startDrill(store, id) // practise again, once more
        expect([a1, a2]).toEqual([1, 2])
        expect(store.getSession()?.attemptCounters[id]).toBe(3)
        const stored = store.getSession() as DailySession
        expect(replySeed(stored.date, id, a1)).not.toBe(replySeed(stored.date, id, a2))
        const m1 = playMain(createDrillWalker(tree, stored, id, a1))
        const m2 = playMain(createDrillWalker(tree, stored, id, a2))
        // each attempt is reproducible from the stored session
        expect(playMain(createDrillWalker(tree, stored, id, a1))).toEqual(m1)
        if (m1.join(' ') !== m2.join(' ')) differing++
      }
    }
    // 20 pairs (10 dates x 2 openings): the drawn replies differ on at least one, in fact on many
    expect(differing).toBeGreaterThanOrEqual(1)
    expect(differing).toBeGreaterThanOrEqual(5)
  })

  it('an unstarted session of yesterday, or an unfinished one two days old, is replaced', () => {
    const store = new InMemoryProgressStore()
    getOrCreateDailySession(store, TREES, at(2026, 12, 25, 23, 50))
    expect(getOrCreateDailySession(store, TREES, at(2026, 12, 26, 0, 10)).date).toBe('2026-12-26')
    const s = store.getSession()!
    startDrill(store, s.openings[0])
    expect(getOrCreateDailySession(store, TREES, at(2026, 12, 28)).date).toBe('2026-12-28')
  })

  it('a completed session stays the session of its day ("done today")', () => {
    const store = new InMemoryProgressStore()
    const s = getOrCreateDailySession(store, TREES, at(2026, 12, 25, 9))
    for (const id of s.openings) {
      startDrill(store, id)
      finishDrill(store, id)
    }
    const later = getOrCreateDailySession(store, TREES, at(2026, 12, 25, 21))
    expect(later.completed).toBe(true)
    expect(later.date).toBe('2026-12-25')
  })

  it('with every configured opening (Vienna, KID, Caro-Kann) the daily session holds all 3 and completes only after the third', () => {
    expect(ALL_TREES.map((t) => t.opening.id)).toEqual(['vienna', 'kings-indian', 'caro-kann'])
    const store = new InMemoryProgressStore()
    const s = getOrCreateDailySession(store, ALL_TREES, at(2026, 12, 25, 9))
    expect(s.openings).toHaveLength(3)
    expect(new Set(s.openings)).toEqual(new Set(['vienna', 'kings-indian', 'caro-kann']))
    for (const [i, id] of s.openings.entries()) {
      startDrill(store, id)
      expect(finishDrill(store, id).completed).toBe(i === 2)
    }
    expect(getOrCreateDailySession(store, ALL_TREES, at(2026, 12, 25, 21)).completed).toBe(true)
  })

  it('startDrill and finishDrill refuse openings outside the session', () => {
    const store = new InMemoryProgressStore()
    expect(() => startDrill(store, 'vienna')).toThrow()
    getOrCreateDailySession(store, TREES, at(2026, 12, 25))
    expect(() => startDrill(store, 'nope')).toThrow()
    expect(() => finishDrill(store, 'nope')).toThrow()
  })
})
