/**
 * The coach-note validator (T-308, D45/D46): `npm run notes:validate` and the
 * vitest test src/coach/notes/notesData.test.ts run it over every notes file.
 * Node only (reads files, uses ./hash.ts).
 *
 * Notes file layout: a notes file is any JSON file with a top-level `notes`
 * key, ANYWHERE under data/coach (data/coach/notes/<set>.json by convention,
 * data/coach/<set>.json for T-311), checked against the packets of its set
 * (data/coach/packets/<set>.json, <set> = the file's base name):
 *   { "schemaVersion": 1, "set": "<set>", "notes": [ NoteRecord, ... ] }
 * Strict: unknown or missing fields fail, `set` must equal the file name, the
 * packets file of the set must exist, and each (positionKey, move) may have
 * at most one note, which must match a stored packet.
 *
 * Discovery and guard (`validateNotesDir`, review B4 of 5f3060e): the whole
 * tree is walked. The packets directory is skipped, except that a JSON file
 * there with a top-level `notes` key fails. Every other *.json must be a
 * notes file (validated); a packets file (top-level `packets` list) outside
 * the packets directory fails (review 2 of T-308: it would skip every check),
 * and so does any other JSON, so no note can sit in a file the validator
 * never reads.
 *
 * Every note, whatever its status, must pass, in this order:
 *   1. schema + structural lint (./lint.ts; schema errors stop here);
 *   2. word rules (./words.ts: the closed vocabulary of ./vocabulary.ts, and
 *      eval, absolute and frequency words vs bands);
 *   3. copy detection (./copy.ts against the full text of every page file in
 *      data/raw/sources: every file except scripts and wikipedia-index.json);
 *   4. freshness: note.packetHash equals the stored packet's packetHash (and
 *      the stored packetHash equals packetHash(stored packet)); contentHash
 *      equals noteContentHash(note) (./hash.ts).
 * The stored packets themselves are proven fresh by packet.test.ts, which
 * rebuilds every packet from the recorded engine output.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join, relative, resolve, sep } from 'node:path'
import { buildCorpus, copyErrors, type SourceCorpus } from './copy'
import { noteContentHash, packetHash } from './hash'
import { lintNote, type LintError } from './lint'
import type { PacketsFile, StoredPacket } from './packetsFile'
import { noteSchemaErrors, type NoteRecord } from './schema'
import { wordRuleErrors } from './words'

export const NOTES_FILE_VERSION = 1
/** The tree notes:validate walks: every notes file under it is validated. */
export const COACH_DIR = 'data/coach'
/** The conventional place for notes files (any path under COACH_DIR is validated). */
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

/** Every problem of a parsed notes file `x` at `file` (…/<set>.json), against the set's packets file (null when missing). */
export function validateNotesFile(x: unknown, file: string, packets: PacketsFile | null, corpus: SourceCorpus): ValidationError[] {
  const out: ValidationError[] = []
  const fileErr = (message: string) => out.push({ file, note: null, section: 'file', message })
  if (!isObj(x)) {
    fileErr('must be an object {schemaVersion, set, notes}')
    return out
  }
  for (const k of Object.keys(x)) if (!['schemaVersion', 'set', 'notes'].includes(k)) fileErr(`unknown field "${k}"`)
  if (x.schemaVersion !== NOTES_FILE_VERSION) fileErr(`schemaVersion must be ${NOTES_FILE_VERSION}`)
  const set = basename(file).replace(/\.json$/, '')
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

/**
 * T-311: lineIdea is per POSITION (the long-term idea of the line), so every
 * note of one positionKey in a notes file must carry the identical lineIdea
 * text. One error per position whose notes disagree (entries that are not
 * objects with string positionKey / lineIdea are left to the schema check).
 * notesData.test.ts applies it to every notes file under data/coach, so
 * `npm run notes:validate` enforces it. The T-309 voice-guide fixtures predate
 * the rule (one lineIdea per move) and are not checked by it.
 */
export function lineIdeaConsistencyErrors(notes: readonly unknown[], file: string): ValidationError[] {
  const byPosition = new Map<string, Array<{ move: string; lineIdea: string }>>()
  for (const n of notes) {
    if (!isObj(n) || typeof n.positionKey !== 'string' || typeof n.lineIdea !== 'string') continue
    const list = byPosition.get(n.positionKey) ?? []
    list.push({ move: typeof n.move === 'string' ? n.move : '?', lineIdea: n.lineIdea })
    byPosition.set(n.positionKey, list)
  }
  const out: ValidationError[] = []
  for (const [positionKey, list] of byPosition) {
    const texts = new Set(list.map((x) => x.lineIdea))
    if (texts.size > 1) {
      out.push({
        file,
        note: positionKey,
        section: 'lineIdea',
        message: `the ${list.length} notes of this position (${list.map((x) => x.move).join(', ')}) have ${texts.size} different lineIdea texts; lineIdea is per position and must be identical on every note of it`,
      })
    }
  }
  return out
}

/** The source index in SOURCES_DIR (metadata: title, permalink, file, licence); not page text. */
export const SOURCES_INDEX = 'wikipedia-index.json'
/** Files in SOURCES_DIR that are code, not page text. */
const SOURCE_SCRIPT_RE = /\.(?:py|sh|js|mjs|cjs|ts)$/

/**
 * The page files of a sources directory: every regular file except scripts
 * and the index, whatever its extension (so a page saved as .html or .md is
 * covered too, review 2 of T-308). Every file the index names must exist.
 */
export function sourcePageFiles(dir: string): string[] {
  const all = readdirSync(dir).filter((f) => statSync(join(dir, f)).isFile())
  const pages = all.filter((f) => f !== SOURCES_INDEX && !SOURCE_SCRIPT_RE.test(f) && !f.startsWith('.')).sort()
  if (all.includes(SOURCES_INDEX)) {
    const index = JSON.parse(readFileSync(join(dir, SOURCES_INDEX), 'utf8')) as Array<{ file?: unknown }>
    for (const e of index) {
      if (typeof e.file === 'string' && !pages.includes(e.file)) throw new Error(`${SOURCES_INDEX} names ${e.file}, which is not a page file in ${dir}`)
    }
  }
  return pages
}

/** The copy-detection corpus: the full text of every page file in `dir` (sourcePageFiles). */
export function loadSourceCorpus(dir: string): SourceCorpus {
  const files = sourcePageFiles(dir)
  if (files.length === 0) throw new Error(`no source pages in ${dir}`)
  return buildCorpus(files.map((f) => ({ name: f, text: readFileSync(join(dir, f), 'utf8') })))
}

/** What a JSON file under the coach tree is: a notes file (top-level `notes`), a packets file (top-level `packets` list) or neither. */
export type CoachJsonKind = 'notes' | 'packets' | 'other'

export function coachJsonKind(x: unknown): CoachJsonKind {
  if (isObj(x) && Object.prototype.hasOwnProperty.call(x, 'notes')) return 'notes'
  if (isObj(x) && Array.isArray(x.packets)) return 'packets'
  return 'other'
}

/** Every *.json file under `dir` (recursive), as paths relative to `dir` with "/" separators, sorted; `skip` (an absolute directory) is not entered. */
export function listJsonFiles(dir: string, skip: string | null = null): string[] {
  const root = resolve(dir)
  const out: string[] = []
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name)
      if (statSync(p).isDirectory()) {
        if (skip === null || resolve(p) !== resolve(skip)) walk(p)
      } else if (name.endsWith('.json')) out.push(relative(root, p).split(sep).join('/'))
    }
  }
  if (existsSync(root)) walk(root)
  return out.sort()
}

