import { describe, expect, it } from 'vitest'
import { bc4Packet, makeNote } from './noteFixtures'
import { CLAIM_KINDS, claimSchemaErrors, noteSchemaErrors, notesFileSchemaErrors, parseNote, type NoteRecord } from './schema'

const good = (): NoteRecord =>
  makeNote(bc4Packet(), {
    why: [{ text: 'Bc4 aims at f7.', claims: [{ kind: 'attacks', piece: 'b', from: 'c4', target: 'f7' }] }],
    ifDeviates: [{ move: 'g3', sentences: [{ text: 'After g3 the game stays equal.', claims: [{ kind: 'eval-band', band: 'equal' }] }] }],
  })

const without = (k: keyof NoteRecord): unknown => {
  const n: Record<string, unknown> = { ...good() }
  delete n[k]
  return n
}

describe('note schema (single definition, M3 Part B item 2)', () => {
  it('the closed claim list is exactly the 16 kinds of the brief', () => {
    expect([...CLAIM_KINDS].sort()).toEqual(
      [
        'attacks', 'defends', 'only-defender', 'pins', 'develops', 'controls-square', 'castles', 'opens-file',
        'pawn-break', 'can-capture', 'threatens-capture', 'material-after-line', 'eval-band', 'frequency-band', 'idea', 'sharp',
      ].sort(),
    )
  })

  it('a complete note passes and parses', () => {
    expect(noteSchemaErrors(good())).toEqual([])
    expect(parseNote(good()).move).toBe('Bc4')
    expect(notesFileSchemaErrors({ schemaVersion: 1, opening: 'vienna', notes: [good()] })).toEqual([])
  })

  const fields: Array<keyof NoteRecord> = [
    'schemaVersion', 'positionKey', 'move', 'why', 'idea', 'watchFor', 'ifDeviates', 'commonMistakes',
    'sourceIds', 'generator', 'packet', 'packetHash', 'contentHash', 'status',
  ]
  for (const f of fields) {
    it(`rejects a note without "${f}"`, () => {
      expect(noteSchemaErrors(without(f))).toContain(`note: missing field "${f}"`)
      expect(() => parseNote(without(f))).toThrow(/invalid note/)
    })
  }

  it('rejects a sentence without claims (why, idea, watchFor, ifDeviates, commonMistakes)', () => {
    const empty = { text: 'Bc4 aims at f7.', claims: [] }
    for (const n of [
      { ...good(), why: [empty] },
      { ...good(), idea: [empty] },
      { ...good(), watchFor: [empty] },
      { ...good(), ifDeviates: [{ move: 'g3', sentences: [empty] }] },
      { ...good(), commonMistakes: [{ move: 'g3', sentences: [empty] }] },
    ]) {
      expect(noteSchemaErrors(n).some((e) => e.includes('a sentence needs at least one claim'))).toBe(true)
    }
    const noClaimsField = { ...good(), why: [{ text: 'Bc4 aims at f7.' }] }
    expect(noteSchemaErrors(noClaimsField).some((e) => e.includes('missing field "claims"'))).toBe(true)
  })

  it('rejects plain strings where a Sentence is required, and an entry without sentences', () => {
    expect(noteSchemaErrors({ ...good(), why: ['Bc4 aims at f7.'] }).some((e) => e.includes('sentence must be {text, claims}'))).toBe(true)
    expect(noteSchemaErrors({ ...good(), ifDeviates: [{ move: 'g3', sentences: [] }] }).some((e) => e.includes('needs at least one sentence'))).toBe(true)
    expect(noteSchemaErrors({ ...good(), why: [] }).some((e) => e.includes('why: needs at least one sentence'))).toBe(true)
  })

  it('rejects an unknown claim kind, unknown fields and malformed arguments', () => {
    expect(claimSchemaErrors({ kind: 'forks', piece: 'n', from: 'e5' }, 'c')).toEqual(['c: unknown claim kind "forks"'])
    expect(claimSchemaErrors({ kind: 'attacks', piece: 'b', from: 'c4', target: 'f7', note: 'x' }, 'c')).toContain('c: unknown field "note"')
    expect(claimSchemaErrors({ kind: 'attacks', piece: 'bishop', from: 'c4', target: 'f9' }, 'c')).toEqual([
      'c.piece: not a piece letter (p n b r q k)',
      'c.target: not a square',
    ])
    expect(claimSchemaErrors({ kind: 'attacks', piece: 'b', from: 'c4' }, 'c')).toContain('c: missing field "target"')
    expect(claimSchemaErrors({ kind: 'attacks', piece: 'b', from: 'c4', target: 'f7', at: 0 }, 'c')[0]).toMatch(/at must be/)
    expect(claimSchemaErrors({ kind: 'eval-band', band: 'winning' }, 'c')[0]).toMatch(/band: must be one of/)
    expect(claimSchemaErrors({ kind: 'controls-square', side: 'white', square: 'd5', piece: 'b' }, 'c')).toContain('c: piece and from go together')
    const n = { ...good(), why: [{ text: 'x', claims: [{ kind: 'forks' }] }] }
    expect(noteSchemaErrors(n)).toContain('note.why[0].claims[0]: unknown claim kind "forks"')
  })

  it('rejects unknown note fields, bad hashes, dates, status, version and a packet for another move', () => {
    expect(noteSchemaErrors({ ...good(), extra: 1 })).toContain('note: unknown field "extra"')
    expect(noteSchemaErrors({ ...good(), packetHash: 'abc' })).toContain('note.packetHash: must be a sha256 hex digest')
    expect(noteSchemaErrors({ ...good(), generator: { model: 'm', date: '25/12/2026' } })).toContain('note.generator.date: must be YYYY-MM-DD')
    expect(noteSchemaErrors({ ...good(), status: 'shipped' })[0]).toMatch(/status: must be one of/)
    expect(noteSchemaErrors({ ...good(), schemaVersion: 2 })).toContain('note.schemaVersion: must be 1')
    expect(noteSchemaErrors({ ...good(), move: 'g3' })).toContain('note.packet: move differs from the note\'s')
  })
})
