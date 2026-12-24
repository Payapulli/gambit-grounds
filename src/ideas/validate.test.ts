import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import badMove from './fixtures/bad-move.test-only.json'
import { INVALID_FIXTURES } from './fixtures/invalid'
import sample from './fixtures/sample.test-only.json'
import { checkSourceUrl, countWords, validateIdeasFile } from './validate'

function errorsOf(data: unknown): string[] {
  const r = validateIdeasFile(data)
  return r.ok ? [] : r.errors
}

/** Board part of a FEN as chess.js writes it. */
const key = (fen: string) => new Chess(fen).fen().split(' ').slice(0, 4).join(' ')
const after = (...sans: string[]) => {
  const g = new Chess()
  for (const s of sans) g.move(s)
  return g.fen()
}

describe('test-only fixtures are real positions (checked with chess.js)', () => {
  it('sample fixture FENs are the positions their origins name', () => {
    const idea = sample.ideas[0]
    expect(key(idea.examples.positive[0].fen)).toBe(key(after('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5')))
    expect(key(idea.examples.negative[0].fen)).toBe(key(after()))
    expect(key(idea.examples.negative[1].fen)).toBe(key(after('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O', 'Nf6')))
  })
  it('bad-move fixture: after 1.e4 d5 2.Qg4 the c8 bishop can capture the queen', () => {
    const idea = badMove.ideas[0]
    expect(key(idea.examples.positive[0].fen)).toBe(key(after('e4', 'd5')))
    expect(key(idea.examples.negative[0].fen)).toBe(key(after('e4', 'e5')))
    const g = new Chess(idea.examples.positive[0].fen)
    g.move('Qg4')
    expect(g.move('Bxg4').captured).toBe('q')
  })
})

describe('validateIdeasFile: valid files', () => {
  it('accepts the test-only sample fixture', () => {
    expect(errorsOf(sample)).toEqual([])
    expect(validateIdeasFile(sample).ok).toBe(true)
  })
  it('accepts the test-only bad-move fixture (the engine harness, not the validator, rejects it)', () => {
    expect(errorsOf(badMove)).toEqual([])
  })
  it('accepts an off-plan list when a source supports offPlan', () => {
    const f = structuredClone(INVALID_FIXTURES.offPlanNoSource) as typeof sample
    const idea = f.ideas[0] as (typeof sample.ideas)[0]
    idea.sources.push({ ...idea.sources[0], supports: 'offPlan' })
    expect(errorsOf(f)).toEqual([])
  })
})

