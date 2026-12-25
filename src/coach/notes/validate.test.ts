import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { buildCorpus, copiedRuns, normaliseWords } from './copy'
import { noteContentHash, packetHash } from './hash'
import type { LintError } from './lint'
import type { PacketsFile, StoredPacket } from './packetsFile'
import type { NoteRecord } from './schema'
import { formatErrors, loadSourceCorpus, PACKETS_DIR, SOURCES_DIR, sourcePageFiles, validateNote, validateNotesDir, validateNotesFile } from './validate'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const packets = JSON.parse(readFileSync(join(ROOT, 'data/coach/packets/vienna.json'), 'utf8')) as PacketsFile
const fixture = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/notes/vienna.json', import.meta.url)), 'utf8')) as { notes: NoteRecord[] }
const corpus = loadSourceCorpus(join(ROOT, SOURCES_DIR))
const vienna = readFileSync(join(ROOT, SOURCES_DIR, 'Vienna_Game.txt'), 'utf8')

const good = (): NoteRecord => structuredClone(fixture.notes[0])
const storedFor = (n: NoteRecord): StoredPacket => packets.packets.find((p) => p.positionKey === n.positionKey && p.move === n.move)!
/** The note with `change` applied and a contentHash that matches the new text (so only the intended rule can fail). */
function edited(change: Partial<NoteRecord>): NoteRecord {
  const n = { ...good(), ...change }
  return { ...n, contentHash: noteContentHash(n) }
}
const msgs = (errs: LintError[]) => errs.map((e) => `${e.section}: ${e.message}`)
function bad(errs: LintError[], section: string, re: RegExp): void {
  expect(errs.some((e) => e.section === section && re.test(e.message)), `expected ${section} ~ ${re}; got ${JSON.stringify(msgs(errs))}`).toBe(true)
}

describe('the fixture note', () => {
  it('passes lint, word rules, copy detection and freshness against the real 3.Bc4 packet', () => {
    const n = good()
    expect(n.move).toBe('Bc4')
    expect(n.packetHash).toBe(packetHash(storedFor(n).packet))
    expect(msgs(validateNote(n, storedFor(n), corpus))).toEqual([])
  })
})

describe('copy detection', () => {
  it('normalises case, punctuation and apostrophes the same way on both sides', () => {
    expect(normaliseWords("After 3.Bc4, Black's knight -- (on f6)!")).toEqual(['after', '3', 'bc4', 'blacks', 'knight', 'on', 'f6'])
    expect(normaliseWords('3. Bc4')).toEqual(normaliseWords('3.Bc4'))
    expect(normaliseWords('Black\u2019s')).toEqual(['blacks'])
  })
  it('the source page really contains the run used below', () => {
    expect(vienna).toContain('in modern play White often adopts a more quiet approach')
  })
  it('a copied 6-word run fails; a 5-word run passes', () => {
    // "in modern play white often adopts" is six consecutive words of Vienna_Game.txt.
    bad(validateNote(edited({ why: 'In modern play White often adopts Bc4.' }), storedFor(good()), corpus), 'why', /copied text: "in modern play white often adopts" \(6 words\) appears in source page Vienna_Game\.txt/)
    // The same words without "In": a 5-word run is not a copy. ("modern" is left out of the closed vocabulary, so the
    // note itself fails on that unknown word; the copy rule must not fire.)
    const five = 'Modern play White often adopts Bc4.'
    expect(copiedRuns(five, corpus)).toEqual([])
    const errs = validateNote(edited({ why: five }), storedFor(good()), corpus)
    expect(msgs(errs).filter((m) => /copied/.test(m))).toEqual([])
    expect(msgs(errs)).toEqual(['why: unknown word "modern": add it to the vocabulary (src/coach/notes/vocabulary.ts) only if it carries no evaluation, frequency or negation meaning'])
  })
  it('reports the whole copied run once and checks entries too', () => {
    const errs = validateNote(
      edited({ ifDeviates: [{ move: 'g3', text: 'White often adopts a more quiet approach with 3.g3.' }] }),
      storedFor(good()),
      corpus,
    )
    bad(errs, 'ifDeviates[0]', /"white often adopts a more quiet approach" \(7 words\)/)
    expect(errs.filter((e) => /copied/.test(e.message))).toHaveLength(1)
  })
  it('uses the full page text, not only the quoted sentences', () => {
    const c = buildCorpus([{ name: 'p.txt', text: 'one two three four five six seven' }])
    expect(copiedRuns('x two three four five six seven y', c)).toEqual([{ run: 'two three four five six seven', page: 'p.txt' }])
    expect(copiedRuns('two three four five six', c)).toEqual([])
  })
  it('a 6-word window made only of moves and move numbers is not a copy; with one prose word it is', () => {
    const c = buildCorpus([{ name: 'p.txt', text: 'The main line runs after 1.e4 e5 2.Nc3 Nc6 3.Bc4 Nf6 4.d3 Bc5 and so on.' }])
    expect(copiedRuns('Play 1.e4 e5 2.Nc3 Nc6 3.Bc4 Nf6 4.d3 Bc5 next.', c)).toEqual([])
    // Castling normalises to "o o": still move notation.
    expect(copiedRuns('O-O O-O 3.Bc4 Nf6.', buildCorpus([{ name: 'q.txt', text: 'Then O-O O-O 3.Bc4 Nf6 follows.' }]))).toEqual([])
    expect(copiedRuns('It runs after 1.e4 e5 2.Nc3 here.', c)).toEqual([{ run: 'runs after 1 e4 e5 2 nc3', page: 'p.txt' }])
  })
})

