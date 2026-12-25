import { validateDocument } from './validation'
import type { ProgressDocument } from './types'

/** The document as pretty JSON text (the export file content). */
export function serializeProgress(doc: ProgressDocument): string {
  return JSON.stringify(doc, null, 2)
}

export type ParseResult = { ok: true; doc: ProgressDocument } | { ok: false; error: string }

/** Parses and validates import text; never throws. */
export function parseProgress(json: string): ParseResult {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    return { ok: false, error: 'Not valid JSON: the file could not be read.' }
  }
  return validateDocument(value)
}
