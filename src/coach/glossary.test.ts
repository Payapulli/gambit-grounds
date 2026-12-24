import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { GlossaryText } from '../board/GlossaryText'
import { MAX_QUOTE_WORDS } from '../ideas/schema'
import { snapshotContainsQuote } from '../ideas/citations'
import { checkSourceUrl } from '../ideas/validate'
import { GLOSSARY, splitByTerms } from './glossary'

const SOURCES = fileURLToPath(new URL('../../data/raw/sources/', import.meta.url))
const index = JSON.parse(readFileSync(`${SOURCES}wikipedia-index.json`, 'utf8')) as Array<{
  permalink: string
  file: string
  accessed: string
}>

const REQUIRED = ['fianchetto', 'outpost', 'pawn storm', 'pawn break', 'open file']

describe('data/glossary.json', () => {
  it('has the required terms, each once', () => {
    const terms = GLOSSARY.map((e) => e.term)
    for (const t of REQUIRED) expect(terms).toContain(t)
    expect(new Set(terms).size).toBe(terms.length)
  })

  for (const e of GLOSSARY) {
    describe(e.term, () => {
      it('is lower case with a non-empty definition', () => {
        expect(e.term).toBe(e.term.toLowerCase())
        expect(e.definition.trim().length).toBeGreaterThan(0)
      })
      it('has a complete source under the M2 source rules', () => {
        const s = e.source
        expect(checkSourceUrl(s.url)).toEqual([])
        expect(s.url).toContain('oldid=')
        expect(s.quote.trim().split(/\s+/).length).toBeLessThanOrEqual(MAX_QUOTE_WORDS)
        expect(s.accessed).toMatch(/^\d{4}-\d{2}-\d{2}$/)
        expect(s.attribution.length).toBeGreaterThan(0)
        expect(s.licence).toBe('CC BY-SA 4.0')
        expect(s.supports).toBe('definition')
      })
      it('has its quote verbatim in the local snapshot of the cited revision', () => {
        const entry = index.find((i) => i.permalink === e.source.url)
        expect(entry, `no snapshot indexed for ${e.source.url}`).toBeDefined()
        expect(entry!.accessed).toBe(e.source.accessed)
        const text = readFileSync(`${SOURCES}${entry!.file}`, 'utf8')
        expect(snapshotContainsQuote(text, e.source.quote)).toBe(true)
      })
      it('has a definition that stays within the quote (every word comes from it)', () => {
        const words = (s: string) => s.toLowerCase().match(/[a-z0-9']+/g) ?? []
        const quoteWords = new Set(words(e.source.quote))
        // Allowed connective words of the "term = X" framing; everything else must be in the quote.
        const framing = new Set(['developing', 'a', 'the', 'an'])
        for (const w of words(e.definition)) expect(quoteWords.has(w) || framing.has(w), `"${w}" not in quote`).toBe(true)
      })
    })
  }
})

describe('splitByTerms', () => {
  it('finds a term in an explanation sentence, keeping the original text', () => {
    const parts = splitByTerms('Attacks the pawn on e5 with a pawn (a Pawn Break).')
    expect(parts.map((p) => p.text).join('')).toBe('Attacks the pawn on e5 with a pawn (a Pawn Break).')
    const hit = parts.filter((p) => p.entry)
    expect(hit).toHaveLength(1)
    expect(hit[0].entry?.term).toBe('pawn break')
    expect(hit[0].text).toBe('Pawn Break')
  })
  it('finds every glossary term and ignores partial words', () => {
    for (const e of GLOSSARY) expect(splitByTerms(`See the ${e.term} here.`).filter((p) => p.entry)).toHaveLength(1)
    expect(splitByTerms('A pawn breakfast and an outposts list.').filter((p) => p.entry)).toHaveLength(0)
  })
})

describe('GlossaryText tooltip markup', () => {
  const html = renderToStaticMarkup(createElement(GlossaryText, { text: 'It is a pawn break.' }))
  it('makes the term focusable and points aria-describedby at a tooltip with the definition', () => {
    const id = /aria-describedby="([^"]+)"/.exec(html)?.[1]
    expect(id).toBeTruthy()
    expect(html).toContain('tabindex="0"')
    expect(html).toContain(`id="${id}"`)
    expect(html).toContain('role="tooltip"')
    expect(html).toContain(GLOSSARY.find((e) => e.term === 'pawn break')!.definition.replace(/'/g, '&#x27;'))
  })
  it('renders the tooltip hidden until the term is hovered or focused', () => {
    expect(/role="tooltip"[^>]*hidden|hidden=""[^>]*role="tooltip"/.test(html)).toBe(true)
  })
})