describe('freshness', () => {
  it('a stale packetHash fails', () => {
    bad(validateNote({ ...good(), packetHash: 'c'.repeat(64) }, storedFor(good()), corpus), 'freshness', /stale packetHash/)
  })
  it('a stale contentHash fails (text edited after hashing)', () => {
    bad(validateNote({ ...good(), watchFor: 'After 3...Nf6, Black can play Nxe4 later.' }, storedFor(good()), corpus), 'freshness', /stale contentHash/)
  })
  it('a stored packet whose hash does not match it fails', () => {
    const s = storedFor(good())
    const corrupt: StoredPacket = { ...s, packet: structuredClone(s.packet) }
    corrupt.packet.explorer.total += 1
    bad(validateNote(good(), corrupt, corpus), 'freshness', /stored packetHash .* does not match the stored packet/)
  })
  it('contentHash ignores status and generator, so approval does not change it', () => {
    const n = good()
    expect(noteContentHash({ ...n, status: 'approved' } as NoteRecord)).toBe(n.contentHash)
    expect(msgs(validateNote({ ...n, status: 'approved', generator: { model: 'other', date: '2026-12-26' } }, storedFor(n), corpus))).toEqual([])
  })
})

describe('notes files', () => {
  const file = (notes: unknown[], extra: Record<string, unknown> = {}) => ({ schemaVersion: 1, set: 'vienna', notes, ...extra })
  it('an empty set and the fixture file pass', () => {
    expect(validateNotesFile(file([]), 'vienna.json', packets, corpus)).toEqual([])
    expect(validateNotesFile(file([good()]), 'vienna.json', packets, corpus)).toEqual([])
  })
  it('file-level errors: unknown field, wrong set name, wrong version, duplicates, no packet, no packets file', () => {
    const m = (x: unknown, name = 'vienna.json', p: PacketsFile | null = packets) => validateNotesFile(x, name, p, corpus).map((e) => e.message)
    expect(m(file([], { extra: 1 }))).toContain('unknown field "extra"')
    expect(m(file([]), 'other.json')).toContain('set must be "other" (the file name), got "vienna"')
    expect(m({ ...file([]), schemaVersion: 2 })).toContain('schemaVersion must be 1')
    expect(m(file([good(), good()]))).toContain('duplicate note for this position and move')
    expect(m(file([edited({ positionKey: '8/8/8/8/8/8/8/8 w - -' })])).some((s) => /no stored packet/.test(s))).toBe(true)
    expect(m(file([good()]), 'vienna.json', null)).toContain('no packets file data/coach/packets/vienna.json for this set')
    expect(m(file([{ ...good(), claims: [] }])).some((s) => /unknown field "claims"/.test(s))).toBe(true)
  })
  it('a bad note inside a file is reported with its position and move', () => {
    const errs = validateNotesFile(file([edited({ why: 'White is winning.' })]), 'vienna.json', packets, corpus)
    expect(errs.some((e) => e.note === `${good().positionKey} | Bc4` && e.section === 'why' && /big advantage/.test(e.message))).toBe(true)
  })
  it('the set is the base name of a nested path', () => {
    expect(validateNotesFile(file([good()]), 'notes/vienna.json', packets, corpus)).toEqual([])
  })
})

/*
 * validateNotesDir on disk (review B4 and non-blocking findings of 5f3060e).
 * Each test builds a small tree under test-results/ (git-ignored, inside the
 * repo) shaped like data/coach and removes it afterwards.
 */
