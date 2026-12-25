/**
 * Canonical JSON and the packet hash (T-306, D45). Node only (node:crypto):
 * used at build time by the notes:packets generator and, later, by the note
 * validator. Kept apart from ./packet.ts so the packet types and builder stay
 * importable from browser code.
 *
 * canonicalJson: JSON with every object's keys sorted (recursively, plain
 * code-unit order); array order is kept (arrays are ordered data). Values that
 * JSON cannot represent exactly are rejected instead of silently changed:
 * undefined (as a value or array item), non-finite numbers, functions,
 * symbols and bigints throw.
 *
 * packetHash = sha256 (hex) of canonicalJson(packet).
 *
 * contentHash (T-308) = sha256 (hex) of canonicalJson of the object made of
 * exactly the note's user-visible content fields NOTE_CONTENT_FIELDS:
 * positionKey, move, lineIdea, why, watchFor, ifDeviates, commonMistakes
 * (lists of {move, text}, order kept) and sourceIds (order kept). Not
 * covered: schemaVersion, generator, packetHash, contentHash, status, so
 * approving a note (status) does not change its contentHash, but any edit of
 * its text does.
 */
import { createHash } from 'node:crypto'
import type { NoteRecord } from './schema'

export const NOTE_CONTENT_FIELDS = ['positionKey', 'move', 'lineIdea', 'why', 'watchFor', 'ifDeviates', 'commonMistakes', 'sourceIds'] as const
export type NoteContent = Pick<NoteRecord, (typeof NOTE_CONTENT_FIELDS)[number]>

function canonical(value: unknown, path: string): unknown {
  if (value === null) return null
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return value
    case 'number':
      if (!Number.isFinite(value)) throw new Error(`canonicalJson: non-finite number at ${path}`)
      return value
    case 'object': {
      if (Array.isArray(value)) return value.map((v, i) => canonical(v, `${path}[${i}]`))
      const out: Record<string, unknown> = {}
      for (const k of Object.keys(value as Record<string, unknown>).sort()) {
        const v = (value as Record<string, unknown>)[k]
        if (v === undefined) throw new Error(`canonicalJson: undefined at ${path}.${k}`)
        out[k] = canonical(v, `${path}.${k}`)
      }
      return out
    }
    default:
      throw new Error(`canonicalJson: unsupported ${typeof value} at ${path}`)
  }
}

/** JSON with recursively sorted object keys; throws on values JSON cannot hold exactly. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonical(value, '$'))
}

/** sha256 (lowercase hex) of the canonical JSON of `packet`. */
export function packetHash(packet: unknown): string {
  return createHash('sha256').update(canonicalJson(packet), 'utf8').digest('hex')
}

/** sha256 (lowercase hex) of the canonical JSON of the note's NOTE_CONTENT_FIELDS (other fields are ignored). */
export function noteContentHash(note: NoteContent): string {
  const content: Record<string, unknown> = {}
  for (const k of NOTE_CONTENT_FIELDS) content[k] = note[k]
  return createHash('sha256').update(canonicalJson(content), 'utf8').digest('hex')
}
