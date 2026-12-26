import { describe, expect, it } from 'vitest'
import { parseProgress } from './exportImport'
import { LocalStorageProgressStore, STORAGE_KEY } from './localStorage'
import { InMemoryProgressStore } from './memory'
import { migrateDocument } from './migrate'
import type { ProgressStore } from './store'
import { FakeStorage } from './testSupport'
import { CURRENT_SCHEMA_VERSION, emptyDocument, type GameSummary } from './types'
import { validateDocument } from './validation'

/** T-501: the importedGames section (schema v3). Synthetic data only. */

const game = (n: number, over: Partial<GameSummary> = {}): GameSummary => ({
  url: `https://www.chess.com/game/live/${1000 + n}`,
  userColor: 'white',
  result: 'win',
  timeClass: 'rapid',
  date: '2026-12-20',
  opponentRating: 1500,
  sanPlies: ['e4', 'e5', 'Nf3'],
  ...over,
})

const v2Fixture = {
  schemaVersion: 2,
  attempts: [{ openingId: 'vienna', itemKey: 'k1', movePlayed: 'Nc3', expected: ['Nc3'], result: 'correct', timestamp: 1700000000000 }],
  items: { vienna: { k1: { box: 2, lastSeen: '2026-12-24', nextDue: '2026-12-27' } } },
  ratings: { overall: { rating: 1042.5, attempted: 7 }, openings: { vienna: { rating: 1100, attempted: 3 } } },
  session: {
    date: '2026-12-25',
    openings: ['vienna'],
    plans: { vienna: { targetLength: 5, moves: ['m1'], itemKeys: ['a'] } },
    attemptCounters: { vienna: 1 },
    completedOpenings: [],
    completed: false,
  },
  streak: { current: 2, longest: 4, lastCompletedDate: '2026-12-24' },
}

const impls: [string, () => ProgressStore][] = [
  ['InMemoryProgressStore', () => new InMemoryProgressStore()],
  ['LocalStorageProgressStore', () => new LocalStorageProgressStore(new FakeStorage())],
]

describe('v2 -> v3 migration', () => {
  it('schema version is 3', () => expect(CURRENT_SCHEMA_VERSION).toBe(3))

  it('adds an empty section and keeps every v2 field byte-identical', () => {
    const r = migrateDocument(JSON.parse(JSON.stringify(v2Fixture)))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const { importedGames, schemaVersion, ...rest } = r.doc
    const v2Rest: Record<string, unknown> = { ...v2Fixture }
    delete v2Rest.schemaVersion
    expect(schemaVersion).toBe(3)
    expect(importedGames).toEqual({ username: '', lastImport: '', games: [] })
    expect(JSON.stringify(rest)).toBe(JSON.stringify(v2Rest))
  })

  it('loads a stored v2 document and an imported v2 file', () => {
    const storage = new FakeStorage()
    storage.setItem(STORAGE_KEY, JSON.stringify(v2Fixture))
    const store = new LocalStorageProgressStore(storage)
    expect(store.getHealth().corruption).toBeNull()
    expect(store.getImportedGames()).toEqual({ username: '', lastImport: '', games: [] })
    expect(store.getStreak()).toEqual(v2Fixture.streak)
    expect(store.getSession()).toEqual(v2Fixture.session)
    const other = new InMemoryProgressStore()
    expect(other.importProgress(JSON.stringify(v2Fixture))).toEqual({ ok: true })
    expect(other.getRatings()).toEqual(v2Fixture.ratings)
    expect(JSON.parse(other.exportProgress()).schemaVersion).toBe(3)
  })
})

