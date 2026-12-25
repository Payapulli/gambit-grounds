import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { PacketsFile } from './packetsFile'
import {
  COACH_DIR,
  coachJsonKind,
  formatErrors,
  lineIdeaConsistencyErrors,
  listJsonFiles,
  loadSourceCorpus,
  NOTES_DIR,
  PACKETS_DIR,
  SOURCES_DIR,
  validateNotesDir,
  validateNotesFile,
} from './validate'

/*
 * The notes:validate gate (T-308). `npm run notes:validate` runs exactly this
 * file; scripts/verify.sh runs it with every other vitest test. Every notes
 * file ANYWHERE under data/coach (outside data/coach/packets) must pass lint +
 * word rules + copy detection + freshness; so must the fixture note in
 * src/coach/notes/fixtures/notes. Any other JSON under data/coach that is not a
 * packets file fails the guard, so no note can hide in an unvalidated path.
 */
const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const FIXTURES = fileURLToPath(new URL('./fixtures/notes/', import.meta.url))
const corpus = loadSourceCorpus(join(ROOT, SOURCES_DIR))
const TIMEOUT_MS = 30_000

describe('notes:validate', () => {
  it(`every notes file under ${COACH_DIR} passes (an empty set passes)`, () => {
    const r = validateNotesDir(join(ROOT, COACH_DIR), join(ROOT, PACKETS_DIR), corpus)
    console.log(`notes:validate: ${COACH_DIR}: ${r.files.length} notes file(s) [${r.files.join(', ')}], ${r.notes} note(s), ${r.errors.length} error(s)`)
    expect(formatErrors(r.errors)).toEqual([])
    expect(r.files).toContain(`${NOTES_DIR.slice(COACH_DIR.length + 1)}/vienna.json`)
  }, TIMEOUT_MS)

  it(`T-311: in every notes file under ${COACH_DIR}, each position has one lineIdea, identical on all its notes`, () => {
    const r = validateNotesDir(join(ROOT, COACH_DIR), join(ROOT, PACKETS_DIR), corpus)
    expect(r.files.length).toBeGreaterThan(0)
    const errors = r.files.flatMap((f) => {
      const x = JSON.parse(readFileSync(join(ROOT, COACH_DIR, f), 'utf8')) as { notes: unknown[] }
      return lineIdeaConsistencyErrors(x.notes, f)
    })
    expect(formatErrors(errors)).toEqual([])
  }, TIMEOUT_MS)

  it(`guard: every JSON file under ${COACH_DIR} outside ${PACKETS_DIR} is a notes file, and ${PACKETS_DIR} holds no notes`, () => {
    const kinds = (dir: string) =>
      listJsonFiles(join(ROOT, dir)).map((f) => ({ f: `${dir}/${f}`, kind: coachJsonKind(JSON.parse(readFileSync(join(ROOT, dir, f), 'utf8'))) }))
    const all = kinds(COACH_DIR)
    const packetsPrefix = `${PACKETS_DIR}/`
    const outside = all.filter((k) => !k.f.startsWith(packetsPrefix))
    const inside = all.filter((k) => k.f.startsWith(packetsPrefix))
    // Outside the packets directory every JSON is a notes file (a packets-shaped file there fails notes:validate too).
    expect(outside.filter((k) => k.kind !== 'notes').map((k) => k.f)).toEqual([])
    expect(inside.filter((k) => k.kind === 'notes').map((k) => k.f)).toEqual([])
    // Every notes file outside the packets directory is one notes:validate checked.
    const checked = validateNotesDir(join(ROOT, COACH_DIR), join(ROOT, PACKETS_DIR), corpus).files.map((f) => `${COACH_DIR}/${f}`)
    expect(outside.filter((k) => k.kind === 'notes').map((k) => k.f)).toEqual(checked)
  }, TIMEOUT_MS)

  it('the fixture note (a real note on the stored 1.e4 e5 2.Nc3 Nc6 3.Bc4 packet) passes', () => {
    const r = validateNotesDir(FIXTURES, join(ROOT, PACKETS_DIR), corpus)
    console.log(`notes:validate: fixtures: ${r.files.length} file(s), ${r.notes} note(s), ${r.errors.length} error(s)`)
    expect(r.files).toEqual(['vienna.json'])
    expect(r.notes).toBe(1)
    expect(formatErrors(r.errors)).toEqual([])
  }, TIMEOUT_MS)

  // T-309: the voice guide docs/COACH_VOICE.md. Its 6 good examples are real notes on stored Vienna packets and must pass;
  // its 3 bad examples must fail for the stated reason (two) or are a pure style failure the lint cannot see (one, asserted to pass).
  const VOICE = fileURLToPath(new URL('./fixtures/voice/', import.meta.url))
  const mm = (e: { file: string; note: string | null; section: string; message: string }) => `${e.section}: ${e.message}`

  it('voice guide: the 6 good examples (docs/COACH_VOICE.md) pass', () => {
    const r = validateNotesDir(join(VOICE, 'good'), join(ROOT, PACKETS_DIR), corpus)
    console.log(`notes:validate: voice/good: ${r.notes} note(s), ${r.errors.length} error(s)`)
    expect(r.files).toEqual(['vienna.json'])
    expect(r.notes).toBe(6)
    expect(formatErrors(r.errors)).toEqual([])
    const notes = (JSON.parse(readFileSync(join(VOICE, 'good', 'vienna.json'), 'utf8')) as { notes: Array<{ move: string; positionKey: string }> }).notes
    expect(new Set(notes.map((n) => `${n.positionKey} | ${n.move}`)).size).toBe(6)
  }, TIMEOUT_MS)

  it('voice guide: the 3 bad examples fail (two, with the stated reason) or are style-only (one, passes the lint)', () => {
    const r = validateNotesDir(join(VOICE, 'bad'), join(ROOT, PACKETS_DIR), corpus)
    expect(r.files).toEqual(['vienna.json'])
    expect(r.notes).toBe(3)
    const by = (move: string, startsWith: string) => r.errors.filter((e) => e.note?.endsWith(` | ${move}`) && e.note.includes(startsWith))
    // Bad 1: "If White plays 3.f4, Black is in trouble." (3.f4 after 2...Nf6): words outside the closed vocabulary, nothing else wrong.
    const b1 = by('f4', 'rnbqkb1r/pppp1ppp/5n2/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR w')
    expect(b1.map((e) => e.section)).toEqual(['lineIdea', 'lineIdea'])
    expect(b1.map(mm).some((m) => m.includes('unknown word "if"'))).toBe(true)
    expect(b1.map(mm).some((m) => m.includes('unknown word "trouble"'))).toBe(true)
    // Bad 2: "After Bc4 White is clearly better." (3.Bc4, engine +2 cp): a band word the engine score does not support.
    const b2 = by('Bc4', 'rnbqkb1r/pppp1ppp/5n2/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR w')
    expect(b2.map((e) => e.section)).toEqual(['why'])
    expect(b2[0].message).toContain('"clearly better" for White')
    expect(b2[0].message).toContain('+2 cp')
    // Bad 3: third person, passive, no idea first: pure style. The lint cannot see it, so it passes (the doc flags it).
    expect(by('g3', 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR w')).toEqual([])
    expect(r.errors.length).toBe(b1.length + b2.length)
  }, TIMEOUT_MS)

  it('an empty notes set passes; so does a missing notes directory', () => {
    const packets = JSON.parse(readFileSync(join(ROOT, PACKETS_DIR, 'vienna.json'), 'utf8')) as PacketsFile
    expect(validateNotesFile({ schemaVersion: 1, set: 'vienna', notes: [] }, 'vienna.json', packets, corpus)).toEqual([])
    expect(validateNotesDir(join(ROOT, 'data/coach/no-such-notes-dir'), join(ROOT, PACKETS_DIR), corpus)).toEqual({ files: [], notes: 0, errors: [] })
  })

  it('the copy corpus is the full text of every data/raw/sources page', () => {
    expect(corpus.pages).toEqual(expect.arrayContaining(['Vienna_Game.txt', 'Glossary_of_chess.txt', 'French_Defence.txt']))
    // Every file the source index names, and every file in the directory except the fetch script and the index itself.
    const index = JSON.parse(readFileSync(join(ROOT, SOURCES_DIR, 'wikipedia-index.json'), 'utf8')) as Array<{ file: string }>
    expect(corpus.pages).toEqual(expect.arrayContaining(index.map((e) => e.file)))
    const dirFiles = readdirSync(join(ROOT, SOURCES_DIR)).filter((f) => !f.startsWith('.') && f !== 'wikipedia-index.json' && !f.endsWith('.py'))
    expect([...corpus.pages].sort()).toEqual(dirFiles.sort())
  })
})
