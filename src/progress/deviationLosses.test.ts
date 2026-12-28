import { describe, expect, it } from 'vitest'
import { parseProgress } from './exportImport'
import { LocalStorageProgressStore, STORAGE_KEY } from './localStorage'
import { InMemoryProgressStore } from './memory'
import type { ProgressStore } from './store'
import { FakeStorage } from './testSupport'
import { emptyDocument, MAX_DEVIATION_LOSS_CP, type GameSummary } from './types'
import { validateDocument } from './validation'

/** T-701: the optional deviation-loss cache section. Synthetic keys and games only. */

const POS = 'rnbqkb1r/pppp1ppp/5n2/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR w KQkq -'
const KEY = `${POS}|f4`

const game: GameSummary = {
  url: 'https://www.chess.com/game/live/1201',
  userColor: 'white',
  result: 'win',
  timeClass: 'rapid',
  date: '2026-12-20',
  opponentRating: null,
  sanPlies: ['e4', 'e5', 'Nc3'],
}

const impls: [string, () => ProgressStore][] = [
  ['InMemoryProgressStore', () => new InMemoryProgressStore()],
  ['LocalStorageProgressStore', () => new LocalStorageProgressStore(new FakeStorage())],
]

for (const [name, make] of impls) {
  describe(`deviation-loss cache (${name})`, () => {
    it('starts empty and an empty document has no section (older documents unchanged)', () => {
      const s = make()
      expect(s.getDeviationLosses()).toEqual({})
      expect('deviationLosses' in JSON.parse(s.exportProgress())).toBe(false)
    })

    it('stores, returns copies, and round-trips through export and import', () => {
      const s = make()
      s.setDeviationLoss(KEY, { lossCp: 120 })
      s.getDeviationLosses()[KEY].lossCp = 5
      expect(s.getDeviationLosses()).toEqual({ [KEY]: { lossCp: 120 } })
      const text = s.exportProgress()
      const other = make()
      expect(other.importProgress(text)).toEqual({ ok: true })
      expect(other.getDeviationLosses()).toEqual({ [KEY]: { lossCp: 120 } })
      expect(other.exportProgress()).toBe(text)
    })

    it('rejects a malformed key or value without changing anything', () => {
      const s = make()
      s.setDeviationLoss(KEY, { lossCp: 0 })
      expect(() => s.setDeviationLoss('no-bar', { lossCp: 1 })).toThrow(/expected a key/)
      expect(() => s.setDeviationLoss(KEY, { lossCp: -1 })).toThrow(/lossCp/)
      expect(() => s.setDeviationLoss(KEY, { lossCp: 1.5 })).toThrow(/lossCp/)
      expect(() => s.setDeviationLoss(KEY, { lossCp: MAX_DEVIATION_LOSS_CP + 1 })).toThrow(/lossCp/)
      expect(s.getDeviationLosses()).toEqual({ [KEY]: { lossCp: 0 } })
    })

    it('clearImportedGames also clears the cache; repertoire progress stays', () => {
      const s = make()
      s.setStreak({ current: 2, longest: 3, lastCompletedDate: '2026-12-24' })
      s.mergeImportedGames('test_user_a', [game], '2026-12-25T10:00:00.000Z')
      s.setDeviationLoss(KEY, { lossCp: 50 })
      s.clearImportedGames()
      expect(s.getDeviationLosses()).toEqual({})
      expect(s.getStreak().current).toBe(2)
    })

    it('Reset clears it', () => {
      const s = make()
      s.setDeviationLoss(KEY, { lossCp: 50 })
      expect(s.clearProgress(true)).toBe(true)
      expect(s.getDeviationLosses()).toEqual({})
    })

    it('a set inside a transaction that throws is rolled back', () => {
      const s = make()
      expect(() =>
        s.transaction(() => {
          s.setDeviationLoss(KEY, { lossCp: 50 })
          throw new Error('boom')
        }),
      ).toThrow('boom')
      expect(s.getDeviationLosses()).toEqual({})
    })
  })
}

describe('deviation-loss cache validation and persistence', () => {
  it('validates the section when present and keeps it', () => {
    const r = validateDocument({ ...emptyDocument(), deviationLosses: { [KEY]: { lossCp: 2000 } } })
    expect(r.ok && r.doc.deviationLosses).toEqual({ [KEY]: { lossCp: 2000 } })
  })

  const bad: [string, unknown, RegExp][] = [
    ['not an object', [], /document\.deviationLosses: expected an object/],
    ['bad key', { nope: { lossCp: 1 } }, /expected a key/],
    ['missing lossCp', { [KEY]: {} }, /lossCp: missing/],
    ['out of range', { [KEY]: { lossCp: 2001 } }, /lossCp: out of range/],
  ]
  for (const [label, value, re] of bad) {
    it(`rejects ${label}`, () => {
      const r = validateDocument({ ...emptyDocument(), deviationLosses: value })
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.error).toMatch(re)
      expect(parseProgress(JSON.stringify({ ...emptyDocument(), deviationLosses: value })).ok).toBe(false)
    })
  }

  it('survives a reload from localStorage', () => {
    const storage = new FakeStorage()
    new LocalStorageProgressStore(storage).setDeviationLoss(KEY, { lossCp: 77 })
    expect(JSON.parse(storage.getItem(STORAGE_KEY)!).deviationLosses).toEqual({ [KEY]: { lossCp: 77 } })
    expect(new LocalStorageProgressStore(storage).getDeviationLosses()).toEqual({ [KEY]: { lossCp: 77 } })
  })
})
