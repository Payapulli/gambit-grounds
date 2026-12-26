import { describe, expect, it } from 'vitest'
import { parseOpenings } from '../repertoire/openings'
import { parseProgress } from './exportImport'
import { BACKUP_KEY, LocalStorageProgressStore, STORAGE_KEY } from './localStorage'
import { InMemoryProgressStore } from './memory'
import { FakeStorage } from './testSupport'
import { emptyDocument, type DailySession } from './types'

/** T-415: corrupted data, storage full, import hardening, transactions, no repertoire. */

const goodDoc = () => ({
  ...emptyDocument(),
  ratings: { overall: { rating: 1100, attempted: 5 }, openings: { vienna: { rating: 1200, attempted: 3 } } },
})

const session: DailySession = {
  date: '2026-12-25',
  openings: ['vienna'],
  plans: { vienna: { targetLength: 5, moves: ['m1'], itemKeys: ['a'] } },
  attemptCounters: { vienna: 1 },
  completedOpenings: [],
  completed: false,
}

/** A storage whose setItem throws QuotaExceededError once `full` is set. */
class QuotaStorage extends FakeStorage {
  full = false
  override setItem(key: string, value: string): void {
    if (this.full) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
    super.setItem(key, value)
  }
}

describe('corrupted saved progress is not silently treated as empty', () => {
  const cases: Record<string, string> = {
    'invalid JSON': '{oops',
    'wrong shape (valid JSON, not a document)': JSON.stringify({ schemaVersion: 2, attempts: 'nope' }),
    'a newer version': JSON.stringify({ ...goodDoc(), schemaVersion: 99 }),
  }
  for (const [label, raw] of Object.entries(cases)) {
    it(`${label}: raw kept under a backup key, reported, and nothing is overwritten`, () => {
      const storage = new FakeStorage()
      storage.setItem(STORAGE_KEY, raw)
      const store = new LocalStorageProgressStore(storage)
      const h = store.getHealth()
      expect(h.corruption).not.toBeNull()
      expect(h.corruption!.reason.length).toBeGreaterThan(5)
      expect(h.corruption!.backupKey).toBe(BACKUP_KEY)
      expect(storage.getItem(BACKUP_KEY)).toBe(raw)
      expect(store.getCorruptRaw()).toBe(raw)
      // the app still works in memory...
      expect(store.getAttempts()).toEqual([])
      store.setSession(session)
      expect(store.getSession()).toEqual(session)
      // ...but the unreadable data is left alone until the user decides
      expect(storage.getItem(STORAGE_KEY)).toBe(raw)
    })
  }

  it('Reset clears the corruption and resumes saving; the backup copy stays', () => {
    const storage = new FakeStorage()
    storage.setItem(STORAGE_KEY, '{oops')
    const store = new LocalStorageProgressStore(storage)
    let notified = 0
    store.subscribeHealth(() => notified++)
    expect(store.clearProgress(true)).toBe(true)
    expect(notified).toBe(1)
    expect(store.getHealth().corruption).toBeNull()
    expect(storage.getItem(BACKUP_KEY)).toBe('{oops')
    store.setSession(session)
    expect(JSON.parse(storage.getItem(STORAGE_KEY)!).session).toEqual(session)
    expect(new LocalStorageProgressStore(storage).getHealth().corruption).toBeNull()
  })

  it('a valid import also resolves the corruption', () => {
    const storage = new FakeStorage()
    storage.setItem(STORAGE_KEY, '[1]')
    const store = new LocalStorageProgressStore(storage)
    expect(store.importProgress(JSON.stringify(goodDoc()))).toEqual({ ok: true })
    expect(store.getHealth().corruption).toBeNull()
    expect(JSON.parse(storage.getItem(STORAGE_KEY)!).ratings.overall.rating).toBe(1100)
  })

  it('a second, different corrupt value does not overwrite the first backup', () => {
    const storage = new FakeStorage()
    storage.setItem(STORAGE_KEY, '{one')
    new LocalStorageProgressStore(storage)
    storage.setItem(STORAGE_KEY, '{two')
    const s = new LocalStorageProgressStore(storage)
    expect(storage.getItem(BACKUP_KEY)).toBe('{one')
    expect(storage.getItem(s.getHealth().corruption!.backupKey)).toBe('{two')
  })

  it('healthy and missing data report no corruption', () => {
    expect(new LocalStorageProgressStore(new FakeStorage()).getHealth()).toEqual({ corruption: null, writeFailed: false })
    const storage = new FakeStorage()
    storage.setItem(STORAGE_KEY, JSON.stringify(goodDoc()))
    expect(new LocalStorageProgressStore(storage).getHealth().corruption).toBeNull()
  })
})

