/**
 * Coach note schema, version 1 (T-307, D46; docs/milestones/M3-coach-voice.md
 * "Amendment 2026-12-25 (D46)"). This file is the SINGLE definition of a
 * curated coach note; `noteSchemaErrors` / `parseNote` are its executable form.
 *
 * A note is plain text about one (position, move) pair: no claims, no
 * text-to-claim binding. The text is written at build time from the fact
 * packet (./packet.ts) and reviewed one by one (T-311). Structure against the
 * packet (squares, pieces, SAN, side, limits, entries) is checked by
 * ./lint.ts; this file checks shape only.
 *
 * Strict parse: every field is required, unknown fields are rejected at every
 * level, and every value must have the right type. Text fields must be
 * non-empty after trimming.
 */

export const NOTE_SCHEMA_VERSION = 1

/** Draft until the T-311 reviewer approves it; rejected notes are never shown. */
export const NOTE_STATUSES = ['draft', 'approved', 'rejected'] as const
export type NoteStatus = (typeof NOTE_STATUSES)[number]

/** One ifDeviates / commonMistakes entry: a move that has its own packet sub-entry, and a short text about it. */
export interface NoteEntry {
  /** SAN, exactly as chess.js writes it (= a packet.alternatives[].san). */
  move: string
  text: string
}

export interface NoteRecord {
  schemaVersion: typeof NOTE_SCHEMA_VERSION
  /** First four FEN fields of the position before the move (= packet.positionKey). */
  positionKey: string
  /** SAN of the move the note is about (= packet.move.san). */
  move: string
  /** The long-term idea of this line (<= 40 words, lint.ts). */
  lineIdea: string
  /** Why this move (<= 35 words). */
  why: string
  /** What to watch for next (<= 25 words). */
  watchFor: string
  /** What to do if this move is replaced by another one (each text <= 30 words). */
  ifDeviates: NoteEntry[]
  /** Typical mistakes instead of this move (each text <= 30 words). */
  commonMistakes: NoteEntry[]
  /** Footnote only: ids of the ideas / line notes attached to the packet (packet.internal.sources[].ownerId). */
  sourceIds: string[]
  generator: { model: string; date: string }
  /** sha256 of the packet the note was written from (hash.ts packetHash). */
  packetHash: string
  /** sha256 of the note's user-visible content (computed and checked by T-308). */
  contentHash: string
  status: NoteStatus
}

// ---- executable schema -------------------------------------------------------------

export const NOTE_FIELDS = [
  'schemaVersion',
  'positionKey',
  'move',
  'lineIdea',
  'why',
  'watchFor',
  'ifDeviates',
  'commonMistakes',
  'sourceIds',
  'generator',
  'packetHash',
  'contentHash',
  'status',
] as const

const ENTRY_FIELDS = ['move', 'text'] as const
const GENERATOR_FIELDS = ['model', 'date'] as const

const HASH_RE = /^[0-9a-f]{64}$/
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
/** Loose SAN shape (legality is lint.ts's job): piece move, pawn move/capture with optional promotion, castling; optional +/#. */
const SAN_SHAPE_RE = /^(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?[1-8](?:=[QRBN])?)[+#]?$/

type Obj = Record<string, unknown>

function isObj(x: unknown): x is Obj {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return false
  const p = Object.getPrototypeOf(x)
  return p === Object.prototype || p === null
}

const has = (o: Obj, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k)

/** Unknown keys are errors; missing keys are errors. Returns the keys that are present. */
function fields(o: Obj, allowed: readonly string[], path: string, errs: string[]): Set<string> {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) errs.push(`${path}: unknown field "${k}"`)
  const present = new Set<string>()
  for (const k of allowed) {
    if (!has(o, k) || o[k] === undefined) errs.push(`${path}: missing field "${k}"`)
    else present.add(k)
  }
  return present
}

function text(v: unknown, path: string, errs: string[]): void {
  if (typeof v !== 'string') errs.push(`${path}: must be a string`)
  else if (v.trim().length === 0) errs.push(`${path}: must not be empty`)
}

