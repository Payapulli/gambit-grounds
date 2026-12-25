import { beforeEach, describe, expect, it } from 'vitest'
import { InMemoryProgressStore } from './memory'
import { LocalStorageProgressStore, STORAGE_KEY } from './localStorage'
import type { ProgressStore } from './store'
import { FakeStorage } from './testSupport'
import { CURRENT_SCHEMA_VERSION, emptyDocument, type Attempt, type DailySession, type DrillRecord } from './types'

const attempt = (over: Partial<Attempt> = {}): Attempt => ({
  openingId: 'vienna',
  itemKey: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -',
  movePlayed: 'Nc3',
  expected: ['Nc3'],
  result: 'correct',
  timestamp: 1_700_000_000_000,
  ...over,
})

const session: DailySession = {
  date: '2026-12-25',
  openings: ['vienna', 'kings-indian'], // real opening ids: imports now reject unknown ones (T-415)
  plans: {
    vienna: { targetLength: 5, moves: ['m1', 'm2', 'm3'], itemKeys: ['a', 'b'] },
    'kings-indian': { targetLength: 7, moves: ['m4'], itemKeys: ['c'] },
  },
  attemptCounters: { vienna: 1 },
  completedOpenings: ['vienna'],
  completed: false,
}

const drill: DrillRecord = {
  openingId: 'vienna',
  attempt: 0,
  line: ['e4', 'e5', 'Nc3', 'Nf6', 'Bc4'],
  moves: [{ itemKey: 'a', movePlayed: 'f4', expected: ['Bc4', 'Nf3'], result: 'playable', difficulty: 1000 }],
  ratingBefore: 1000,
  ratingAfter: 990.5,
  finishedAt: 1_700_000_000_000,
}

const implementations: [string, () => ProgressStore][] = [
  ['InMemoryProgressStore', () => new InMemoryProgressStore()],
  ['LocalStorageProgressStore', () => new LocalStorageProgressStore(new FakeStorage())],
]

/** Populates a store with one of everything. */
function fill(s: ProgressStore): void {
  s.addAttempt(attempt())
  s.addAttempt(attempt({ openingId: 'kid', result: 'mistake', movePlayed: 'a3' }))
  s.setItemState('vienna', 'k1', { box: 3, lastSeen: '2026-12-24', nextDue: '2026-12-31' })
  s.setOpeningRating('vienna', { rating: 1016, attempted: 4 })
  s.setOverallRating({ rating: 1008, attempted: 6 })
  s.setSession(session)
  s.setStreak({ current: 2, longest: 5, lastCompletedDate: '2026-12-24' })
}

