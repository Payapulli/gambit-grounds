// @vitest-environment node
// Privacy guard (T-505): fail if a real-looking Chess.com account or game is committed.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(__dirname, '..', '..')
// backlog/tasks.json quotes the negative-control example in its acceptance text.
const SKIP = new Set(['src/import/privacy.test.ts', 'backlog/tasks.json'])

/** Obviously fake account names. Anything else is treated as a real account. */
export const FAKE_NAME = /^(test_user_[a-z0-9_]+|<username>|username|someone|other_player)$/i
/** Real Chess.com game ids have 8+ digits; synthetic ones here have at most 7. */
const SYNTHETIC_ID_MAX_DIGITS = 7
const FIXTURE_DIRS = ['src/import/fixtures/', 'e2e/fixtures/']
/** PGN player tags that are not Chess.com accounts (placeholders, masters data). */
const ALLOWED_TAG_VALUES = /^(\?|-|\.\.\.|test_user_[a-z0-9_]+|<username>|username|someone|other_player)$/i

const NAME_PATTERNS: RegExp[] = [
  /chess\.com\/member\/([^\s/"'`?#)<>\\]+)/gi,
  /api\.chess\.com\/pub\/player\/([^\s/"'`?#)<>\\]+)/gi,
]
const ID_PATTERN = /chess\.com\/game\/(?:live|daily)\/(\d+)/gi
const TAG_PATTERN = /\[(White|Black) \\?"([^"\\]*)\\?"\]/g

export interface Finding {
  file: string
  kind: 'name' | 'game-id' | 'pgn-tag'
  value: string
}

export function scanText(file: string, text: string, fixtureIds: ReadonlySet<string>): Finding[] {
  const out: Finding[] = []
  for (const re of NAME_PATTERNS) {
    for (const m of text.matchAll(re)) {
      const name = decodeURIComponent(m[1]).toLowerCase()
      if (name.includes('${')) continue // template placeholder, not a literal name
      if (!FAKE_NAME.test(name)) out.push({ file, kind: 'name', value: m[1] })
    }
  }
  const inFixtureDir = FIXTURE_DIRS.some((d) => file.startsWith(d))
  for (const m of text.matchAll(ID_PATTERN)) {
    const id = m[1]
    if (inFixtureDir || fixtureIds.has(id) || id.length <= SYNTHETIC_ID_MAX_DIGITS) continue
    out.push({ file, kind: 'game-id', value: id })
  }
  for (const m of text.matchAll(TAG_PATTERN)) {
    if (!ALLOWED_TAG_VALUES.test(m[2])) out.push({ file, kind: 'pgn-tag', value: m[2] })
  }
  return out
}

function trackedFiles(): string[] {
  const raw = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 }).toString('utf8')
  return raw
    .split('\0')
    .filter(Boolean)
    .filter((f) => !/^(node_modules|dist|\.git)\//.test(f))
}

// A name in a file name (screenshots) counts too.
function isText(buf: Buffer): boolean {
  return !buf.subarray(0, 4096).includes(0)
}

/** Scans tracked files plus any untracked, non-ignored files (so a temp file is caught before commit). */
function candidateFiles(): string[] {
  const untracked = execFileSync('git', ['ls-files', '-z', '--others', '--exclude-standard'], { cwd: ROOT })
    .toString('utf8')
    .split('\0')
    .filter(Boolean)
    .filter((f) => !/^(node_modules|dist|\.git)\//.test(f))
  return [...new Set([...trackedFiles(), ...untracked])]
}

describe('scanText (unit)', () => {
  const none = new Set<string>()
  it('accepts fake names, placeholders and short ids', () => {
    const t = 'https://www.chess.com/member/test_user_white api.chess.com/pub/player/<username>/games chess.com/game/live/1001'
    expect(scanText('docs/x.md', t, none)).toEqual([])
  })
  it('flags a realistic account name', () => {
    const f = scanText('docs/x.md', 'see chess.com/member/magnus_example_real', none)
    expect(f).toEqual([{ file: 'docs/x.md', kind: 'name', value: 'magnus_example_real' }])
  })
  it('flags a realistic api player url', () => {
    expect(scanText('a.ts', 'api.chess.com/pub/player/RealPerson99/games/2025/01', none)).toHaveLength(1)
  })
  it('flags a real-looking game id outside fixtures and accepts it inside', () => {
    const t = 'https://www.chess.com/game/live/123456789012'
    expect(scanText('docs/x.md', t, none)).toHaveLength(1)
    expect(scanText('src/import/fixtures/a.json', t, none)).toEqual([])
    expect(scanText('docs/x.md', t, new Set(['123456789012']))).toEqual([])
  })
  it('flags PGN player tags with real-looking names, plain and JSON-escaped', () => {
    expect(scanText('a.pgn', '[White "SomeRealPlayer"]', none)).toHaveLength(1)
    expect(scanText('a.json', '[Black \\"SomeRealPlayer\\"]', none)).toHaveLength(1)
    expect(scanText('a.pgn', '[White "test_user_white"]', none)).toEqual([])
  })
})

describe('repository privacy guard', () => {
  it('contains no real-looking Chess.com account or game reference', () => {
    const files = candidateFiles().filter((f) => !SKIP.has(f))
    const fixtureIds = new Set<string>()
    for (const f of files) {
      if (!FIXTURE_DIRS.some((d) => f.startsWith(d))) continue
      const buf = readFileSync(join(ROOT, f))
      if (!isText(buf)) continue
      for (const m of buf.toString('utf8').matchAll(ID_PATTERN)) fixtureIds.add(m[1])
    }
    const findings: Finding[] = []
    for (const f of files) {
      // file names (e.g. docs/screenshots) are scanned as text too
      findings.push(...scanText(f, f, fixtureIds))
      let buf: Buffer
      try {
        buf = readFileSync(join(ROOT, f))
      } catch {
        continue // deleted but still listed
      }
      if (!isText(buf)) continue
      findings.push(...scanText(f, buf.toString('utf8'), fixtureIds))
    }
    expect(findings).toEqual([])
  })

  it('scans docs/*.md and src/import/fixtures', () => {
    const files = candidateFiles()
    expect(files.some((f) => /^docs\/[^/]+\.md$/.test(f))).toBe(true)
    expect(files.some((f) => f.startsWith('src/import/fixtures/'))).toBe(true)
    expect(files.some((f) => f.includes('node_modules/') || f.startsWith('dist/') || f.startsWith('.git/'))).toBe(false)
  })
})