for (const [name, make] of impls) {
  describe(`imported games store (${name})`, () => {
    it('starts empty', () => {
      expect(make().getImportedGames()).toEqual({ username: '', lastImport: '', games: [] })
    })

    it('merges, deduplicates by url (stored and within the batch) and counts', () => {
      const s = make()
      expect(s.mergeImportedGames('someone', [game(1), game(2), game(2)], '2026-12-25T10:00:00.000Z')).toEqual({ added: 2, duplicate: 1 })
      expect(s.mergeImportedGames('someone', [game(2), game(3)], '2026-12-26T10:00:00.000Z')).toEqual({ added: 1, duplicate: 1 })
      const g = s.getImportedGames()
      expect(g.games.map((x) => x.url)).toEqual([game(1).url, game(2).url, game(3).url])
      expect(g.username).toBe('someone')
      expect(g.lastImport).toBe('2026-12-26T10:00:00.000Z')
      expect(s.mergeImportedGames('someone', [game(1)], '2026-12-27T00:00:00.000Z')).toEqual({ added: 0, duplicate: 1 })
    })

    it('rejects a malformed batch without changing anything', () => {
      const s = make()
      s.mergeImportedGames('u', [game(1)], '2026-12-25T10:00:00.000Z')
      expect(() => s.mergeImportedGames('u', [game(2), game(3, { url: 'http://evil.example/x' })], '2026-12-26T00:00:00.000Z')).toThrow(/batch\[1\]\.url/)
      expect(s.getImportedGames().games).toHaveLength(1)
    })

    it('reads return copies', () => {
      const s = make()
      s.mergeImportedGames('u', [game(1)], '2026-12-25T10:00:00.000Z')
      s.getImportedGames().games[0].sanPlies.push('x')
      expect(s.getImportedGames().games[0].sanPlies).toEqual(['e4', 'e5', 'Nf3'])
    })

    it('clearImportedGames removes only the imported data', () => {
      const s = make()
      s.addAttempt({ openingId: 'vienna', itemKey: 'a', movePlayed: 'e4', expected: ['e4'], result: 'correct', timestamp: 1 })
      s.setStreak({ current: 2, longest: 3, lastCompletedDate: '2026-12-24' })
      s.setOverallRating({ rating: 1200, attempted: 9 })
      s.mergeImportedGames('u', [game(1), game(2)], '2026-12-25T10:00:00.000Z')
      s.clearImportedGames()
      expect(s.getImportedGames()).toEqual({ username: '', lastImport: '', games: [] })
      expect(s.getAttempts()).toHaveLength(1)
      expect(s.getStreak().current).toBe(2)
      expect(s.getRatings().overall).toEqual({ rating: 1200, attempted: 9 })
    })

    it('round-trips through export and import', () => {
      const s = make()
      s.setStreak({ current: 1, longest: 1, lastCompletedDate: '2026-12-24' })
      s.mergeImportedGames('u', [game(1), game(2, { opponentRating: null, result: 'draw', timeClass: 'daily', userColor: 'black' })], '2026-12-25T10:00:00.000Z')
      const text = s.exportProgress()
      const other = make()
      expect(other.importProgress(text)).toEqual({ ok: true })
      expect(other.getImportedGames()).toEqual(s.getImportedGames())
      expect(other.exportProgress()).toBe(text)
    })

    it('Reset (clearProgress) also empties the section', () => {
      const s = make()
      s.mergeImportedGames('u', [game(1)], '2026-12-25T10:00:00.000Z')
      expect(s.clearProgress(true)).toBe(true)
      expect(s.getImportedGames().games).toEqual([])
    })
  })
}

