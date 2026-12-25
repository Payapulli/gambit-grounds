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
 * symbols, bigints and non-plain objects (Date, Map, class instances; only
 * Object.prototype or null prototypes are plain) throw. Output objects have a
 * null prototype, so a "__proto__" key stays data.
 *
 * contentHash (note text freshness, D45) = sha256 of canonicalJson of the
 * note's user-visible content (schema.ts noteContent).
 *
 * packetHash = sha256 (hex) of canonicalJson(packet).
 */
import { createHash } from 'node:crypto'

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
      // Only plain data objects: a Date, Map, Set, class instance etc. would be
      // silently turned into something else by JSON.stringify.
      const proto = Object.getPrototypeOf(value)
      if (proto !== Object.prototype && proto !== null) throw new Error(`canonicalJson: non-plain object at ${path}`)
      // A null-prototype output keeps a "__proto__" key as ordinary data.
      const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>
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

/** sha256 (lowercase hex) of the canonical JSON of a note's user-visible content (schema.ts noteContent). */
export function contentHash(content: unknown): string {
  return createHash('sha256').update(canonicalJson(content), 'utf8').digest('hex')
}
