import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { PacketsFile } from './packetsFile'
import { formatErrors, loadSourceCorpus, NOTES_DIR, PACKETS_DIR, SOURCES_DIR, validateNotesDir, validateNotesFile } from './validate'

/*
 * The notes:validate gate (T-308). `npm run notes:validate` runs exactly this
 * file; scripts/verify.sh runs it with every other vitest test. Every notes
 * file in data/coach/notes must pass lint + word rules + copy detection +
 * freshness; so must the fixture note in src/coach/notes/fixtures/notes.
 */
const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const FIXTURES = fileURLToPath(new URL('./fixtures/notes/', import.meta.url))
const corpus = loadSourceCorpus(join(ROOT, SOURCES_DIR))
const TIMEOUT_MS = 30_000

describe('notes:validate', () => {
  it(`every notes file in ${NOTES_DIR} passes (an empty set passes)`, () => {
    const r = validateNotesDir(join(ROOT, NOTES_DIR), join(ROOT, PACKETS_DIR), corpus)
    console.log(`notes:validate: ${NOTES_DIR}: ${r.files.length} file(s), ${r.notes} note(s), ${r.errors.length} error(s)`)
    expect(formatErrors(r.errors)).toEqual([])
  }, TIMEOUT_MS)

  it('the fixture note (a real note on the stored 1.e4 e5 2.Nc3 Nc6 3.Bc4 packet) passes', () => {
    const r = validateNotesDir(FIXTURES, join(ROOT, PACKETS_DIR), corpus)
    console.log(`notes:validate: fixtures: ${r.files.length} file(s), ${r.notes} note(s), ${r.errors.length} error(s)`)
    expect(r.files).toEqual(['vienna.json'])
    expect(r.notes).toBe(1)
    expect(formatErrors(r.errors)).toEqual([])
  }, TIMEOUT_MS)

  it('an empty notes set passes; so does a missing notes directory', () => {
    const packets = JSON.parse(readFileSync(join(ROOT, PACKETS_DIR, 'vienna.json'), 'utf8')) as PacketsFile
    expect(validateNotesFile({ schemaVersion: 1, set: 'vienna', notes: [] }, 'vienna.json', packets, corpus)).toEqual([])
    expect(validateNotesDir(join(ROOT, 'data/coach/no-such-notes-dir'), join(ROOT, PACKETS_DIR), corpus)).toEqual({ files: [], notes: 0, errors: [] })
  })

  it('the copy corpus is the full text of every data/raw/sources page', () => {
    expect(corpus.pages).toEqual(expect.arrayContaining(['Vienna_Game.txt', 'Glossary_of_chess.txt', 'French_Defence.txt']))
    expect(corpus.pages.every((p) => p.endsWith('.txt'))).toBe(true)
  })
})
