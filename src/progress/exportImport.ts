import { REPERTOIRE_OPENINGS } from '../repertoire/openings'
import { migrateDocument } from './migrate'
import { validateDocument } from './validation'
import type { ProgressDocument } from './types'

/** The document as pretty JSON text (the export file content). */
export function serializeProgress(doc: ProgressDocument): string {
  return JSON.stringify(doc, null, 2)
}

/** How import errors name the document (never "stored progress": nothing stored is involved). */
export const IMPORT_SUBJECT = 'the imported file'

export type ParseResult = { ok: true; doc: ProgressDocument } | { ok: false; error: string }

/**
 * Parses and validates import text; never throws. A backup from an older
 * schema version runs through the same migration hook as stored data first,
 * so an export made before an upgrade still imports.
 */
export function parseProgress(json: string, knownOpeningIds: readonly string[] = REPERTOIRE_OPENINGS.map((o) => o.id)): ParseResult {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    return { ok: false, error: 'Not valid JSON: the file could not be read.' }
  }
  const isObj = typeof value === 'object' && value !== null && !Array.isArray(value)
  if (isObj && typeof (value as Record<string, unknown>).schemaVersion === 'number') {
    const migrated = migrateDocument(value, undefined, undefined, IMPORT_SUBJECT)
    if (!migrated.ok) return { ok: false, error: `document.schemaVersion: ${migrated.error}` }
    value = migrated.doc
  }
  return validateDocument(value, { knownOpeningIds })
}