const isInside = (child: string, parent: string) => resolve(child).startsWith(resolve(parent) + sep)

/**
 * Validates every notes file under `dir` (recursively) against `packetsDir`.
 * A missing directory, or a tree without notes files, is an empty set (passes).
 * Guard: when `packetsDir` lies inside `dir` it is skipped, but a notes file
 * there fails; outside it, every JSON that is not a notes file fails (a
 * packets file included).
 * `files` lists the notes files found (relative to `dir`).
 */
export function validateNotesDir(
  dir: string,
  packetsDir: string,
  corpus: SourceCorpus,
): { files: string[]; notes: number; errors: ValidationError[] } {
  const errors: ValidationError[] = []
  const files: string[] = []
  let notes = 0
  const parse = (path: string, label: string, what: string): { ok: true; x: unknown } | { ok: false } => {
    try {
      return { ok: true, x: JSON.parse(readFileSync(path, 'utf8')) }
    } catch (e) {
      errors.push({ file: label, note: null, section: 'file', message: `${what} is not valid JSON: ${(e as Error).message}` })
      return { ok: false }
    }
  }

  const packetsInside = isInside(packetsDir, dir)
  if (packetsInside) {
    for (const f of listJsonFiles(packetsDir)) {
      const label = relative(resolve(dir), join(packetsDir, f)).split(sep).join('/')
      const r = parse(join(packetsDir, f), label, 'this file')
      if (r.ok && coachJsonKind(r.x) === 'notes') {
        errors.push({ file: label, note: null, section: 'file', message: 'a notes file may not live in the packets directory; move it out so it is validated' })
      }
    }
  }

  const packetsCache = new Map<string, PacketsFile | null | 'bad'>()
  const packetsFor = (set: string, label: string): PacketsFile | null | 'bad' => {
    if (packetsCache.has(set)) return packetsCache.get(set)!
    const pf = join(packetsDir, `${set}.json`)
    let v: PacketsFile | null | 'bad' = null
    if (existsSync(pf)) {
      const r = parse(pf, label, `the packets file ${pf}`)
      if (!r.ok) v = 'bad'
      else if (coachJsonKind(r.x) !== 'packets') {
        errors.push({ file: label, note: null, section: 'file', message: `the packets file ${pf} has no "packets" list` })
        v = 'bad'
      } else v = r.x as PacketsFile
    }
    packetsCache.set(set, v)
    return v
  }

  for (const f of listJsonFiles(dir, packetsInside ? packetsDir : null)) {
    const r = parse(join(dir, f), f, 'this file')
    if (!r.ok) continue
    const kind = coachJsonKind(r.x)
    if (kind === 'packets') {
      // Review 2 of T-308: a file outside the packets directory may not skip every check just by holding a `packets` list.
      errors.push({
        file: f,
        note: null,
        section: 'file',
        message: `a packets file (top-level "packets" list) may only live in the packets directory ${PACKETS_DIR}; outside it every JSON file must be a notes file`,
      })
      continue
    }
    if (kind === 'other') {
      errors.push({
        file: f,
        note: null,
        section: 'file',
        message: 'neither a notes file (top-level "notes") nor a packets file (top-level "packets" list): every JSON file here must be one of them, so no note can sit in a file notes:validate does not check',
      })
      continue
    }
    files.push(f)
    const x = r.x as Record<string, unknown>
    if (Array.isArray(x.notes)) notes += x.notes.length
    const packets = packetsFor(basename(f).replace(/\.json$/, ''), f)
    if (packets === 'bad') continue
    errors.push(...validateNotesFile(x, f, packets, corpus))
  }
  return { files, notes, errors }
}

/** One line per error, for test output and the notes:validate summary. */
export function formatErrors(errors: readonly ValidationError[]): string[] {
  return errors.map((e) => `${e.file}${e.note ? ` [${e.note}]` : ''} ${e.section}: ${e.message}`)
}
