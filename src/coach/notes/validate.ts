/**
 * The coach-note validator (T-308, D45/D46): `npm run notes:validate` and the
 * vitest test src/coach/notes/notesData.test.ts run it over every notes file.
 * Node only (reads files, uses ./hash.ts).
 *
 * Notes file layout: data/coach/notes/<set>.json, one file per packet set,
 * apart from the packets (data/coach/packets/<set>.json, which the notes are
 * checked against):
 *   { "schemaVersion": 1, "set": "<set>", "notes": [ NoteRecord, ... ] }
 * Strict: unknown or missing fields fail, `set` must equal the file name, the
 * packets file of the set must exist, and each (positionKey, move) may have
 * at most one note, which must match a stored packet.
 *
 * Every note, whatever its status, must pass, in this order:
 *   1. schema + structural lint (./lint.ts; schema errors stop here);
 *   2. word rules (./words.ts: eval, absolute and frequency words vs bands);
 *   3. copy detection (./copy.ts against the full text of every
 *      data/raw/sources/*.txt page);
 *   4. freshness: note.packetHash equals the stored packet's packetHash (and
 *      the stored packetHash equals packetHash(stored packet)); contentHash
 *      equals noteContentHash(note) (./hash.ts).
 * The stored packets themselves are proven fresh by packet.test.ts, which
 * rebuilds every packet from the recorded engine output.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildCorpus, copyErrors, type SourceCorpus } from './copy'
import { noteContentHash, packetHash } from './hash'
import { lintNote, type LintError } from './lint'
import type { PacketsFile, StoredPacket } from './packetsFile'
import { noteSchemaErrors, type NoteRecord } from './schema'
import { wordRuleErrors } from './words'

export const NOTES_FILE_VERSION = 1
export const NOTES_DIR = 'data/coach/notes'
export const PACKETS_DIR = 'data/coach/packets'
export const SOURCES_DIR = 'data/raw/sources'

export interface NotesFile {
  schemaVersion: typeof NOTES_FILE_VERSION
  set: string
  notes: NoteRecord[]
}

export interface ValidationError {
  file: string
  /** "positionKey | move" of the note, or null for a file-level problem. */
  note: string | null
  section: string
  message: string
}

/** Freshness of a schema-valid note against its stored packet. */
export function freshnessErrors(note: NoteRecord, stored: StoredPacket): LintError[] {
  const out: LintError[] = []
  const actual = packetHash(stored.packet)
  if (actual !== stored.packetHash) out.push({ section: 'freshness', message: `the stored packetHash ${stored.packetHash} does not match the stored packet (${actual}); the packets file is corrupt` })
  if (note.packetHash !== stored.packetHash) {
    out.push({ section: 'freshness', message: `stale packetHash: the note was written from packet ${note.packetHash}, the stored packet is ${stored.packetHash}; rewrite the note from the current packet` })
  }
  const content = noteContentHash(note)
  if (note.contentHash !== content) {
    out.push({ section: 'freshness', message: `stale contentHash: the text changed since the hash was set (expected ${content}); a changed note must be re-reviewed` })
  }
  return out
}

/** Every problem of one note against its stored packet: lint, word rules, copy, freshness. */
export function validateNote(x: unknown, stored: StoredPacket, corpus: SourceCorpus): LintError[] {
  const lint = lintNote(x, stored.packet)
  if (lint.some((e) => e.section === 'schema')) return lint
  const note = x as NoteRecord
  return [...lint, ...wordRuleErrors(note, stored.packet), ...copyErrors(note, corpus), ...freshnessErrors(note, stored)]
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const pairKey = (p: { positionKey: string; move: string }) => `${p.positionKey} | ${p.move}`

/** Every problem of a parsed notes file `x` named `file` (<set>.json), against the set's packets file (null when missing). */
export function validateNotesFile(x: unknown, file: string, packets: PacketsFile | null, corpus: SourceCorpus): ValidationError[] {
  const out: ValidationError[] = []
  const fileErr = (message: string) => out.push({ file, note: null, section: 'file', message })
  if (!isObj(x)) {
    fileErr('must be an object {schemaVersion, set, notes}')
    return out
  }
  for (const k of Object.keys(x)) if (!['schemaVersion', 'set', 'notes'].includes(k)) fileErr(`unknown field "${k}"`)
  if (x.schemaVersion !== NOTES_FILE_VERSION) fileErr(`schemaVersion must be ${NOTES_FILE_VERSION}`)
  const set = file.replace(/\.json$/, '')
  if (x.set !== set) fileErr(`set must be "${set}" (the file name), got ${JSON.stringify(x.set)}`)
  if (!Array.isArray(x.notes)) {
    fileErr('notes must be a list')
    return out
  }
  if (!packets) {
    if (x.notes.length > 0) fileErr(`no packets file ${PACKETS_DIR}/${set}.json for this set`)
    return out
  }
  const byPair = new Map(packets.packets.map((p) => [pairKey(p), p]))
  const seen = new Set<string>()
  x.notes.forEach((n, i) => {
    const schema = noteSchemaErrors(n, `notes[${i}]`)
    if (schema.length > 0) {
      for (const message of schema) out.push({ file, note: `notes[${i}]`, section: 'schema', message })
      return
    }
    const note = n as NoteRecord
    const key = pairKey(note)
    if (seen.has(key)) {
      out.push({ file, note: key, section: 'file', message: 'duplicate note for this position and move' })
      return
    }
    seen.add(key)
    const stored = byPair.get(key)
    if (!stored) {
      out.push({ file, note: key, section: 'file', message: `no stored packet for this position and move in ${PACKETS_DIR}/${set}.json` })
      return
    }
    for (const e of validateNote(note, stored, corpus)) out.push({ file, note: key, ...e })
  })
  return out
}

/** The copy-detection corpus: the full text of every *.txt page in `dir`. */
export function loadSourceCorpus(dir: string): SourceCorpus {
  const files = readdirSync(dir).filter((f) => f.endsWith('.txt')).sort()
  if (files.length === 0) throw new Error(`no source pages (*.txt) in ${dir}`)
  return buildCorpus(files.map((f) => ({ name: f, text: readFileSync(join(dir, f), 'utf8') })))
}

/** Validates every notes file (*.json) in `notesDir`; a missing or empty directory is an empty set (passes). */
export function validateNotesDir(
  notesDir: string,
  packetsDir: string,
  corpus: SourceCorpus,
): { files: string[]; notes: number; errors: ValidationError[] } {
  const files = existsSync(notesDir) ? readdirSync(notesDir).filter((f) => f.endsWith('.json')).sort() : []
  const errors: ValidationError[] = []
  let notes = 0
  for (const f of files) {
    let x: unknown
    try {
      x = JSON.parse(readFileSync(join(notesDir, f), 'utf8'))
    } catch (e) {
      errors.push({ file: f, note: null, section: 'file', message: `not valid JSON: ${(e as Error).message}` })
      continue
    }
    if (isObj(x) && Array.isArray(x.notes)) notes += x.notes.length
    const pf = join(packetsDir, f)
    const packets = existsSync(pf) ? (JSON.parse(readFileSync(pf, 'utf8')) as PacketsFile) : null
    errors.push(...validateNotesFile(x, f, packets, corpus))
  }
  return { files, notes, errors }
}

/** One line per error, for test output and the notes:validate summary. */
export function formatErrors(errors: readonly ValidationError[]): string[] {
  return errors.map((e) => `${e.file}${e.note ? ` [${e.note}]` : ''} ${e.section}: ${e.message}`)
}