describe('imported games validation', () => {
  const withSection = (section: unknown) => ({ ...emptyDocument(), importedGames: section })
  const section = (games: unknown) => ({ username: 'u', lastImport: '2026-12-25T10:00:00.000Z', games })
  const err = (doc: unknown): string => {
    const r = validateDocument(doc)
    expect(r.ok).toBe(false)
    return r.ok ? '' : r.error
  }

  it('accepts a good section', () => {
    expect(validateDocument(withSection(section([game(1), game(2, { opponentRating: null })]))).ok).toBe(true)
  })

  it('accepts exactly 24 plies and rejects 25', () => {
    expect(validateDocument(withSection(section([game(1, { sanPlies: Array(24).fill('e4') })]))).ok).toBe(true)
    expect(err(withSection(section([game(1, { sanPlies: Array(25).fill('e4') })])))).toBe(
      'document.importedGames.games[0].sanPlies: too many plies (25, max 24)',
    )
  })

  const bad: [string, unknown, RegExp][] = [
    ['missing section', undefined, /document\.importedGames: missing/],
    ['section not an object', [], /document\.importedGames: expected an object/],
    ['non-array games', section('nope'), /document\.importedGames\.games: expected an array/],
    ['unknown result', section([game(1, { result: 'won' as never })]), /games\[0\]\.result: expected win, draw or loss/],
    ['unknown timeClass', section([game(1, { timeClass: 'classical' as never })]), /games\[0\]\.timeClass: expected bullet, blitz, rapid or daily/],
    ['bad url prefix', section([game(1, { url: 'https://example.com/game/1' })]), /games\[0\]\.url: expected a url starting with https:\/\/www\.chess\.com\//],
    ['bad color', section([game(1, { userColor: 'red' as never })]), /games\[0\]\.userColor/],
    ['bad date', section([game(1, { date: '2026-13-40' })]), /games\[0\]\.date/],
    ['bad opponentRating', section([game(1, { opponentRating: 'x' as never })]), /games\[0\]\.opponentRating/],
    ['bad lastImport', { username: 'u', lastImport: 'yesterday', games: [] }, /lastImport: expected an ISO timestamp/],
    ['non-string ply', section([game(1, { sanPlies: [1 as never] })]), /sanPlies\[0\]: expected a string/],
  ]
  for (const [label, value, re] of bad) {
    it(`rejects ${label}`, () => {
      const doc: Record<string, unknown> = { ...emptyDocument() }
      if (value === undefined) delete doc.importedGames
      else doc.importedGames = value
      expect(err(doc)).toMatch(re)
    })
  }

  it('an import with a malformed section is refused and changes nothing', () => {
    const s = new InMemoryProgressStore()
    s.mergeImportedGames('u', [game(1)], '2026-12-25T10:00:00.000Z')
    const text = JSON.stringify(withSection(section([game(9, { result: 'x' as never })])))
    const r = s.importProgress(text)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('importedGames.games[0].result')
    expect(s.getImportedGames().games).toHaveLength(1)
    expect(parseProgress(text).ok).toBe(false)
  })
})

describe('imported games robustness', () => {
  class QuotaStorage extends FakeStorage {
    full = false
    override setItem(key: string, value: string): void {
      if (this.full) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
      super.setItem(key, value)
    }
  }

  it('a corrupt stored section is reported, backed up and never overwritten', () => {
    const storage = new FakeStorage()
    const raw = JSON.stringify({ ...emptyDocument(), importedGames: { username: 'u', lastImport: '', games: 'corrupt' } })
    storage.setItem(STORAGE_KEY, raw)
    const store = new LocalStorageProgressStore(storage)
    expect(store.getHealth().corruption?.reason).toContain('importedGames.games')
    expect(store.getCorruptRaw()).toBe(raw)
    expect(store.getImportedGames().games).toEqual([]) // runs on an empty in-memory document
    store.mergeImportedGames('u', [game(1)], '2026-12-25T10:00:00.000Z')
    expect(storage.getItem(STORAGE_KEY)).toBe(raw) // nothing written
  })

  it('storage full on save: no throw, failure reported, games kept in memory, saved on recovery', () => {
    const storage = new QuotaStorage()
    const store = new LocalStorageProgressStore(storage)
    storage.full = true
    let result: { added: number; duplicate: number } | undefined
    expect(() => {
      result = store.mergeImportedGames('u', [game(1), game(2)], '2026-12-25T10:00:00.000Z')
    }).not.toThrow()
    expect(result).toEqual({ added: 2, duplicate: 0 })
    expect(store.getHealth().writeFailed).toBe(true)
    expect(store.getImportedGames().games).toHaveLength(2)
    storage.full = false
    store.clearImportedGames()
    expect(store.getHealth().writeFailed).toBe(false)
    expect(JSON.parse(storage.getItem(STORAGE_KEY)!).importedGames.games).toEqual([])
  })

  it('merge inside a transaction that throws is rolled back', () => {
    const s = new InMemoryProgressStore()
    expect(() =>
      s.transaction(() => {
        s.mergeImportedGames('u', [game(1)], '2026-12-25T10:00:00.000Z')
        throw new Error('boom')
      }),
    ).toThrow('boom')
    expect(s.getImportedGames().games).toEqual([])
  })
})