function san(v: unknown, path: string, errs: string[]): void {
  if (typeof v !== 'string' || !SAN_SHAPE_RE.test(v)) errs.push(`${path}: must be a SAN move`)
}

function validDate(v: string): boolean {
  const m = DATE_RE.exec(v)
  if (!m) return false
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3])
}

function entries(v: unknown, path: string, errs: string[]): void {
  if (!Array.isArray(v)) {
    errs.push(`${path}: must be a list of {move, text}`)
    return
  }
  const seen = new Set<string>()
  v.forEach((e, i) => {
    const p = `${path}[${i}]`
    if (!isObj(e)) {
      errs.push(`${p}: must be {move, text}`)
      return
    }
    const got = fields(e, ENTRY_FIELDS, p, errs)
    if (got.has('move')) {
      san(e.move, `${p}.move`, errs)
      if (typeof e.move === 'string') {
        if (seen.has(e.move)) errs.push(`${p}.move: duplicate entry for ${e.move}`)
        seen.add(e.move)
      }
    }
    if (got.has('text')) text(e.text, `${p}.text`, errs)
  })
}

/** Every schema problem of `x` as a note record (empty when the shape is valid). */
export function noteSchemaErrors(x: unknown, path = 'note'): string[] {
  const errs: string[] = []
  if (!isObj(x)) return [`${path}: must be an object`]
  const got = fields(x, NOTE_FIELDS, path, errs)

  if (got.has('schemaVersion') && x.schemaVersion !== NOTE_SCHEMA_VERSION) errs.push(`${path}.schemaVersion: must be ${NOTE_SCHEMA_VERSION}`)
  if (got.has('positionKey')) {
    if (typeof x.positionKey !== 'string' || x.positionKey.split(' ').length !== 4) errs.push(`${path}.positionKey: must be the first four FEN fields`)
  }
  if (got.has('move')) san(x.move, `${path}.move`, errs)
  for (const k of ['lineIdea', 'why', 'watchFor'] as const) if (got.has(k)) text(x[k], `${path}.${k}`, errs)
  for (const k of ['ifDeviates', 'commonMistakes'] as const) if (got.has(k)) entries(x[k], `${path}.${k}`, errs)
  if (got.has('sourceIds')) {
    const s = x.sourceIds
    if (!Array.isArray(s)) errs.push(`${path}.sourceIds: must be a list of strings`)
    else {
      s.forEach((id, i) => text(id, `${path}.sourceIds[${i}]`, errs))
      if (new Set(s).size !== s.length) errs.push(`${path}.sourceIds: duplicate id`)
    }
  }
  if (got.has('generator')) {
    const g = x.generator
    const p = `${path}.generator`
    if (!isObj(g)) errs.push(`${p}: must be {model, date}`)
    else {
      const gg = fields(g, GENERATOR_FIELDS, p, errs)
      if (gg.has('model')) text(g.model, `${p}.model`, errs)
      if (gg.has('date') && (typeof g.date !== 'string' || !validDate(g.date))) errs.push(`${p}.date: must be a real date YYYY-MM-DD`)
    }
  }
  for (const k of ['packetHash', 'contentHash'] as const) {
    if (got.has(k) && (typeof x[k] !== 'string' || !HASH_RE.test(x[k] as string))) errs.push(`${path}.${k}: must be a sha256 hex digest`)
  }
  if (got.has('status') && (typeof x.status !== 'string' || !(NOTE_STATUSES as readonly string[]).includes(x.status))) {
    errs.push(`${path}.status: must be one of ${NOTE_STATUSES.join(', ')}`)
  }
  return errs
}

/** `x` as a NoteRecord; throws listing every schema problem. */
export function parseNote(x: unknown): NoteRecord {
  const errs = noteSchemaErrors(x)
  if (errs.length > 0) throw new Error(`invalid note:\n${errs.join('\n')}`)
  return x as NoteRecord
}
