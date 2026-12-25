import { describe, expect, it } from 'vitest'
import { lineIdeaConsistencyErrors } from './validate'

/*
 * T-311: lineIdea is per position. Every note of one positionKey in a notes
 * file must carry the identical lineIdea text (notesData.test.ts applies the
 * check to every notes file under data/coach, so npm run notes:validate
 * enforces it).
 */
const A = 'rnbqkb1r/pppp1ppp/5n2/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR w KQkq -'
const D = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR w KQkq -'
const note = (positionKey: string, move: string, lineIdea: string) => ({ positionKey, move, lineIdea })

describe('lineIdeaConsistencyErrors (T-311)', () => {
  it('passes when every note of a position has the same lineIdea', () => {
    const notes = [note(A, 'Bc4', 'Your bishop eyes f7.'), note(A, 'g3', 'Your bishop eyes f7.'), note(D, 'Nf3', 'Your knight hits e5.')]
    expect(lineIdeaConsistencyErrors(notes, 'vienna.json')).toEqual([])
  })

  it('passes for positions with a single note and for an empty list', () => {
    expect(lineIdeaConsistencyErrors([note(A, 'Bc4', 'x'), note(D, 'g3', 'y')], 'vienna.json')).toEqual([])
    expect(lineIdeaConsistencyErrors([], 'vienna.json')).toEqual([])
  })

  it('rejects a position whose notes differ, one error per position, naming the moves', () => {
    const notes = [
      note(A, 'Bc4', 'Your bishop eyes f7.'),
      note(A, 'g3', 'Your bishop heads for g2.'),
      note(A, 'f4', 'Your bishop eyes f7.'),
      note(D, 'Nf3', 'Your knight hits e5.'),
    ]
    const errs = lineIdeaConsistencyErrors(notes, 'vienna.json')
    expect(errs).toHaveLength(1)
    expect(errs[0]).toMatchObject({ file: 'vienna.json', note: A, section: 'lineIdea' })
    expect(errs[0].message).toContain('Bc4, g3, f4')
    expect(errs[0].message).toContain('2 different lineIdea texts')
  })

  it('is exact: whitespace or punctuation differences count as different texts', () => {
    const errs = lineIdeaConsistencyErrors([note(A, 'Bc4', 'Your bishop eyes f7.'), note(A, 'g3', 'Your bishop eyes f7')], 'v.json')
    expect(errs).toHaveLength(1)
    expect(lineIdeaConsistencyErrors([note(A, 'Bc4', 'a b'), note(A, 'g3', 'a  b')], 'v.json')).toHaveLength(1)
  })

  it('leaves malformed entries to the schema check', () => {
    expect(lineIdeaConsistencyErrors([null, 3, { positionKey: A }, note(A, 'Bc4', 'x')], 'v.json')).toEqual([])
  })
})