describe('validateIdeasFile: one rejection fixture per rule', () => {
  const cases: Array<[keyof typeof INVALID_FIXTURES, RegExp]> = [
    ['noSource', /sources: at least one source is required/],
    ['longQuote', /quote: 26 words, more than 25/],
    ['wikipediaNoOldid', /Wikipedia url .* has no oldid=/],
    ['urlNotAllowed', /outside the allowed list/],
    ['chessComBlog', /outside the allowed list \(chess\.com/],
    ['offPlanNoSource', /offPlan: an off-plan list needs a source that supports "offPlan"/],
    ['missingPositive', /examples\.positive: at least one example position is required/],
    ['missingNegative', /examples\.negative: at least one example position is required/],
    ['unknownDetector', /detector: unknown detector id "test-only-no-such-detector"/],
  ]
  for (const [name, re] of cases) {
    it(`rejects ${name}`, () => {
      const errs = errorsOf(INVALID_FIXTURES[name])
      expect(validateIdeasFile(INVALID_FIXTURES[name]).ok).toBe(false)
      expect(errs.some((e) => re.test(e)), errs.join('\n')).toBe(true)
    })
  }
})

describe('validateIdeasFile: other rules', () => {
  const mutate = (f: (x: typeof sample) => void) => {
    const x = structuredClone(sample)
    f(x)
    return errorsOf(x)
  }
  it('rejects a detector that does not fire on a positive example', () => {
    const errs = mutate((x) => x.ideas[0].examples.positive.push({ ...x.ideas[0].examples.negative[0] }))
    expect(errs.join('\n')).toMatch(/positive\[1\]: detector "can-castle" does not fire/)
  })
  it('rejects a detector that fires on a negative example', () => {
    const errs = mutate((x) => x.ideas[0].examples.negative.push({ ...x.ideas[0].examples.positive[0] }))
    expect(errs.join('\n')).toMatch(/negative\[2\]: detector "can-castle" fires/)
  })
  it('rejects a source that only supports offPlan (no plan support)', () => {
    const errs = mutate((x) => {
      x.ideas[0].sources[0].supports = 'offPlan'
    })
    expect(errs.join('\n')).toMatch(/no source supports "plan"/)
  })
  it('rejects bad detector params', () => {
    const errs = mutate((x) => {
      ;(x.ideas[0].detector.params as Record<string, unknown>).wing = 'centre'
    })
    expect(errs.join('\n')).toMatch(/param "wing"/)
  })
  it('rejects an on-plan move that is not legal canonical SAN in any positive example', () => {
    const errs = mutate((x) => {
      x.ideas[0].onPlan = [{ san: 'O-O-O' }]
    })
    expect(errs.join('\n')).toMatch(/no on-plan move is legal/)
  })
  it('rejects non-canonical SAN (e.g. "0-0")', () => {
    const errs = mutate((x) => {
      x.ideas[0].onPlan = [{ san: '0-0' }]
    })
    expect(errs.join('\n')).toMatch(/not a legal canonical SAN/)
  })
  it('rejects an invalid accessed date, empty licence and unknown keys', () => {
    const errs = mutate((x) => {
      x.ideas[0].sources[0].accessed = '2026-02-30'
      x.ideas[0].sources[0].licence = ''
      ;(x.ideas[0] as Record<string, unknown>).plann = 'typo'
    })
    const all = errs.join('\n')
    expect(all).toMatch(/accessed: must be a date/)
    expect(all).toMatch(/licence: must be a non-empty string/)
    expect(all).toMatch(/unknown key "plann"/)
  })
  it('rejects a wrong schemaVersion and duplicate idea ids', () => {
    const errs = mutate((x) => {
      ;(x as Record<string, unknown>).schemaVersion = 2
      x.ideas.push(structuredClone(x.ideas[0]))
    })
    expect(errs.join('\n')).toMatch(/schemaVersion: must be 1/)
    expect(errs.join('\n')).toMatch(/duplicate id "test-only-castle-kingside"/)
  })
  it('rejects a line note without a lineNote source, with moves that miss the fen, or an illegal deviation', () => {
    expect(mutate((x) => (x.lineNotes[0].sources[0].supports = 'plan')).join('\n')).toMatch(/no source supports "lineNote"/)
    expect(mutate((x) => x.lineNotes[0].moves.pop()).join('\n')).toMatch(/moves do not reach fen/)
    expect(mutate((x) => (x.lineNotes[0].deviations[0].san = 'Nxe4')).join('\n')).toMatch(/not a legal canonical SAN reply/)
    expect(mutate((x) => (x.lineNotes[0].nextMove = 'O-O-O')).join('\n')).toMatch(/nextMove: "O-O-O" is not a legal/)
  })
})

describe('checkSourceUrl', () => {
  it('allows the M2 page types', () => {
    for (const u of [
      'https://en.wikipedia.org/w/index.php?title=Vienna_Game&oldid=123456',
      'https://en.wikipedia.org/wiki/Vienna_Game?oldid=123456',
      'https://lichess.org/opening/Vienna_Game',
      'https://lichess.org/study/AbCd1234',
      'https://lichess.org/study/AbCd1234/EfGh5678',
      'https://www.chess.com/article/view/some-article',
      'https://www.chess.com/openings/Vienna-Game',
    ]) expect(checkSourceUrl(u), u).toEqual([])
  })
  it('rejects everything else', () => {
    for (const u of [
      'http://en.wikipedia.org/w/index.php?title=X&oldid=1',
      'https://en.wikipedia.org/w/index.php?title=X&oldid=abc',
      'https://en.wikipedia.org/w/index.php?title=X',
      'https://lichess.org/forum/general-chess-discussion/x',
      'https://lichess.org/@/someone/blog/x',
      'https://lichess.org/abcdefgh',
      'https://www.chess.com/forum/view/x',
      'https://www.chess.com/member/someone',
      'https://www.chess.com/blog/someone/x',
      'https://chess.com.example.org/article/x',
      'https://evil-wikipedia.org/w/index.php?oldid=1',
      'https://user:pw@lichess.org/opening/x',
      'not a url',
    ]) expect(checkSourceUrl(u), u).not.toEqual([])
  })
})

describe('countWords', () => {
  it('counts whitespace-separated words', () => {
    expect(countWords('  one two\nthree\t four  ')).toBe(4)
    expect(countWords(Array.from({ length: 25 }, () => 'w').join(' '))).toBe(25)
  })
})