describe('validateNotesDir on disk', () => {
  const base = join(ROOT, 'test-results')
  mkdirSync(base, { recursive: true })
  const made: string[] = []
  afterAll(() => {
    for (const d of made) rmSync(d, { recursive: true, force: true })
  })
  const realPackets = join(ROOT, PACKETS_DIR)
  /** A fresh tree; `files` maps a relative path to its JSON value (or raw text). */
  function tree(files: Record<string, unknown>): string {
    const d = mkdtempSync(join(base, 'notes-validate-'))
    made.push(d)
    for (const [rel, v] of Object.entries(files)) {
      mkdirSync(join(d, rel, '..'), { recursive: true })
      writeFileSync(join(d, rel), typeof v === 'string' ? v : JSON.stringify(v))
    }
    return d
  }
  const notesFile = (notes: unknown[]) => ({ schemaVersion: 1, set: 'vienna', notes })

  it('a bad note in notes/<set>.json fails', () => {
    const d = tree({ 'notes/vienna.json': notesFile([edited({ why: 'White is winning.' })]) })
    const r = validateNotesDir(d, realPackets, corpus)
    expect(r.files).toEqual(['notes/vienna.json'])
    expect(formatErrors(r.errors).some((s) => /notes\/vienna\.json .* why: .*big advantage/.test(s))).toBe(true)
  })
  it('a notes file at the top of the tree (the T-311 path data/coach/<set>.json) is found and validated', () => {
    const d = tree({ 'vienna.json': notesFile([edited({ why: 'Bc4 favours White.' })]) })
    const r = validateNotesDir(d, realPackets, corpus)
    expect(r.files).toEqual(['vienna.json'])
    expect(r.notes).toBe(1)
    expect(formatErrors(r.errors).some((s) => /not an allowed evaluation word/.test(s))).toBe(true)
    // The good fixture note at the same path passes.
    expect(validateNotesDir(tree({ 'vienna.json': notesFile([good()]) }), realPackets, corpus).errors).toEqual([])
  })
  it('guard: a JSON file that is neither a notes nor a packets file fails, wherever it is', () => {
    const d = tree({ 'drafts/vienna-notes.json': { schemaVersion: 1, set: 'vienna', note: [good()] }, 'misc.json': [1, 2] })
    const r = validateNotesDir(d, realPackets, corpus)
    expect(r.files).toEqual([])
    const msgs = formatErrors(r.errors)
    expect(msgs.filter((s) => /neither a notes file .* nor a packets file/.test(s))).toHaveLength(2)
  })
  it('guard: a notes file inside the packets directory fails; packets files there are skipped', () => {
    const d = tree({ 'packets/vienna.json': readFileSync(join(realPackets, 'vienna.json'), 'utf8'), 'packets/vienna.notes.json': notesFile([good()]) })
    const r = validateNotesDir(d, join(d, 'packets'), corpus)
    expect(formatErrors(r.errors)).toEqual(['packets/vienna.notes.json file: a notes file may not live in the packets directory; move it out so it is validated'])
  })
  it('guard (review 2): a JSON with a top-level "packets" list outside the packets directory fails instead of skipping the checks', () => {
    const d = tree({
      'packets/vienna.json': readFileSync(join(realPackets, 'vienna.json'), 'utf8'),
      'drafts/vienna.json': { schemaVersion: 1, set: 'vienna', packets: [], drafts: [good()] },
      'vienna.json': { packets: [{ note: good() }] },
    })
    const r = validateNotesDir(d, join(d, 'packets'), corpus)
    expect(r.files).toEqual([])
    const m = formatErrors(r.errors)
    expect(m.filter((s) => /a packets file \(top-level "packets" list\) may only live in the packets directory/.test(s))).toEqual([
      expect.stringMatching(/^drafts\/vienna\.json file:/),
      expect.stringMatching(/^vienna\.json file:/),
    ])
    // With the real packets directory outside the tree, a packets-shaped file anywhere in the tree fails too.
    expect(formatErrors(validateNotesDir(tree({ 'x/vienna.json': { packets: [] } }), realPackets, corpus).errors)).toHaveLength(1)
  })
  it('the copy corpus covers every page file of a sources directory, not only *.txt; the index and scripts are not pages', () => {
    const d = tree({
      'A.txt': 'alpha beta gamma delta epsilon zeta',
      'B.html': '<p>one two three four five six</p>',
      'fetch.py': 'print("seven eight nine ten eleven twelve")',
      'wikipedia-index.json': [{ file: 'A.txt' }, { file: 'B.html' }],
    })
    expect(sourcePageFiles(d)).toEqual(['A.txt', 'B.html'])
    const c = loadSourceCorpus(d)
    expect(copiedRuns('x one two three four five six y', c)).toEqual([{ run: 'one two three four five six', page: 'B.html' }])
    expect(copiedRuns('seven eight nine ten eleven twelve', c)).toEqual([])
    const missing = tree({ 'A.txt': 'a b c d e f', 'wikipedia-index.json': [{ file: 'A.txt' }, { file: 'Gone.txt' }] })
    expect(() => sourcePageFiles(missing)).toThrow(/names Gone\.txt/)
  })
  it('a packets file that is not valid JSON gives a clear error, not a crash', () => {
    const d = tree({ 'packets/vienna.json': '{ not json', 'notes/vienna.json': notesFile([good()]) })
    const r = validateNotesDir(d, join(d, 'packets'), corpus)
    expect(formatErrors(r.errors).some((s) => /^notes\/vienna\.json file: the packets file .*vienna\.json is not valid JSON/.test(s))).toBe(true)
  })
  it('a notes file that is not valid JSON fails', () => {
    const d = tree({ 'notes/vienna.json': '{"notes": [' })
    expect(formatErrors(validateNotesDir(d, realPackets, corpus).errors).some((s) => /^notes\/vienna\.json file: this file is not valid JSON/.test(s))).toBe(true)
  })
})