describe('storage full (setItem throws QuotaExceededError)', () => {
  it('does not throw, reports the failure, keeps the in-memory session, and recovers', () => {
    const storage = new QuotaStorage()
    const store = new LocalStorageProgressStore(storage)
    store.setStreak({ current: 1, longest: 1, lastCompletedDate: '2026-12-24' })
    const saved = storage.getItem(STORAGE_KEY)
    storage.full = true
    let notified = 0
    store.subscribeHealth(() => notified++)
    expect(() => store.setSession(session)).not.toThrow()
    expect(store.getHealth().writeFailed).toBe(true)
    expect(notified).toBe(1)
    expect(store.getSession()).toEqual(session) // the session continues in memory
    store.addAttempt({ openingId: 'vienna', itemKey: 'a', movePlayed: 'e4', expected: ['e4'], result: 'correct', timestamp: 1 })
    expect(store.getAttempts()).toHaveLength(1)
    expect(notified).toBe(1) // still failing: no repeated notification
    expect(storage.getItem(STORAGE_KEY)).toBe(saved) // storage untouched
    storage.full = false
    store.setStreak({ current: 2, longest: 2, lastCompletedDate: '2026-12-25' })
    expect(store.getHealth().writeFailed).toBe(false)
    expect(notified).toBe(2)
    expect(JSON.parse(storage.getItem(STORAGE_KEY)!).session).toEqual(session) // the memory state got saved
  })

  it('an import into a full storage reports the failure instead of throwing', () => {
    const storage = new QuotaStorage()
    const store = new LocalStorageProgressStore(storage)
    storage.full = true
    expect(store.importProgress(JSON.stringify(goodDoc()))).toEqual({ ok: true })
    expect(store.getHealth().writeFailed).toBe(true)
  })
})

describe('import hardening', () => {
  const base = () => JSON.stringify(goodDoc())

  it('rejects __proto__, constructor and prototype keys anywhere', () => {
    const docs: Record<string, string> = {
      'top-level __proto__': base().replace('{', '{"__proto__":{"x":1},'),
      'items.__proto__': JSON.stringify({ ...goodDoc(), items: JSON.parse('{"__proto__":{}}') }),
      'ratings.openings.constructor': JSON.stringify({
        ...goodDoc(),
        ratings: { overall: { rating: 1000, attempted: 0 }, openings: { constructor: { rating: 1000, attempted: 0 } } },
      }),
      'items.vienna.prototype': JSON.stringify({ ...goodDoc(), items: { vienna: { prototype: { box: 1, lastSeen: '2026-12-25', nextDue: '2026-12-26' } } } }),
      'session.plans.__proto__': JSON.stringify({
        ...goodDoc(),
        session: { ...session, plans: JSON.parse('{"vienna":{"targetLength":5,"moves":[],"itemKeys":[]},"__proto__":{"targetLength":5,"moves":[],"itemKeys":[]}}') },
      }),
    }
    for (const [label, json] of Object.entries(docs)) {
      const r = parseProgress(json)
      expect(r.ok, label).toBe(false)
      if (!r.ok) expect(r.error, label).toMatch(/forbidden key/)
      const store = new InMemoryProgressStore()
      const before = store.exportProgress()
      expect(store.importProgress(json).ok, label).toBe(false)
      expect(store.exportProgress(), label).toBe(before)
    }
    expect(({} as Record<string, unknown>).x).toBeUndefined() // nothing polluted Object.prototype
  })

  it('rejects session ids that are not opening ids of openings.json', () => {
    const withSession = (s: unknown) => JSON.stringify({ ...goodDoc(), session: s })
    expect(parseProgress(withSession(session)).ok).toBe(true)
    const cases: Record<string, [unknown, RegExp]> = {
      'session.openings': [{ ...session, openings: ['vienna', 'nope'], plans: { ...session.plans, nope: session.plans.vienna } }, /session\.openings\[1\]/],
      'session.plans key': [{ ...session, plans: { ...session.plans, nope: session.plans.vienna } }, /session\.plans\.nope|not an opening/],
      'session.attemptCounters key': [{ ...session, attemptCounters: { nope: 1 } }, /attemptCounters\.nope/],
      'session.completedOpenings': [{ ...session, completedOpenings: ['nope'] }, /completedOpenings\[0\]/],
    }
    for (const [label, [s, re]] of Object.entries(cases)) {
      const r = parseProgress(withSession(s))
      expect(r.ok, label).toBe(false)
      if (!r.ok) expect(r.error, label).toMatch(re)
    }
    // the known ids come from openings.json: a custom list changes the verdict
    expect(parseProgress(withSession(session), ['other']).ok).toBe(false)
  })

  it('a newer-version file error says the FILE is newer, never "stored progress"', () => {
    const r = parseProgress(JSON.stringify({ ...goodDoc(), schemaVersion: 99 }))
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.error).toMatch(/the imported file is from a newer version of the app \(schema 99/)
      expect(r.error).not.toMatch(/stored/)
    }
    const store = new InMemoryProgressStore()
    const viaStore = store.importProgress(JSON.stringify({ ...goodDoc(), schemaVersion: 99 }))
    expect(viaStore.ok).toBe(false)
    if (!viaStore.ok) expect(viaStore.error).not.toMatch(/stored/)
  })
})

