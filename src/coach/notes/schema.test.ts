import { describe, expect, it } from 'vitest'
import { NOTE_FIELDS, noteSchemaErrors, parseNote, type NoteRecord } from './schema'

const HASH = 'a'.repeat(64)

function good(): NoteRecord {
  return {
    schemaVersion: 1,
    positionKey: 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR w KQkq -',
    move: 'Bc4',
    lineIdea: 'Your bishop on c4 eyes f7.',
    why: 'Bc4 develops a piece.',
    watchFor: 'Watch the e4 pawn.',
    ifDeviates: [{ move: 'f4', text: 'After 3.f4 the game opens up.' }],
    commonMistakes: [{ move: 'Nge2', text: '3.Nge2 blocks your bishop on f1.' }],
    sourceIds: [],
    generator: { model: 'claude-opus', date: '2026-12-25' },
    packetHash: HASH,
    contentHash: HASH,
    status: 'draft',
  }
}

const mutate = (f: (n: Record<string, unknown>) => void): unknown => {
  const n = structuredClone(good()) as unknown as Record<string, unknown>
  f(n)
  return n
}

describe('note schema', () => {
  it('accepts a complete note', () => {
    expect(noteSchemaErrors(good())).toEqual([])
    expect(parseNote(good()).move).toBe('Bc4')
  })

  for (const k of NOTE_FIELDS) {
    it(`rejects a note without "${k}"`, () => {
      const errs = noteSchemaErrors(mutate((n) => delete n[k]))
      expect(errs).toContain(`note: missing field "${k}"`)
      expect(() => parseNote(mutate((n) => delete n[k]))).toThrow(/missing field/)
    })
  }

  it('rejects unknown fields at every level', () => {
    expect(noteSchemaErrors(mutate((n) => (n.claims = [])))).toContain('note: unknown field "claims"')
    expect(noteSchemaErrors(mutate((n) => (n.idea = 'x')))).toContain('note: unknown field "idea"')
    expect(noteSchemaErrors(mutate((n) => ((n.ifDeviates as Array<Record<string, unknown>>)[0].claims = [])))).toContain('note.ifDeviates[0]: unknown field "claims"')
    expect(noteSchemaErrors(mutate((n) => ((n.commonMistakes as Array<Record<string, unknown>>)[0].sentences = [])))).toContain(
      'note.commonMistakes[0]: unknown field "sentences"',
    )
    expect(noteSchemaErrors(mutate((n) => ((n.generator as Record<string, unknown>).temperature = 0)))).toContain('note.generator: unknown field "temperature"')
  })

  it('rejects missing nested fields', () => {
    expect(noteSchemaErrors(mutate((n) => delete (n.ifDeviates as Array<Record<string, unknown>>)[0].text))).toContain('note.ifDeviates[0]: missing field "text"')
    expect(noteSchemaErrors(mutate((n) => delete (n.generator as Record<string, unknown>).date))).toContain('note.generator: missing field "date"')
  })

  it('rejects wrong types', () => {
    const cases: Array<[string, (n: Record<string, unknown>) => void, RegExp]> = [
      ['why as a list of sentences', (n) => (n.why = [{ text: 'x', claims: [] }]), /note\.why: must be a string/],
      ['empty lineIdea', (n) => (n.lineIdea = '   '), /note\.lineIdea: must not be empty/],
      ['watchFor as number', (n) => (n.watchFor = 3), /note\.watchFor: must be a string/],
      ['ifDeviates as object', (n) => (n.ifDeviates = {}), /note\.ifDeviates: must be a list/],
      ['entry as string', (n) => (n.commonMistakes = ['Nge2']), /note\.commonMistakes\[0\]: must be \{move, text\}/],
      ['entry move not SAN', (n) => ((n.ifDeviates as Array<Record<string, unknown>>)[0].move = 'pawn to f4'), /note\.ifDeviates\[0\]\.move: must be a SAN move/],
      ['move not SAN', (n) => (n.move = 'Bishop c4'), /note\.move: must be a SAN move/],
      ['positionKey a full FEN', (n) => (n.positionKey = `${n.positionKey as string} 2 3`), /positionKey: must be the first four FEN fields/],
      ['schemaVersion 2', (n) => (n.schemaVersion = 2), /schemaVersion: must be 1/],
      ['sourceIds as string', (n) => (n.sourceIds = 'idea-1'), /sourceIds: must be a list/],
      ['duplicate sourceIds', (n) => (n.sourceIds = ['a', 'a']), /sourceIds: duplicate id/],
      ['generator as string', (n) => (n.generator = 'opus'), /generator: must be \{model, date\}/],
      ['impossible date', (n) => ((n.generator as Record<string, unknown>).date = '2026-02-30'), /generator\.date: must be a real date/],
      ['short hash', (n) => (n.packetHash = 'abc'), /packetHash: must be a sha256 hex digest/],
      ['uppercase hash', (n) => (n.contentHash = 'A'.repeat(64)), /contentHash: must be a sha256 hex digest/],
      ['unknown status', (n) => (n.status = 'validated'), /status: must be one of draft, approved, rejected/],
      ['duplicate entry move', (n) => (n.ifDeviates = [{ move: 'f4', text: 'a' }, { move: 'f4', text: 'b' }]), /duplicate entry for f4/],
    ]
    for (const [name, f, re] of cases) {
      const errs = noteSchemaErrors(mutate(f))
      expect(errs.some((e) => re.test(e)), `${name}: ${errs.join(' | ')}`).toBe(true)
    }
  })

  it('rejects non-objects', () => {
    expect(noteSchemaErrors(null)).toEqual(['note: must be an object'])
    expect(noteSchemaErrors([good()])).toEqual(['note: must be an object'])
    expect(noteSchemaErrors('note')).toEqual(['note: must be an object'])
  })
})
