import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { buildCorpus, copiedRuns, normaliseWords } from './copy'
import { noteContentHash, packetHash } from './hash'
import type { LintError } from './lint'
import type { PacketsFile, StoredPacket } from './packetsFile'
import type { NoteRecord } from './schema'
import { loadSourceCorpus, SOURCES_DIR, validateNote, validateNotesFile } from './validate'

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
    expect(msgs(validateNote(edited({ why: 'Modern play White often adopts Bc4.' }), storedFor(good()), corpus))).toEqual([])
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
})
