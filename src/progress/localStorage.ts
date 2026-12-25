import { DocumentProgressStore } from './documentStore'
import { migrateDocument } from './migrate'
import type { CorruptionInfo } from './store'
import { validateDocument } from './validation'
import { emptyDocument, type ProgressDocument } from './types'

/** The single localStorage key holding the whole versioned document. */
export const STORAGE_KEY = 'gambit-grounds.progress'

/** Unreadable saved text is copied here (then `.2`, `.3` when a different earlier backup exists). */
export const BACKUP_KEY = `${STORAGE_KEY}.corrupt-backup`

/** The part of the Web Storage API the store needs (lets tests inject a fake). */
export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/** Copies `raw` under a backup key without overwriting a different earlier backup; returns the key used. */
function backUp(storage: StorageLike, raw: string): string {
  for (let n = 1; n < 50; n++) {
    const key = n === 1 ? BACKUP_KEY : `${BACKUP_KEY}.${n}`
    try {
      const existing = storage.getItem(key)
      if (existing === raw) return key
      if (existing === null) {
        storage.setItem(key, raw)
        return key
      }
    } catch {
      return key // storage refuses: the raw text still lives in memory for Export backup
    }
  }
  return BACKUP_KEY
}

/**
 * Loads the stored document, running the migration hook first. Unreadable or
 * invalid stored data is NOT treated as empty silently: the raw text is kept
 * under a backup key and reported as corruption (the app then runs on an empty
 * in-memory document and writes nothing until Reset or Import).
 */
function load(storage: StorageLike): { doc: ProgressDocument; corruption: CorruptionInfo | null } {
  const raw = storage.getItem(STORAGE_KEY)
  if (raw === null) return { doc: emptyDocument(), corruption: null }
  const bad = (reason: string) => ({
    doc: emptyDocument(),
    corruption: { reason, raw, backupKey: backUp(storage, raw) },
  })
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return bad('the saved progress is not valid JSON')
  }
  const migrated = migrateDocument(parsed)
  if (!migrated.ok) return bad(migrated.error)
  const valid = validateDocument(migrated.doc)
  return valid.ok ? { doc: valid.doc, corruption: null } : bad(valid.error)
}

export class LocalStorageProgressStore extends DocumentProgressStore {
  private readonly storage: StorageLike

  constructor(storage: StorageLike = globalThis.localStorage) {
    const loaded = load(storage)
    super(loaded.doc, loaded.corruption)
    this.storage = storage
  }

  protected persist(): void {
    if (this.corruption) return // keep the unreadable data in place until Reset or Import
    this.storage.setItem(STORAGE_KEY, JSON.stringify(this.doc))
  }

  override clearProgress(confirm: boolean): boolean {
    if (confirm !== true) return false
    this.doc = emptyDocument()
    this.resolveCorruption()
    this.storage.removeItem(STORAGE_KEY)
    return true
  }
}
