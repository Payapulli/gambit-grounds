import { describe, expect, it } from 'vitest'
import { LocalStorageProgressStore, STORAGE_KEY } from './localStorage'
import { migrateDocument, MIGRATIONS } from './migrate'
import { FakeStorage } from './testSupport'
import { CURRENT_SCHEMA_VERSION } from './types'

const v0 = {
  schemaVersion: 0,
  attempts: [{ opening: 'vienna', item: 'k1', move: 'Nc3', expected: ['Nc3'], result: 'correct', ts: 1700000000000 }],
  items: { vienna: { k1: { box: 2, lastSeen: '2026-12-24', nextDue: '2026-12-27' } } },
  streak: 3,
}

describe('migration hook', () => {
  it('migrations are ordered and reach the current version', () => {
    let v = 0
    for (const m of MIGRATIONS) {
      expect(m.from).toBe(v)
      v = m.to
    }
    expect(v).toBe(CURRENT_SCHEMA_VERSION)
  })

  it('migrates a v0 fixture to the current version when the store loads', () => {
    const storage = new FakeStorage()
    storage.setItem(STORAGE_KEY, JSON.stringify(v0))
    const store = new LocalStorageProgressStore(storage)
    expect(store.getAttempts()).toEqual([
      { openingId: 'vienna', itemKey: 'k1', movePlayed: 'Nc3', expected: ['Nc3'], result: 'correct', timestamp: 1700000000000 },
    ])
    expect(store.getItemState('vienna', 'k1')?.box).toBe(2)
    expect(store.getStreak()).toEqual({ current: 3, longest: 3, lastCompletedDate: null })
    expect(store.getRatings().overall).toEqual({ rating: 1000, attempted: 0 })
    // the next write stores the current version
    store.setStreak({ current: 4, longest: 4, lastCompletedDate: '2026-12-25' })
    expect(JSON.parse(storage.getItem(STORAGE_KEY)!).schemaVersion).toBe(CURRENT_SCHEMA_VERSION)
  })

  it('v1 -> v2 drops the old-shape session and keeps everything else (load and import)', () => {
    const v1 = {
      schemaVersion: 1,
      attempts: [],
      items: { vienna: { k1: { box: 3, lastSeen: '2026-12-24', nextDue: '2026-12-31' } } },
      ratings: { overall: { rating: 1010, attempted: 2 }, openings: {} },
      session: {
        date: '2026-12-25',
        openings: ['vienna'],
        paths: { vienna: ['k1'] },
        attemptCounter: 1,
        completedOpenings: [],
        completed: false,
      },
      streak: { current: 1, longest: 1, lastCompletedDate: '2026-12-24' },
    }
    const storage = new FakeStorage()
    storage.setItem(STORAGE_KEY, JSON.stringify(v1))
    const store = new LocalStorageProgressStore(storage)
    expect(store.getSession()).toBeNull()
    expect(store.getItemState('vienna', 'k1')?.box).toBe(3)
    expect(store.getRatings().overall.rating).toBe(1010)
    expect(store.getStreak().current).toBe(1)
    // an export file made under v1 still imports through the same hook
    const other = new LocalStorageProgressStore(new FakeStorage())
    expect(other.importProgress(JSON.stringify(v1))).toEqual({ ok: true })
    expect(other.getItemState('vienna', 'k1')?.box).toBe(3)
    expect(other.getSession()).toBeNull()
    expect(JSON.parse(other.exportProgress()).schemaVersion).toBe(CURRENT_SCHEMA_VERSION)
  })

  it('refuses newer or unmigratable documents', () => {
    expect(migrateDocument({ schemaVersion: 99 }).ok).toBe(false)
    expect(migrateDocument({ schemaVersion: 'x' }).ok).toBe(false)
    expect(migrateDocument(null).ok).toBe(false)
    expect(migrateDocument({ schemaVersion: -1 }).ok).toBe(false)
  })

  it('names the document in its errors: stored data says "stored progress", an import says "the imported file"', () => {
    const stored = migrateDocument({ schemaVersion: 99 })
    expect(stored.ok).toBe(false)
    if (!stored.ok) expect(stored.error).toMatch(/^stored progress is from a newer version of the app \(schema 99/)
    const other = new LocalStorageProgressStore(new FakeStorage())
    const r = other.importProgress(JSON.stringify({ schemaVersion: 99 }))
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.error).toContain('the imported file is from a newer version of the app (schema 99')
      expect(r.error).not.toContain('stored')
    }
  })

  it('runs a multi-step chain in order', () => {
    const chain = [
      { from: 0, to: 1, migrate: (d: Record<string, unknown>) => ({ ...d, log: 'a' }) },
      { from: 1, to: 2, migrate: (d: Record<string, unknown>) => ({ ...d, log: `${d.log}b` }) },
    ]
    expect(migrateDocument({ schemaVersion: 0 }, chain, 2)).toEqual({ ok: true, doc: { schemaVersion: 2, log: 'ab' } })
  })
})
