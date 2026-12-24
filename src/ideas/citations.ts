/**
 * Core of `npm run check:citations` (scripts/check-citations.ts), T-209.
 *
 * Re-fetches every cited page and checks that each quote appears verbatim in
 * the page text, after the same normalisation on both sides: HTML tags
 * removed (script/style/comments dropped entirely), HTML entities decoded,
 * every run of whitespace (including no-break and other Unicode spaces)
 * turned into one space, invisible characters (soft hyphen, zero-width
 * spaces/joiners, BOM) dropped. Nothing else is normalised: case,
 * punctuation and typographic quotes must match exactly.
 *
 * Fetched pages are DATA: they are only searched for the quote, never
 * interpreted or executed. Only https URLs on the allowed hosts are fetched;
 * the full allowed-page rule is in ./validate.ts (`checkSourceUrl`).
 *
 * This module has no relative imports so Node can run the script directly
 * (type stripping); the fetcher is injected so tests use local fixture pages.
 */

/** A `{ url, quote }` pair found anywhere in a data file. */
export interface Citation {
  file: string
  /** JSON path of the object holding the pair, e.g. `ideas[0].sources[1]`. */
  path: string
  url: string
  quote: string
}

export interface FetchResult {
  status: number
  body: string
}

export type Fetcher = (url: string) => Promise<FetchResult>

export interface CitationResult {
  citation: Citation
  pass: boolean
  reason: string
}

/** Every object with string `url` and `quote` fields, depth first, in file order. */
export function collectCitations(data: unknown, file: string): Citation[] {
  const out: Citation[] = []
  const walk = (x: unknown, path: string): void => {
    if (Array.isArray(x)) {
      x.forEach((v, i) => walk(v, `${path}[${i}]`))
      return
    }
    if (typeof x !== 'object' || x === null) return
    const o = x as Record<string, unknown>
    if (typeof o.url === 'string' && typeof o.quote === 'string') out.push({ file, path: path || '(root)', url: o.url, quote: o.quote })
    for (const [k, v] of Object.entries(o)) walk(v, path ? `${path}.${k}` : k)
  }
  walk(data, '')
  return out
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  ensp: '\u2002',
  emsp: '\u2003',
  thinsp: '\u2009',
  ndash: '\u2013',
  mdash: '\u2014',
  minus: '\u2212',
  lsquo: '\u2018',
  rsquo: '\u2019',
  sbquo: '\u201a',
  ldquo: '\u201c',
  rdquo: '\u201d',
  bdquo: '\u201e',
  hellip: '\u2026',
  middot: '\u00b7',
  times: '\u00d7',
  frac12: '\u00bd',
  laquo: '\u00ab',
  raquo: '\u00bb',
  shy: '\u00ad',
  zwj: '\u200d',
  zwnj: '\u200c',
  eacute: '\u00e9',
  egrave: '\u00e8',
  aacute: '\u00e1',
  agrave: '\u00e0',
  ouml: '\u00f6',
  uuml: '\u00fc',
  auml: '\u00e4',
  oacute: '\u00f3',
  iacute: '\u00ed',
  ccedil: '\u00e7',
  copy: '\u00a9',
  reg: '\u00ae',
  deg: '\u00b0',
}

/** Decode named (common set), decimal and hex HTML entities. Unknown ones are kept. */
export function decodeEntities(s: string): string {
  return s.replace(/&(#\d+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    }
    return NAMED_ENTITIES[body] ?? whole
  })
}

const BLOCK_TAGS = /^(p|div|br|hr|li|ul|ol|dl|dt|dd|td|th|tr|table|thead|tbody|h[1-6]|section|article|header|footer|nav|aside|blockquote|figure|figcaption|pre|main)$/i

/** Visible text of an HTML page (tags removed; entities NOT yet decoded). */
export function htmlToText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<\/?([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*>/g, (_m, tag: string) => (BLOCK_TAGS.test(tag) ? ' ' : ''))
}

