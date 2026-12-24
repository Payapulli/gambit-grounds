/**
 * TEST-ONLY validator fixtures (T-209): each one is the valid sample
 * (sample.test-only.json) with exactly one rule broken, so a rejection can
 * only come from that rule. Not opening content.
 */
import sample from './sample.test-only.json'

type Json = Record<string, unknown>

function clone(): Json {
  return structuredClone(sample) as unknown as Json
}

function firstIdea(f: Json): Json {
  return (f.ideas as Json[])[0]
}

function firstSource(f: Json): Json {
  return (firstIdea(f).sources as Json[])[0]
}

function make(change: (f: Json) => void): Json {
  const f = clone()
  change(f)
  return f
}

export const INVALID_FIXTURES = {
  /** The idea has no sources at all. */
  noSource: make((f) => {
    firstIdea(f).sources = []
  }),
  /** A 26-word quote. */
  longQuote: make((f) => {
    firstSource(f).quote = Array.from({ length: 26 }, (_, i) => `word${i + 1}`).join(' ')
  }),
  /** A Wikipedia article URL that is not a revision permalink. */
  wikipediaNoOldid: make((f) => {
    firstSource(f).url = 'https://en.wikipedia.org/wiki/Test_only_fixture_not_a_real_page'
  }),
  /** A URL outside the allowed list (a blog host). */
  urlNotAllowed: make((f) => {
    firstSource(f).url = 'https://example.com/blog/test-only-fixture'
  }),
  /** chess.com, but a member blog rather than /article/ or /openings/. */
  chessComBlog: make((f) => {
    firstSource(f).url = 'https://www.chess.com/blog/test-only-member/test-only-fixture'
  }),
  /** An off-plan list, but no source marked supports offPlan. */
  offPlanNoSource: make((f) => {
    firstIdea(f).offPlan = [{ san: 'd3' }]
  }),
  /** No positive example. */
  missingPositive: make((f) => {
    ;(firstIdea(f).examples as Json).positive = []
  }),
  /** No negative example. */
  missingNegative: make((f) => {
    ;(firstIdea(f).examples as Json).negative = []
  }),
  /** A detector id that is not in the registry. */
  unknownDetector: make((f) => {
    firstIdea(f).detector = { id: 'test-only-no-such-detector', params: {} }
  }),
} as const
