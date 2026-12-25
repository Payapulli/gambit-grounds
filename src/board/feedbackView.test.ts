import { describe, expect, it } from 'vitest'
import { composeExplanation, type Fact } from '../coach/explain'
import { sentence, type Sentence } from '../coach/templates'
import { cardSlots, LABEL_META, moveName } from './feedbackView'

describe('feedback view helpers', () => {
  it('every label has a word, a symbol and its own colour class', () => {
    expect(Object.values(LABEL_META).map((m) => m.name)).toEqual(['Book', 'Good', 'Inaccuracy', 'Mistake', 'Blunder'])
    const classes = Object.values(LABEL_META).map((m) => m.className)
    expect(new Set(classes).size).toBe(5)
    for (const m of Object.values(LABEL_META)) expect(m.symbol.length).toBeGreaterThan(0)
  })

  it('names moves with the move number', () => {
    expect(moveName(1, 'e4')).toBe('1. e4')
    expect(moveName(2, 'e5')).toBe('1... e5')
    expect(moveName(5, 'Nf3')).toBe('3. Nf3')
  })
})

/** Every sentence lands in exactly one slot (nothing lost, nothing repeated). */
function expectPartition(input: readonly Sentence[]) {
  const s = cardSlots(input)
  const out = [
    ...s.book,
    ...(s.reason ? [s.reason] : []),
    ...(s.idea ? [s.idea] : []),
    ...(s.alternative ? [s.alternative] : []),
    ...(s.swing ? [s.swing] : []),
    ...s.more,
  ]
  expect(out).toHaveLength(input.length)
  for (const x of input) expect(out).toContain(x)
  return s
}

const ids = (xs: readonly Sentence[]) => xs.map((x) => x.templateId)

