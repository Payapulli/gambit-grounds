import { describe, expect, it } from 'vitest'
import { coachCardFor, lineIdeaFor, loadCoachNotes, sourcesForPosition } from './coachNotes'
import type { NoteRecord } from './notes/schema'

const POS = 'rnbqkb1r/pppp1ppp/5n2/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR w KQkq - 3 3'

function note(move: string, over: Partial<NoteRecord> = {}): NoteRecord {
  return {
    schemaVersion: 1,
    positionKey: POS.split(' ').slice(0, 4).join(' '),
    move,
    lineIdea: 'Plan text.',
    why: `Why ${move}.`,
    watchFor: `Watch ${move}.`,
    ifDeviates: [],
    commonMistakes: [],
    sourceIds: [],
    generator: { model: 'x', date: '2026-12-25' },
    packetHash: 'p',
    contentHash: 'c',
    status: 'approved',
    ...over,
  }
}

describe('coachCardFor (T-312)', () => {
  it('shows the move\'s own note with the line idea', () => {
    const c = coachCardFor(POS, 'Bc4', [note('Bc4'), note('g3')])
    expect(c).toMatchObject({ lineIdea: 'Plan text.', why: 'Why Bc4.', watchFor: 'Watch Bc4.', ifDeviates: null })
  })
  it('adds the sibling notes\' ifDeviates text when the move has its own note too', () => {
    const c = coachCardFor(POS, 'f4', [note('f4'), note('Bc4', { ifDeviates: [{ move: 'f4', text: 'After 3.f4 ...' }] })])
    expect(c).toMatchObject({ why: 'Why f4.', ifDeviates: 'After 3.f4 ...', deviatesFrom: ['Bc4'] })
  })
  it('ignores a trailing check sign when matching the move', () => {
    expect(coachCardFor(POS, 'Bc4+', [note('Bc4')])?.why).toBe('Why Bc4.')
  })
  it('shows the matching ifDeviates text for a move without its own note', () => {
    const c = coachCardFor(POS, 'f4', [note('Bc4', { ifDeviates: [{ move: 'f4', text: 'After 3.f4 ...' }] })])
    expect(c).toMatchObject({ why: null, watchFor: null, ifDeviates: 'After 3.f4 ...', deviatesFrom: ['Bc4'] })
  })
  it('falls back to the line idea alone for an unnoted move', () => {
    expect(coachCardFor(POS, 'a3', [note('Bc4')])).toMatchObject({ lineIdea: 'Plan text.', why: null, ifDeviates: null })
  })
  it('returns null for a position without notes and never uses rejected notes', () => {
    expect(coachCardFor('8/8/8/8/8/8/8/K1k5 w - - 0 1', 'Kb1', [note('Bc4')])).toBeNull()
    expect(loadCoachNotes().every((n) => n.status !== 'rejected')).toBe(true)
  })
})

describe('real Vienna notes', () => {
  it('has a line idea and a coach card for 3.Bc4, with sources behind the footnote', () => {
    expect(lineIdeaFor(POS)).toContain('Bc4')
    const c = coachCardFor(POS, 'Bc4')
    expect(c?.why).toBeTruthy()
    expect(sourcesForPosition(POS).length).toBeGreaterThan(0)
  })
})