describe('session.drillProgress validation (T-602)', () => {
  const withProgress = (dp: unknown) => JSON.stringify({ ...goodDoc(), session: { ...session, drillProgress: dp } })
  const good = { vienna: { moves: [{ uci: 'e2e4', engineClass: 'book' }, { uci: 'e7e5', engineClass: null }] } }

  it('a valid drillProgress round-trips', () => {
    const store = new InMemoryProgressStore()
    expect(store.importProgress(withProgress(good)).ok).toBe(true)
    expect(store.getSession()?.drillProgress).toEqual(good)
  })
  it('a taken-back flag round-trips (T-609)', () => {
    const tb = { vienna: { moves: [{ uci: 'e2e4', engineClass: 'mistake', takenBack: true }] } }
    const store = new InMemoryProgressStore()
    expect(store.importProgress(withProgress(tb)).ok).toBe(true)
    expect(store.getSession()?.drillProgress).toEqual(tb)
  })
  it('a document without drillProgress (older saves) is still valid', () => {
    expect(parseProgress(JSON.stringify({ ...goodDoc(), session })).ok).toBe(true)
  })
  it('rejects bad uci, bad engineClass, unknown opening keys and forbidden keys', () => {
    const cases: Record<string, unknown> = {
      'bad uci': { vienna: { moves: [{ uci: 'zz', engineClass: null }] } },
      'bad engineClass': { vienna: { moves: [{ uci: 'e2e4', engineClass: 'great' }] } },
      'unknown opening key': { nope: { moves: [] } },
      'bad takenBack (T-609)': { vienna: { moves: [{ uci: 'e2e4', engineClass: null, takenBack: 'yes' }] } },
    }
    for (const [label, dp] of Object.entries(cases)) expect(parseProgress(withProgress(dp)).ok, label).toBe(false)
    const proto = parseProgress(withProgress(JSON.parse('{"__proto__":{"moves":[]}}')))
    expect(proto.ok).toBe(false)
    if (!proto.ok) expect(proto.error).toMatch(/forbidden key/)
  })
})

describe('transaction', () => {
  it('persists all changes in one write', () => {
    let writes = 0
    const storage = new FakeStorage()
    const counting = { getItem: (k: string) => storage.getItem(k), setItem: (k: string, v: string) => (writes++, storage.setItem(k, v)), removeItem: (k: string) => storage.removeItem(k) }
    const store = new LocalStorageProgressStore(counting)
    store.transaction(() => {
      store.setSession(session)
      store.setOverallRating({ rating: 1050, attempted: 1 })
      store.setItemState('vienna', 'a', { box: 1, lastSeen: '2026-12-25', nextDue: '2026-12-26' })
    })
    expect(writes).toBe(1)
    const doc = JSON.parse(storage.getItem(STORAGE_KEY)!)
    expect(doc.session).toEqual(session)
    expect(doc.ratings.overall.rating).toBe(1050)
  })

  it('when the callback throws, memory is restored and nothing is written', () => {
    const storage = new FakeStorage()
    const store = new LocalStorageProgressStore(storage)
    store.setSession(session)
    const saved = storage.getItem(STORAGE_KEY)
    expect(() =>
      store.transaction(() => {
        store.setOverallRating({ rating: 1500, attempted: 9 })
        store.setSession(null)
        throw new Error('boom')
      }),
    ).toThrow('boom')
    expect(store.getSession()).toEqual(session)
    expect(store.getRatings().overall.rating).toBe(1000)
    expect(storage.getItem(STORAGE_KEY)).toBe(saved)
  })

  it('a failing single write leaves the earlier persisted state intact', () => {
    const storage = new QuotaStorage()
    const store = new LocalStorageProgressStore(storage)
    store.setSession(session)
    const saved = storage.getItem(STORAGE_KEY)
    storage.full = true
    store.transaction(() => {
      store.setOverallRating({ rating: 1500, attempted: 9 })
      store.setItemState('vienna', 'a', { box: 1, lastSeen: '2026-12-25', nextDue: '2026-12-26' })
    })
    expect(storage.getItem(STORAGE_KEY)).toBe(saved)
    expect(store.getRatings().overall.rating).toBe(1500)
  })
})

describe('no repertoire data', () => {
  it('an empty or missing openings list parses to no openings instead of throwing', () => {
    expect(parseOpenings({ version: 1, openings: [] })).toEqual([])
    expect(parseOpenings({ version: 1 })).toEqual([])
    expect(() => parseOpenings({ version: 1, openings: 'x' })).toThrow()
  })
})