describe('cardSlots (T-208): exactly one reason sentence', () => {
  it('Good move: the detector fact is the reason; the engine verdict goes to "More"; book data stays in the book line', () => {
    const facts: Fact[] = [
      { kind: 'left-book', bookMoves: ['Nc3'] },
      { kind: 'no-book-data' },
      { kind: 'develops', piece: 'n', square: 'f3' },
      { kind: 'top-move' },
    ]
    const s = expectPartition(composeExplanation(facts).sentences)
    expect(s.reason?.templateId).toBe('detect.develops')
    expect(ids(s.book)).toEqual(['book.left', 'book.none'])
    expect(ids(s.more)).toEqual(['engine.top'])
    expect(s.alternative).toBeNull()
    expect(s.idea).toBeNull()
  })

  it('Inaccuracy with tactics: the first tactic is the reason; only ONE tactic sentence is rendered (T-313); one alternative', () => {
    const facts: Fact[] = [
      { kind: 'no-book-data' },
      { kind: 'develops', piece: 'q', square: 'h5' },
      { kind: 'allows-mate', moves: 1, mateMove: 'Qh4#' },
      { kind: 'hanging', piece: 'q', square: 'e5', undefended: true, captureSan: 'Nxe5' },
      { kind: 'alternative', san: 'Nf3', line: ['Nf3', 'Nc6', 'Bb5', 'a6'] },
    ]
    const sentences = composeExplanation(facts).sentences
    expect(sentences.filter((x) => x.templateId.startsWith('tactic.'))).toHaveLength(1)
    const s = expectPartition(sentences)
    expect(s.reason?.templateId).toBe('tactic.allows-mate')
    expect(ids(s.more)).toEqual(['detect.develops'])
    expect(s.alternative?.templateId).toBe('engine.prefers')
  })

  it('T-313: an inaccuracy or worse without a confirmed reason shows only the eval swing and the better move; what the move does goes to "More"', () => {
    const facts: Fact[] = [
      { kind: 'no-book-data' },
      { kind: 'develops', piece: 'q', square: 'h5' },
      { kind: 'eval-swing', before: { cp: 30 }, after: { cp: -40 } },
      { kind: 'alternative', san: 'Nf3', line: ['Nf3'] },
      { kind: 'no-tactic' },
    ]
    const s = expectPartition(composeExplanation(facts).sentences)
    expect(s.reason).toBeNull()
    expect(s.swing?.text).toBe("Engine eval: +0.3 before your move, -0.4 after it (White's view).")
    expect(s.alternative?.templateId).toBe('engine.prefers')
    expect(ids(s.more)).toEqual(['detect.develops', 'engine.no-tactic'])
  })

  it('T-313: with a confirmed reason, the reason slot holds it and the swing has its own slot', () => {
    const facts: Fact[] = [
      { kind: 'no-book-data' },
      { kind: 'hanging', piece: 'b', square: 'a6', undefended: true, captureSan: 'bxa6' },
      { kind: 'eval-swing', before: { cp: 30 }, after: { cp: -300 } },
      { kind: 'alternative', san: 'Nf3', line: ['Nf3'] },
    ]
    const s = expectPartition(composeExplanation(facts).sentences)
    expect(s.reason?.text).toBe('Your bishop on a6 is undefended, and your opponent takes it with bxa6.')
    expect(s.swing?.templateId).toBe('engine.swing')
  })

  it('Inaccuracy without a tactic: the detector fact is the reason; "reason not determined" goes to "More"', () => {
    const facts: Fact[] = [
      { kind: 'no-book-data' },
      { kind: 'develops', piece: 'q', square: 'h5' },
      { kind: 'alternative', san: 'Nf3', line: ['Nf3'] },
      { kind: 'no-tactic' },
    ]
    const s = expectPartition(composeExplanation(facts).sentences)
    expect(s.reason?.templateId).toBe('detect.develops')
    expect(ids(s.more)).toEqual(['engine.no-tactic'])
  })

  it('no detector: the engine verdict beats "no simple pattern"', () => {
    const s = expectPartition(composeExplanation([{ kind: 'no-book-data' }, { kind: 'no-pattern' }, { kind: 'top-move' }]).sentences)
    expect(s.reason?.templateId).toBe('engine.top')
    expect(ids(s.more)).toEqual(['reason.none'])
  })

  it('Not evaluated: the status sentence is the reason unless a verified tactic exists', () => {
    const plain = expectPartition(
      composeExplanation([{ kind: 'no-book-data' }, { kind: 'develops', piece: 'n', square: 'c3' }, { kind: 'not-evaluated' }]).sentences,
    )
    expect(plain.reason?.templateId).toBe('status.not-evaluated')
    expect(ids(plain.more)).toEqual(['detect.develops'])
  })

  it('Book move: the detector fact is the reason and the book sentence stays in the book line', () => {
    const s = expectPartition(composeExplanation([{ kind: 'book', name: 'Vienna Game' }, { kind: 'develops', piece: 'n', square: 'c3' }]).sentences)
    expect(s.reason?.templateId).toBe('detect.develops')
    expect(ids(s.book)).toEqual(['book.in'])
    expect(s.more).toEqual([])
  })

  it('only a book sentence: it becomes the reason and is not repeated in the book line', () => {
    const s = expectPartition(composeExplanation([{ kind: 'book', name: null }]).sentences)
    expect(s.reason?.templateId).toBe('book.in')
    expect(s.book).toEqual([])
  })

  it('an idea sentence goes to the Idea slot, never the reason', () => {
    const idea = { ...sentence('reason.none', {}, { kind: 'idea', ref: 'test-idea' }) }
    const base = composeExplanation([{ kind: 'develops', piece: 'n', square: 'f3' }]).sentences
    const s = expectPartition([...base, idea])
    expect(s.idea).toBe(idea)
    expect(s.reason?.templateId).toBe('detect.develops')
  })

  it('no sentences: no reason', () => {
    expect(cardSlots([]).reason).toBeNull()
  })
})
