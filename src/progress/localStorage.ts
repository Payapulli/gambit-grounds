import { DocumentProgressStore } from './documentStore'
import { migrateDocument } from './migrate'
import { validateDocument } from './validation'
import { emptyDocument, type ProgressDocument } from './types'

/** The single localStorage key holding the whole versioned document. */
export const STORAGE_KEY = 'gambit-grounds.progress'

/** The part of the Web Storage API the store needs (lets tests inject a fake). */
export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/**
 * Loads the stored document, running the migration hook first. Unreadable or
 * invalid stored data yields an empty document in memory; the bad text stays
 * in storage until the next change overwrites it.
 */
function load(storage: StorageLike): ProgressDocument {
  const raw = storage.getItem(STORAGE_KEY)
  if (raw === null) return emptyDocument()
  try {
    const migrated = migrateDocument(JSON.parse(raw))
    if (!migrated.ok) return emptyDocument()
    const valid = validateDocument(migrated.doc)
    return valid.ok ? valid.doc : emptyDocument()
  } catch {
    return emptyDocument()
  }
}

export class LocalStorageProgressStore extends DocumentProgressStore {
  private readonly storage: StorageLike

  constructor(storage: StorageLike = globalThis.localStorage) {
    super(load(storage))
    this.storage = storage
  }

  protected persist(): void {
    this.storage.setItem(STORAGE_KEY, JSON.stringify(this.doc))
  }

  override clearProgress(confirm: boolean): boolean {
    if (confirm !== true) return false
    this.doc = emptyDocument()
    this.storage.removeItem(STORAGE_KEY)
    return true
  }
}
