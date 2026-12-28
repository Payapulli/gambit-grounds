import { readFileSync } from 'node:fs'
import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { normaliseFen } from '../openings/book'
import { LocalStorageProgressStore, STORAGE_KEY, type StorageLike } from '../progress/localStorage'
import { FakeStorage } from '../progress/testSupport'
import { getOrCreateDailySession } from './dailySession'
import { DrillController, type DrillJudge, type JudgeAnswer, type JudgeRequest } from './drill'
import type { LineTree } from './types'

/** T-415: finishing a drill writes session, items and rating in ONE store write. */
const VIENNA = JSON.parse(readFileSync(new URL('../../data/repertoire/vienna.tree.json', import.meta.url), 'utf8')) as LineTree
const NOW = new Date(2026, 11, 25, 10, 0, 0)
const clock = () => NOW

const judge: DrillJudge<string> = {
  judge: (req: JudgeRequest): Promise<JudgeAnswer<string>> => Promise.resolve({ engineClass: 'good', detail: `explains ${req.san}` }),
  prefetch: () => undefined,
}

/** Counts setItem calls and throws on the Nth call after `arm(n)` (n = 1 means the very next write). */
class FlakyStorage extends FakeStorage implements StorageLike {
  writes = 0
  private failAt: number | null = null
  arm(n: number): void {
    this.writes = 0
    this.failAt = n
  }
  override setItem(key: string, value: string): void {
    this.writes++
    if (this.failAt !== null && this.writes === this.failAt) throw new DOMException('full', 'QuotaExceededError')
    super.setItem(key, value)
  }
}

/** Plays main moves to the end; `beforeLast` runs just before the move that ends the drill (`planned` = your planned moves). */
async function playToEnd(d: DrillController<string>, planned: number, beforeLast: () => void): Promise<void> {
  while (d.phase === 'your-turn') {
    const item = VIENNA.items.find((i) => i.key === normaliseFen(d.fen))!
    const m = new Chess(d.fen).move(item.main)
    if (d.yourMoves === planned - 1) beforeLast()
    await d.play(`${m.from}${m.to}${m.promotion ?? ''}`)
  }
}

/**
 * These tests drill the ungrafted tree, so the plan must be a tree path: unusual replies off (as in
 * drill.test.ts setup()). With them on, the 2026-12-25 plan takes 2...h5, the walker leaves the plan and
 * the drill length no longer equals the planned item count (exposed by the T-705 deeper tree).
 */
function newStore(storage: FlakyStorage): LocalStorageProgressStore {
  const store = new LocalStorageProgressStore(storage)
  store.setSettings({ unusualReplies: 'off' })
  return store
}

describe('finishing a drill is one store write (T-415)', () => {
  it('writes items, rating and session in a single setItem', async () => {
    const storage = new FlakyStorage()
    const store = newStore(storage)
    const session = getOrCreateDailySession(store, [VIENNA], clock)
    expect(session.openings).toEqual(['vienna'])
    const d = DrillController.begin('vienna', { store, tree: VIENNA, judge, clock })
    await playToEnd(d, session.plans.vienna.itemKeys.length, () => storage.arm(99)) // 99: never fails, only counts
    expect(d.phase).toBe('done')
    expect(storage.writes).toBe(2) // 1 attempt + exactly 1 finish write
  })

  it('a storage that fails on the finish write leaves the earlier persisted state intact and the session continues in memory', async () => {
    const storage = new FlakyStorage()
    const store = newStore(storage)
    const session = getOrCreateDailySession(store, [VIENNA], clock)
    const d = DrillController.begin('vienna', { store, tree: VIENNA, judge, clock })
    await playToEnd(d, session.plans.vienna.itemKeys.length, () => storage.arm(2)) // attempt = write 1, finish = write 2
    // persisted: the last attempt was saved, but nothing of the finish (no partial finish)
    const persisted = JSON.parse(storage.data.get(STORAGE_KEY)!)
    expect(persisted.attempts.length).toBe(d.yourMoves)
    expect(persisted.items).toEqual({})
    expect(persisted.ratings.openings).toEqual({})
    expect(persisted.session.completedOpenings).toEqual([])
    expect(persisted.session.drills).toBeUndefined()
    // memory: the drill finished and the user is told
    expect(store.getSession()!.completedOpenings).toEqual(['vienna'])
    expect(store.getRatings().openings.vienna).toBeDefined()
    expect(Object.keys(store.getItemStates('vienna')).length).toBeGreaterThan(0)
    expect(store.getHealth().writeFailed).toBe(true)
  })
})
