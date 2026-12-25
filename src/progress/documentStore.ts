import { parseProgress, serializeProgress } from './exportImport'
import type { ImportResult, ProgressStore } from './store'
import {
  emptyDocument,
  type Attempt,
  type DailySession,
  type ItemState,
  type ProgressDocument,
  type RatingState,
  type Ratings,
  type StreakState,
} from './types'

const clone = <T>(v: T): T => structuredClone(v)

/** Shared implementation: holds the document in memory and calls `persist` after every change. */
export abstract class DocumentProgressStore implements ProgressStore {
  protected doc: ProgressDocument

  protected constructor(doc: ProgressDocument) {
    this.doc = doc
  }

  /** Called after every mutation. */
  protected abstract persist(): void

  addAttempt(attempt: Attempt): void {
    this.doc.attempts.push(clone(attempt))
    this.persist()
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
    this.persist()
  }

  getRatings(): Ratings {
    return clone(this.doc.ratings)
  }

  setOpeningRating(openingId: string, state: RatingState): void {
    this.doc.ratings.openings[openingId] = clone(state)
    this.persist()
  }

  setOverallRating(state: RatingState): void {
    this.doc.ratings.overall = clone(state)
    this.persist()
  }

  getSession(): DailySession | null {
    return clone(this.doc.session)
  }

  setSession(session: DailySession | null): void {
    this.doc.session = clone(session)
    this.persist()
  }

  getStreak(): StreakState {
    return clone(this.doc.streak)
  }

  setStreak(streak: StreakState): void {
    this.doc.streak = clone(streak)
    this.persist()
  }

  exportProgress(): string {
    return serializeProgress(this.doc)
  }

  importProgress(json: string): ImportResult {
    const parsed = parseProgress(json)
    if (!parsed.ok) return parsed
    this.doc = parsed.doc
    this.persist()
    return { ok: true }
  }

  clearProgress(confirm: boolean): boolean {
    if (confirm !== true) return false
    this.doc = emptyDocument()
    this.persist()
    return true
  }
}
