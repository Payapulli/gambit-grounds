import { assertDeviationLoss, assertGameSummary, assertPinnedLine } from './validation'
import { parseProgress, serializeProgress } from './exportImport'
import type { CorruptionInfo, ImportResult, ProgressStore, StoreHealth } from './store'
import {
  DEFAULT_UNUSUAL_SETTING,
  type ProgressSettings,
  emptyDocument,
  emptyImportedGames,
  type GameSummary,
  type ImportedGames,
  type Attempt,
  type DailySession,
  type DeviationLoss,
  type ItemState,
  type ProgressDocument,
  type RatingState,
  type Ratings,
  type StreakState,
} from './types'

const clone = <T>(v: T): T => structuredClone(v)

/** Shared implementation: holds the document in memory and persists it after every change. */
export abstract class DocumentProgressStore implements ProgressStore {
  protected doc: ProgressDocument
  /** Set when the saved data was unreadable; the app works in memory and nothing is written until it is resolved. */
  protected corruption: CorruptionInfo | null
  private writeFailed = false
  private txDepth = 0
  private txDirty = false
  private readonly listeners = new Set<() => void>()

  protected constructor(doc: ProgressDocument, corruption: CorruptionInfo | null = null) {
    this.doc = doc
    this.corruption = corruption
  }

  /** Writes the document to the backing storage; may throw (e.g. storage full). */
  protected abstract persist(): void

  /**
   * Called after every mutation. Inside a transaction the write is deferred to
   * its end. A failing write never throws: the in-memory document stays
   * current and the failure is reported through getHealth.
   */
  protected changed(): void {
    if (this.txDepth > 0) {
      this.txDirty = true
      return
    }
    this.flush()
  }

  private flush(): void {
    let failed = false
    try {
      this.persist()
    } catch {
      failed = true
    }
    if (failed !== this.writeFailed) {
      this.writeFailed = failed
      this.notifyHealth()
    }
  }

  protected notifyHealth(): void {
    for (const l of [...this.listeners]) l()
  }

  getHealth(): StoreHealth {
    return { corruption: this.corruption && { ...this.corruption }, writeFailed: this.writeFailed }
  }

  subscribeHealth(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
   * Runs `fn` as one unit: every change it makes is persisted in ONE write at
   * the end. If `fn` throws, the in-memory document is restored and nothing is
   * written.
   */
  transaction<T>(fn: () => T): T {
    const snapshot = this.txDepth === 0 ? clone(this.doc) : null
    this.txDepth++
    let result: T
    try {
      result = fn()
    } catch (e) {
      this.txDepth--
      if (snapshot) {
        this.doc = snapshot
        this.txDirty = false
      }
      throw e
    }
    this.txDepth--
    if (this.txDepth === 0 && this.txDirty) {
      this.txDirty = false
      this.flush()
    }
    return result
  }

  addAttempt(attempt: Attempt): void {
    this.doc.attempts.push(clone(attempt))
    this.changed()
  }

  getAttempts(openingId?: string): Attempt[] {
    const all = openingId === undefined ? this.doc.attempts : this.doc.attempts.filter((a) => a.openingId === openingId)
    return clone(all)
  }

  getItemState(openingId: string, itemKey: string): ItemState | undefined {
    const s = this.doc.items[openingId]?.[itemKey]
    return s && clone(s)
  }

  getItemStates(openingId: string): Record<string, ItemState> {
    return clone(this.doc.items[openingId] ?? {})
  }

  setItemState(openingId: string, itemKey: string, state: ItemState): void {
    ;(this.doc.items[openingId] ??= {})[itemKey] = clone(state)
    this.changed()
  }

  getRatings(): Ratings {
    return clone(this.doc.ratings)
  }

  setOpeningRating(openingId: string, state: RatingState): void {
    this.doc.ratings.openings[openingId] = clone(state)
    this.changed()
  }

  setOverallRating(state: RatingState): void {
    this.doc.ratings.overall = clone(state)
    this.changed()
  }

  getSession(): DailySession | null {
    return clone(this.doc.session)
  }

  setSession(session: DailySession | null): void {
    this.doc.session = clone(session)
    this.changed()
  }

  getStreak(): StreakState {
    return clone(this.doc.streak)
  }

  setStreak(streak: StreakState): void {
    this.doc.streak = clone(streak)
    this.changed()
  }

  getSettings(): ProgressSettings {
    return { unusualReplies: DEFAULT_UNUSUAL_SETTING, ...clone(this.doc.settings ?? {}) }
  }

  setSettings(settings: ProgressSettings): void {
    this.doc.settings = clone(settings)
    this.changed()
  }

  getImportedGames(): ImportedGames {
    return clone(this.doc.importedGames)
  }

  mergeImportedGames(username: string, batch: GameSummary[], lastImport: string): { added: number; duplicate: number } {
    const clean = batch.map((g, i) => assertGameSummary(g, `batch[${i}]`))
    const seen = new Set(this.doc.importedGames.games.map((g) => g.url))
    let duplicate = 0
    const fresh: GameSummary[] = []
    for (const g of clean) {
      if (seen.has(g.url)) {
        duplicate++
      } else {
        seen.add(g.url)
        fresh.push(g)
      }
    }
    this.doc.importedGames = { username, lastImport, games: [...this.doc.importedGames.games, ...fresh] }
    this.changed()
    return { added: fresh.length, duplicate }
  }

  clearImportedGames(): void {
    this.doc.importedGames = emptyImportedGames()
    delete this.doc.deviationLosses
    this.changed()
  }

  getDeviationLosses(): Record<string, DeviationLoss> {
    return clone(this.doc.deviationLosses ?? {})
  }

  setDeviationLoss(key: string, loss: DeviationLoss): void {
    const clean = assertDeviationLoss(key, loss)
    this.doc.deviationLosses = { ...(this.doc.deviationLosses ?? {}), [key]: clean }
    this.changed()
  }

  getPinnedLines(): Record<string, string[]> {
    return clone(this.doc.pinnedLines ?? {})
  }

  setPinnedLine(openingId: string, line: readonly string[] | null): void {
    const next = { ...(this.doc.pinnedLines ?? {}) }
    if (line === null) delete next[openingId]
    else next[openingId] = assertPinnedLine(openingId, [...line])
    if (Object.keys(next).length === 0) delete this.doc.pinnedLines
    else this.doc.pinnedLines = next
    this.changed()
  }

  exportProgress(): string {
    return serializeProgress(this.doc)
  }

  importProgress(json: string): ImportResult {
    const parsed = parseProgress(json)
    if (!parsed.ok) return parsed
    this.doc = parsed.doc
    this.resolveCorruption()
    this.changed()
    return { ok: true }
  }

  clearProgress(confirm: boolean): boolean {
    if (confirm !== true) return false
    this.doc = emptyDocument()
    this.resolveCorruption()
    this.changed()
    return true
  }

  /** The unreadable saved text (for the Export-backup option), or null when the saved data was fine. */
  getCorruptRaw(): string | null {
    return this.corruption ? this.corruption.raw : null
  }

  /** The user chose Reset or Import: the bad data is no longer in the way and writing resumes. */
  protected resolveCorruption(): void {
    if (!this.corruption) return
    this.corruption = null
    this.notifyHealth()
  }
}
