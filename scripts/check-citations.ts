/**
 * scripts/check-citations (T-209): `npm run check:citations`.
 *
 * Finds every { url, quote } pair in the JSON files under data/ (ideas,
 * glossary, ...), re-fetches each URL once, and prints PASS/FAIL per quote.
 * Exits 1 on any FAIL (or an unreadable data file), 0 otherwise. The logic
 * lives in src/ideas/citations.ts (unit tested without network); this file
 * only reads the files, does the real HTTP fetches and prints.
 *
 * Fetched pages are data: they are only searched for the quote.
 * Run by Node directly (type stripping), so imports carry the .ts extension.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkCitations, collectCitations, formatReport, type Citation, type Fetcher, type LocalSnapshot } from '../src/ideas/citations.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const DATA = join(ROOT, 'data')

function jsonFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...jsonFiles(p))
    else if (name.endsWith('.json')) out.push(p)
  }
  return out
}

/** Generic client name only; no personal or project details are sent. */
const realFetcher: Fetcher = async (url) => {
  const res = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'check-citations/1.0 (quote verifier)', Accept: 'text/html' },
    signal: AbortSignal.timeout(30_000),
  })
  return { status: res.status, body: await res.text() }
}

/** Saved Wikipedia revisions (data/raw/sources); citations to these permalinks are checked offline. */
function loadSnapshots(): LocalSnapshot[] {
  const dir = join(DATA, 'raw', 'sources')
  let index: Array<{ permalink: string; file: string }>
  try {
    index = JSON.parse(readFileSync(join(dir, 'wikipedia-index.json'), 'utf8'))
  } catch {
    return []
  }
  const out: LocalSnapshot[] = []
  for (const e of index) {
    try {
      out.push({ permalink: e.permalink, text: readFileSync(join(dir, basename(e.file)), 'utf8') })
    } catch {
      // no readable snapshot: that citation falls back to the network fetch
    }
  }
  return out
}

async function main(): Promise<number> {
  const citations: Citation[] = []
  let unreadable = 0
  for (const file of jsonFiles(DATA)) {
    const rel = relative(ROOT, file)
    try {
      citations.push(...collectCitations(JSON.parse(readFileSync(file, 'utf8')), rel))
    } catch (e) {
      console.log(`FAIL  ${rel}  could not be read as JSON: ${e instanceof Error ? e.message : String(e)}`)
      unreadable++
    }
  }
  const results = await checkCitations(citations, realFetcher, loadSnapshots())
  const { text, failed } = formatReport(results)
  console.log(text)
  return failed + unreadable > 0 ? 1 : 0
}

main().then(
  (code) => process.exit(code),
  (e: unknown) => {
    console.error(`check-citations crashed: ${e instanceof Error ? e.message : String(e)}`)
    process.exit(1)
  },
)