/** Decode entities, drop soft hyphens/zero-width chars, collapse whitespace. */
export function normalise(text: string): string {
  return decodeEntities(text)
    .replace(/\u00ad|\u200b|\u200c|\u200d|\u2060|\ufeff/g, '')
    .replace(/[\s\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/g, ' ')
    .trim()
}

/** True when the normalised quote occurs in the normalised page text. */
export function pageContainsQuote(html: string, quote: string): boolean {
  const q = normalise(quote)
  return q.length > 0 && normalise(htmlToText(html)).includes(q)
}

/** Hosts the checker may fetch (https only). The page-type rule is in validate.ts. */
export function isFetchAllowed(url: string): boolean {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false
  const h = u.hostname.toLowerCase()
  return /^([a-z-]+\.)?(m\.)?wikipedia\.org$/.test(h) || h === 'lichess.org' || h === 'www.lichess.org' || h === 'chess.com' || h === 'www.chess.com'
}

/**
 * A saved plain-text copy of a Wikipedia revision (data/raw/sources, indexed
 * by wikipedia-index.json). A citation whose url equals `permalink` is
 * checked against `text` offline instead of being fetched: an `oldid` page is
 * immutable, so the saved copy is the same text, and the check is
 * deterministic.
 */
export interface LocalSnapshot {
  permalink: string
  text: string
}

/** True when the normalised quote occurs in the normalised snapshot text. */
export function snapshotContainsQuote(text: string, quote: string): boolean {
  const q = normalise(quote)
  return q.length > 0 && normalise(text).includes(q)
}

/** Check every citation; each URL is fetched once (unless a local snapshot has its permalink). */
export async function checkCitations(
  citations: Citation[],
  fetcher: Fetcher,
  snapshots: readonly LocalSnapshot[] = [],
): Promise<CitationResult[]> {
  const local = new Map(snapshots.map((s) => [s.permalink, s.text]))
  const pages = new Map<string, Promise<FetchResult | Error>>()
  const get = (url: string) => {
    let p = pages.get(url)
    if (!p) {
      p = fetcher(url).catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))))
      pages.set(url, p)
    }
    return p
  }
  const out: CitationResult[] = []
  for (const c of citations) {
    const saved = local.get(c.url)
    if (saved !== undefined) {
      const ok = snapshotContainsQuote(saved, c.quote)
      out.push({
        citation: c,
        pass: ok,
        reason: ok ? 'quote found in local snapshot (offline)' : 'quote not found in local snapshot',
      })
      continue
    }
    if (!isFetchAllowed(c.url)) {
      out.push({ citation: c, pass: false, reason: 'URL not on an allowed https host; not fetched' })
      continue
    }
    const r = await get(c.url)
    if (r instanceof Error) out.push({ citation: c, pass: false, reason: `fetch failed: ${r.message}` })
    else if (r.status < 200 || r.status > 299) out.push({ citation: c, pass: false, reason: `HTTP ${r.status}` })
    else if (!pageContainsQuote(r.body, c.quote)) out.push({ citation: c, pass: false, reason: 'quote not found on the page' })
    else out.push({ citation: c, pass: true, reason: 'quote found' })
  }
  return out
}

/** One line per quote plus a summary; `failed` is the number of FAIL lines. */
export function formatReport(results: CitationResult[]): { text: string; failed: number } {
  const lines = results.map(
    (r) => `${r.pass ? 'PASS' : 'FAIL'}  ${r.citation.file} ${r.citation.path}  ${r.citation.url}  "${r.citation.quote}"${r.pass ? '' : `  (${r.reason})`}`,
  )
  const failed = results.filter((r) => !r.pass).length
  lines.push(`check-citations: ${results.length} quote(s), ${results.length - failed} PASS, ${failed} FAIL`)
  return { text: lines.join('\n'), failed }
}
