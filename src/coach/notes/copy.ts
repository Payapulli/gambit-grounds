/**
 * Copy detection for coach notes (T-308, D45/D46). Pure: the caller passes the
 * page texts (./validate.ts reads every data/raw/sources/*.txt in full).
 *
 * Normalisation (both note text and page text, identically):
 *   1. Unicode NFKC, then lowercase;
 *   2. apostrophes (' \u2018 \u2019 \u02bc) are deleted, so "Black's" -> "blacks";
 *   3. every other character that is not a letter, digit or whitespace is
 *      punctuation and becomes a space, so "3.Bc4" -> "3 bc4" (the same as
 *      "3. Bc4") and "King's-side" -> "kings side";
 *   4. split on whitespace.
 * A note text fails when any run of COPY_RUN_WORDS (6) consecutive normalised
 * words also appears as consecutive words anywhere in a page. Runs cross
 * sentence boundaries (punctuation is gone). Move tokens count as words, so a
 * six-ply move sequence copied from a page also fails.
 */
import type { LintError } from './lint'
import type { NoteRecord } from './schema'

export const COPY_RUN_WORDS = 6

export function normaliseWords(s: string): string[] {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/['\u2018\u2019\u02bc]/g, '')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0)
}

/** Every COPY_RUN_WORDS-word run of every page, mapped to the first page that has it. */
export interface SourceCorpus {
  pages: string[]
  runs: Map<string, string>
}

export function buildCorpus(pages: ReadonlyArray<{ name: string; text: string }>): SourceCorpus {
  const runs = new Map<string, string>()
  for (const p of pages) {
    const w = normaliseWords(p.text)
    for (let i = 0; i + COPY_RUN_WORDS <= w.length; i++) {
      const k = w.slice(i, i + COPY_RUN_WORDS).join(' ')
      if (!runs.has(k)) runs.set(k, p.name)
    }
  }
  return { pages: pages.map((p) => p.name), runs }
}

/** The copied runs of `text` (each maximal run once), with the page it was found on. */
export function copiedRuns(text: string, corpus: SourceCorpus): Array<{ run: string; page: string }> {
  const w = normaliseWords(text)
  const out: Array<{ run: string; page: string }> = []
  let i = 0
  while (i + COPY_RUN_WORDS <= w.length) {
    const page = corpus.runs.get(w.slice(i, i + COPY_RUN_WORDS).join(' '))
    if (!page) {
      i++
      continue
    }
    let end = i + COPY_RUN_WORDS
    while (end < w.length && corpus.runs.has(w.slice(end + 1 - COPY_RUN_WORDS, end + 1).join(' '))) end++
    out.push({ run: w.slice(i, end).join(' '), page })
    i = end
  }
  return out
}

/** Copy errors of every text section of a (schema-valid) note. */
export function copyErrors(note: NoteRecord, corpus: SourceCorpus): LintError[] {
  const out: LintError[] = []
  const check = (section: string, text: string) => {
    for (const c of copiedRuns(text, corpus)) {
      out.push({ section, message: `copied text: "${c.run}" (${c.run.split(' ').length} words) appears in source page ${c.page}; write it in your own words` })
    }
  }
  check('lineIdea', note.lineIdea)
  check('why', note.why)
  check('watchFor', note.watchFor)
  note.ifDeviates.forEach((e, i) => check(`ifDeviates[${i}]`, e.text))
  note.commonMistakes.forEach((e, i) => check(`commonMistakes[${i}]`, e.text))
  return out
}