describe.each(implementations)('ProgressStore contract: %s', (_name, make) => {
  let store: ProgressStore
  beforeEach(() => {
    store = make()
  })

  it('starts empty', () => {
    expect(store.getAttempts()).toEqual([])
    expect(store.getItemState('vienna', 'k1')).toBeUndefined()
    expect(store.getItemStates('vienna')).toEqual({})
    expect(store.getRatings()).toEqual(emptyDocument().ratings)
    expect(store.getSession()).toBeNull()
    expect(store.getStreak()).toEqual({ current: 0, longest: 0, lastCompletedDate: null })
  })

  it('stores and filters attempts in order', () => {
    store.addAttempt(attempt({ timestamp: 1 }))
    store.addAttempt(attempt({ openingId: 'kid', timestamp: 2 }))
    expect(store.getAttempts().map((a) => a.timestamp)).toEqual([1, 2])
    expect(store.getAttempts('kid')).toHaveLength(1)
  })

  it('stores item state, ratings, session and streak', () => {
    fill(store)
    expect(store.getItemState('vienna', 'k1')).toEqual({ box: 3, lastSeen: '2026-12-24', nextDue: '2026-12-31' })
    expect(store.getItemStates('vienna')).toHaveProperty('k1')
    expect(store.getRatings().openings.vienna).toEqual({ rating: 1016, attempted: 4 })
    expect(store.getRatings().overall).toEqual({ rating: 1008, attempted: 6 })
    expect(store.getSession()).toEqual(session)
    expect(store.getStreak().longest).toBe(5)
    store.setSession(null)
    expect(store.getSession()).toBeNull()
  })

  it('returns copies, not live references', () => {
    fill(store)
    store.getAttempts()[0].movePlayed = 'tampered'
    store.getSession()!.openings.push('x')
    expect(store.getAttempts()[0].movePlayed).toBe('Nc3')
    expect(store.getSession()!.openings).toEqual(['vienna', 'kings-indian'])
  })

  it('exports and imports with a round trip (also into the other implementation)', () => {
    fill(store)
    const json = store.exportProgress()
    for (const [, other] of implementations) {
      const target = other()
      expect(target.importProgress(json)).toEqual({ ok: true })
      expect(target.exportProgress()).toBe(json)
      expect(target.getAttempts()).toEqual(store.getAttempts())
    }
  })

  it('keeps the optional drill records and overall change through export, import and reload (T-406)', () => {
    fill(store)
    store.setSession({ ...session, drills: [drill], overallChange: { before: 1000, after: 1012.25 } })
    const json = store.exportProgress()
    for (const [, other] of implementations) {
      const target = other()
      expect(target.importProgress(json)).toEqual({ ok: true })
      expect(target.getSession()).toEqual({ ...session, drills: [drill], overallChange: { before: 1000, after: 1012.25 } })
      expect(target.exportProgress()).toBe(json)
    }
    // a session without the optional fields round-trips without them
    store.setSession(session)
    expect(JSON.parse(store.exportProgress()).session).not.toHaveProperty('drills')
  })

  it('rejects invalid imports with a readable error and keeps stored data', () => {
    fill(store)
    const before = store.exportProgress()
    const good = JSON.parse(before)
    const item = (over: object) => ({ vienna: { k1: { box: 2, lastSeen: '2026-12-24', nextDue: '2026-12-31', ...over } } })
    const bad: Record<string, string> = {
      'bad JSON': '{not json',
      'wrong version': JSON.stringify({ ...good, schemaVersion: 99 }),
      'missing field': JSON.stringify({ ...good, streak: undefined }),
      'wrong type': JSON.stringify({ ...good, attempts: 'many' }),
      'out-of-range box': JSON.stringify({ ...good, items: item({ box: 6 }) }),
      'fractional box': JSON.stringify({ ...good, items: item({ box: 2.5 }) }),
      'bad result value': JSON.stringify({ ...good, attempts: [attempt({ result: 'great' as never })] }),
      'bad date': JSON.stringify({ ...good, streak: { current: 1, longest: 1, lastCompletedDate: '2026-02-31' } }),
      'rating below minimum': JSON.stringify({ ...good, ratings: { overall: { rating: 5, attempted: 0 }, openings: {} } }),
      'target length out of range': JSON.stringify({
        ...good,
        session: { ...session, plans: { ...session.plans, vienna: { targetLength: 11, moves: [], itemKeys: [] } } },
      }),
      'session opening without a plan': JSON.stringify({ ...good, session: { ...session, openings: ['vienna', 'kings-indian', 'x'] } }),
      'negative attempt counter': JSON.stringify({ ...good, session: { ...session, attemptCounters: { vienna: -1 } } }),
      'plan of an opening outside the session': JSON.stringify({
        ...good,
        session: { ...session, plans: { ...session.plans, caro: { targetLength: 5, moves: [], itemKeys: [] } } },
      }),
      'attempt counter of an opening outside the session': JSON.stringify({
        ...good,
        session: { ...session, attemptCounters: { vienna: 1, caro: 2 } },
      }),
      'completed opening outside the session': JSON.stringify({ ...good, session: { ...session, completedOpenings: ['vienna', 'caro'] } }),
      'drill record of an opening outside the session': JSON.stringify({ ...good, session: { ...session, drills: [{ ...drill, openingId: 'caro' }] } }),
      'drill record with a bad result': JSON.stringify({
        ...good,
        session: { ...session, drills: [{ ...drill, moves: [{ ...drill.moves[0], result: 'great' }] }] },
      }),
      'overall change below the rating floor': JSON.stringify({ ...good, session: { ...session, overallChange: { before: 1000, after: 50 } } }),
      'not an object': '[1,2]',
    }
    for (const [label, json] of Object.entries(bad)) {
      const r = store.importProgress(json)
      expect(r.ok, label).toBe(false)
      if (!r.ok) expect(r.error.length, label).toBeGreaterThan(10)
      expect(store.exportProgress(), label).toBe(before)
    }
  })

  it('clearProgress does nothing without an explicit true', () => {
    fill(store)
    const before = store.exportProgress()
    expect(store.clearProgress(false)).toBe(false)
    expect(store.clearProgress(undefined as unknown as boolean)).toBe(false)
    expect(store.clearProgress('yes' as unknown as boolean)).toBe(false)
    expect(store.exportProgress()).toBe(before)
    expect(store.clearProgress(true)).toBe(true)
    expect(store.exportProgress()).toBe(JSON.stringify(emptyDocument(), null, 2))
  })
})

describe('LocalStorageProgressStore persistence', () => {
  it('keeps one key with a schemaVersion and reloads it', () => {
    const storage = new FakeStorage()
    const a = new LocalStorageProgressStore(storage)
    fill(a)
    expect([...storage.data.keys()]).toEqual([STORAGE_KEY])
    expect(JSON.parse(storage.data.get(STORAGE_KEY)!).schemaVersion).toBe(CURRENT_SCHEMA_VERSION)
    const b = new LocalStorageProgressStore(storage)
    expect(b.exportProgress()).toBe(a.exportProgress())
  })

  it('clear removes the key; corrupt stored data loads as empty', () => {
    const storage = new FakeStorage()
    const s = new LocalStorageProgressStore(storage)
    fill(s)
    s.clearProgress(true)
    expect(storage.data.size).toBe(0)
    storage.setItem(STORAGE_KEY, '{oops')
    expect(new LocalStorageProgressStore(storage).getAttempts()).toEqual([])
  })
})
