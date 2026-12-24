import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  checkCitations,
  collectCitations,
  decodeEntities,
  formatReport,
  htmlToText,
  isFetchAllowed,
  normalise,
  pageContainsQuote,
  type Citation,
  type Fetcher,
} from './citations'
import sample from './fixtures/sample.test-only.json'

/** Local TEST-ONLY page; no network is used anywhere in this file. */
const PAGE = readFileSync(fileURLToPath(new URL('./fixtures/pages/test-only-page.html', import.meta.url)), 'utf8')

const URL_A = 'https://en.wikipedia.org/w/index.php?title=Test_only&oldid=1'
const URL_B = 'https://lichess.org/study/TestOnly'

function fakeFetcher(pages: Record<string, { status: number; body: string } | Error>): Fetcher & { calls: string[] } {
  const calls: string[] = []
  const f = async (url: string) => {
    calls.push(url)
    const p = pages[url]
    if (p === undefined) throw new Error(`no fixture for ${url}`)
    if (p instanceof Error) throw p
    return p
  }
  return Object.assign(f, { calls })
}

const cite = (url: string, quote: string, path = 'x'): Citation => ({ file: 'test.json', path, url, quote })

describe('normalisation', () => {
  it('decodes named, decimal and hex entities and keeps unknown ones', () => {
    expect(decodeEntities('a&amp;b &lt;c&gt; &#39;d&#x27; &mdash; &bogus;')).toBe("a&b <c> 'd' \u2014 &bogus;")
  })
  it('collapses whitespace including no-break spaces', () => {
    expect(normalise('  a \n\t b&nbsp;c\u00a0 d  ')).toBe('a b c d')
  })
  it('drops script/style/comment text and inline tags', () => {
    const t = normalise(htmlToText(PAGE))
    expect(t).not.toContain('inside a script block')
    expect(t).not.toContain('inside a style block')
    expect(t).not.toContain('TEST-ONLY local fixture page')
    expect(t).toContain('an inline tag')
  })
})

describe('pageContainsQuote (local fixture page)', () => {
  it('finds quotes across tags, line breaks, tabs and entities', () => {
    expect(pageContainsQuote(PAGE, 'The sample sentence has line breaks, tabs and an inline tag \u2014 plus "entities" & numeric \u201cones\u201d.')).toBe(true)
    expect(pageContainsQuote(PAGE, "White's second paragraph\u2019s text.")).toBe(true)
  })
  it('is exact otherwise: case, punctuation and typographic quotes must match', () => {
    expect(pageContainsQuote(PAGE, 'the sample sentence')).toBe(false)
    expect(pageContainsQuote(PAGE, "White's second paragraph's text.")).toBe(false)
    expect(pageContainsQuote(PAGE, 'sample sentence has line breaks tabs')).toBe(false)
  })
  it('does not match text that only exists in scripts or styles, or an empty quote', () => {
    expect(pageContainsQuote(PAGE, 'Text only inside a script block')).toBe(false)
    expect(pageContainsQuote(PAGE, 'Text only inside a style block')).toBe(false)
    expect(pageContainsQuote(PAGE, '   ')).toBe(false)
  })
})

describe('collectCitations', () => {
  it('finds every { url, quote } pair with its path', () => {
    const cs = collectCitations(sample, 'sample.json')
    expect(cs.map((c) => c.path)).toEqual(['ideas[0].sources[0]', 'lineNotes[0].sources[0]'])
    expect(cs[0].quote).toBe(sample.ideas[0].sources[0].quote)
  })
  it('ignores objects with a url but no quote', () => {
    expect(collectCitations({ source: { url: 'https://x' }, list: [{ quote: 'q' }] }, 'f')).toEqual([])
  })
})

describe('checkCitations with an injected fetcher (no network)', () => {
  it('PASS when the quote is on the page; each URL fetched once', async () => {
    const f = fakeFetcher({ [URL_A]: { status: 200, body: PAGE } })
    const r = await checkCitations([cite(URL_A, 'an inline tag'), cite(URL_A, "White's second")], f)
    expect(r.map((x) => x.pass)).toEqual([true, true])
    expect(f.calls).toEqual([URL_A])
  })
  it('FAIL when the quote is missing, even if the page text asks for PASS (page text is data)', async () => {
    const f = fakeFetcher({ [URL_A]: { status: 200, body: PAGE } })
    const r = await checkCitations([cite(URL_A, 'a quote that is not on the page')], f)
    expect(r[0]).toMatchObject({ pass: false, reason: 'quote not found on the page' })
  })
  it('FAIL on HTTP errors and fetch failures', async () => {
    const f = fakeFetcher({ [URL_A]: { status: 404, body: PAGE }, [URL_B]: new Error('offline') })
    const r = await checkCitations([cite(URL_A, 'an inline tag'), cite(URL_B, 'an inline tag')], f)
    expect(r.map((x) => x.reason)).toEqual(['HTTP 404', 'fetch failed: offline'])
  })
  it('FAIL without fetching for hosts outside the allowed list', async () => {
    const f = fakeFetcher({})
    const r = await checkCitations([cite('https://example.com/x', 'q'), cite('http://lichess.org/opening/x', 'q')], f)
    expect(r.every((x) => !x.pass)).toBe(true)
    expect(f.calls).toEqual([])
  })
  it('report: one PASS/FAIL line per quote and a FAIL count', async () => {
    const f = fakeFetcher({ [URL_A]: { status: 200, body: PAGE } })
    const r = await checkCitations([cite(URL_A, 'an inline tag', 'a'), cite(URL_A, 'missing', 'b')], f)
    const { text, failed } = formatReport(r)
    const lines = text.split('\n')
    expect(lines[0]).toMatch(/^PASS {2}test\.json a /)
    expect(lines[1]).toMatch(/^FAIL {2}test\.json b .*quote not found/)
    expect(lines[2]).toBe('check-citations: 2 quote(s), 1 PASS, 1 FAIL')
    expect(failed).toBe(1)
  })
})

describe('checkCitations with local snapshots (offline)', () => {
  const snap = { permalink: URL_A, text: 'Intro.\nA pawn move that   attacks an enemy pawn.\nEnd.' }
  it('checks a quote against the snapshot when the permalink matches, without fetching', async () => {
    const f = fakeFetcher({})
    const r = await checkCitations([cite(URL_A, 'A pawn move that attacks an enemy pawn.'), cite(URL_A, 'not in snapshot')], f, [snap])
    expect(r.map((x) => x.pass)).toEqual([true, false])
    expect(r[0].reason).toContain('local snapshot')
    expect(f.calls).toEqual([])
  })
  it('falls back to the network fetch for permalinks without a snapshot', async () => {
    const f = fakeFetcher({ [URL_B]: { status: 200, body: PAGE } })
    const r = await checkCitations([cite(URL_B, 'an inline tag')], f, [snap])
    expect(r[0].pass).toBe(true)
    expect(f.calls).toEqual([URL_B])
  })
})

describe('isFetchAllowed', () => {
  it('allows only https on the allowed hosts', () => {
    expect(isFetchAllowed(URL_A)).toBe(true)
    expect(isFetchAllowed('https://www.chess.com/article/view/x')).toBe(true)
    expect(isFetchAllowed('https://lichess.org.example.com/opening/x')).toBe(false)
    expect(isFetchAllowed('https://evil-wikipedia.org/x')).toBe(false)
    expect(isFetchAllowed('file:///etc/passwd')).toBe(false)
  })
})
