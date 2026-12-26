import { describe, expect, it } from 'vitest'
import { InMemoryProgressStore } from '../progress'
import archive from './fixtures/archive-2025-01.json'
import archivesList from './fixtures/archives-list.json'
import {
  BadResponseError,
  importGames,
  InvalidUsernameError,
  loadOlder,
  mapResult,
  NetworkError,
  parseGame,
  RateLimitError,
  UnknownUserError,
  validateUsername,
  type FetchLike,
  type ImportOptions,
  type ImportProgress,
} from './chesscom'

const NOW = Date.UTC(2025, 2, 15)
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

interface Mock {
  fetch: FetchLike
  urls: string[]
  sleeps: number[]
}

/** Mock network: the archives list, the January fixture for 2025/01, empty months elsewhere. */
function mock(override?: (url: string) => Response | Promise<Response> | undefined, perMonth?: Record<string, unknown>): Mock {
  const urls: string[] = []
  const sleeps: number[] = []
  const fetchFn: FetchLike = async (url) => {
    urls.push(url)
    const o = override?.(url)
    if (o) return o
    if (url.endsWith('/games/archives')) return json(archivesList)
    if (perMonth && url in perMonth) return json(perMonth[url])
    if (url.endsWith('/2025/01')) return json(archive)
    return json({ games: [] })
  }
  return { fetch: fetchFn, urls, sleeps }
}

function opts(m: Mock, store = new InMemoryProgressStore(), extra: Partial<ImportOptions> = {}): ImportOptions {
  return {
    username: 'Test_User_White',
    fetch: m.fetch,
    sleep: async (ms) => {
      m.sleeps.push(ms)
    },
    now: () => NOW,
    store,
    ...extra,
  }
}

describe('username validation', () => {
  it('accepts letters, digits, underscore and hyphen', () => {
    expect(validateUsername(' Test-User_1 ')).toBe('Test-User_1')
  })
  it.each(['', 'a b', 'a/b', 'a.b', '../x', 'né', 'a?b=1'])('rejects %j', (bad) => {
    expect(() => validateUsername(bad)).toThrow(InvalidUsernameError)
  })
  it('does not call the network for an invalid name', async () => {
    const m = mock()
    await expect(importGames(opts(m, undefined, { username: 'bad name' }))).rejects.toBeInstanceOf(InvalidUsernameError)
    expect(m.urls).toEqual([])
  })
})

describe('requests, window and delay', () => {
  it('lower-cases the name, goes newest first, sequentially, with a 300 ms delay, default 6 months', async () => {
    const m = mock()
    const r = await importGames(opts(m))
    expect(m.urls[0]).toBe('https://api.chess.com/pub/player/test_user_white/games/archives')
    expect(m.urls.slice(1).map((u) => u.slice(-7))).toEqual(['2025/03', '2025/02', '2025/01', '2024/12', '2024/11', '2024/10'])
    expect(m.sleeps).toEqual([300, 300, 300, 300, 300, 300])
    expect(r.archivesTotal).toBe(6)
    expect(r.archivesDone).toBe(6)
    expect(r.hasOlder).toBe(true)
  })

  it('requests one archive at a time', async () => {
    let inFlight = 0
    let maxInFlight = 0
    const m = mock((url) => {
      if (url.endsWith('/games/archives')) return undefined
      return undefined
    })
    const inner = m.fetch
    m.fetch = async (url) => {
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      await Promise.resolve()
      const r = await inner(url)
      inFlight--
      return r
    }
    await importGames(opts(m))
    expect(maxInFlight).toBe(1)
  })

  it('loadOlder continues with the next 6 months', async () => {
    const m = mock()
    const store = new InMemoryProgressStore()
    const first = await importGames(opts(m, store))
    m.urls.length = 0
    const second = await loadOlder(opts(m, store), first)
    expect(m.urls.slice(1).map((u) => u.slice(-7))).toEqual(['2024/09', '2024/08'])
    expect(second.archivesTotal).toBe(2)
    expect(second.hasOlder).toBe(false)
    expect(second.nextSkipMonths).toBe(12)
  })

  it('honours a custom window', async () => {
    const m = mock()
    const r = await importGames(opts(m, undefined, { window: 2 }))
    expect(r.archivesTotal).toBe(2)
  })
})

describe('progress', () => {
  it('reports archives done / total and games parsed', async () => {
    const m = mock()
    const seen: ImportProgress[] = []
    await importGames(opts(m, undefined, { onProgress: (p) => seen.push({ ...p }) }))
    expect(seen[0]).toEqual({ archivesDone: 0, archivesTotal: 6, gamesParsed: 0 })
    expect(seen.at(-1)).toEqual({ archivesDone: 6, archivesTotal: 6, gamesParsed: 5 })
    expect(seen.map((p) => p.archivesDone)).toEqual([0, 1, 2, 3, 4, 5, 6])
  })
})

describe('1500 game cap', () => {
  const game = (n: number): unknown => ({
    ...archive.games[0],
    url: `https://www.chess.com/game/live/9${String(n).padStart(5, '0')}`,
  })
  it('stops at the cap and keeps the newest games', async () => {
    const many = Array.from({ length: 1600 }, (_, i) => game(i))
    const m = mock(undefined, { 'https://api.chess.com/pub/player/test_user_white/games/2025/03': { games: many } })
    const store = new InMemoryProgressStore()
    const r = await importGames(opts(m, store))
    expect(r.gamesParsed).toBe(1500)
    expect(r.added).toBe(1500)
    expect(r.capped).toBe(true)
    // The newest 1500 of the month are the last 1500 in archive order.
    const urls = new Set(store.getImportedGames().games.map((g) => g.url))
    expect(urls.has('https://www.chess.com/game/live/901599')).toBe(true)
    expect(urls.has('https://www.chess.com/game/live/900000')).toBe(false)
    // Older archives are not requested once capped.
    expect(m.urls.length).toBe(2)
  })
})

describe('typed errors', () => {
  it('404 on the archive list is an unknown user', async () => {
    const m = mock(() => json({}, 404))
    const err = await importGames(opts(m)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(UnknownUserError)
    expect((err as UnknownUserError).message).toMatch(/no player called/)
    expect((err as UnknownUserError).retryable).toBe(false)
  })

  it('429 is a retryable rate-limit error and is not retried automatically', async () => {
    const m = mock(() => json({}, 429))
    const err = await importGames(opts(m)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RateLimitError)
    expect((err as RateLimitError).retryable).toBe(true)
    expect((err as RateLimitError).message).toMatch(/try again/)
    expect(m.urls.length).toBe(1)
    expect(m.sleeps).toEqual([])
  })

  it('429 on a monthly archive stops the import and stores nothing', async () => {
    const m = mock((url) => (url.endsWith('/2025/02') ? json({}, 429) : undefined))
    const store = new InMemoryProgressStore()
    await expect(importGames(opts(m, store))).rejects.toBeInstanceOf(RateLimitError)
    expect(m.urls.length).toBe(3)
    expect(store.getImportedGames().games).toEqual([])
    // The caller may retry explicitly.
    const retry = mock()
    const r = await importGames(opts(retry, store))
    expect(r.added).toBe(5)
  })

  it('a failing fetch is a network error', async () => {
    const m = mock(() => {
      throw new TypeError('Failed to fetch')
    })
    const err = await importGames(opts(m)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(NetworkError)
    expect((err as NetworkError).message).toMatch(/internet connection/)
  })

  it('other statuses and non-JSON bodies are bad-response errors', async () => {
    await expect(importGames(opts(mock(() => json({}, 500))))).rejects.toBeInstanceOf(BadResponseError)
    await expect(importGames(opts(mock(() => new Response('<html>', { status: 200 }))))).rejects.toBeInstanceOf(BadResponseError)
    await expect(importGames(opts(mock(() => json({ nope: 1 }))))).rejects.toBeInstanceOf(BadResponseError)
  })
})

describe('parsing', () => {
  const byUrl = (n: number) => archive.games.find((g) => g.url.endsWith(`/${n}`))
  const user = 'test_user_white'

  it('standard win as White: colour, result, time class, date, opponent rating, 24 plies of SAN', () => {
    const o = parseGame(byUrl(1001), user)
    expect(o.kind).toBe('game')
    if (o.kind !== 'game') return
    expect(o.game).toMatchObject({
      url: 'https://www.chess.com/game/live/1001',
      userColor: 'white',
      result: 'win',
      timeClass: 'blitz',
      date: '2025-01-05',
      opponentRating: 1600,
    })
    expect(o.game.sanPlies).toHaveLength(24)
    expect(o.game.sanPlies.slice(0, 6)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'])
  })

  it('resigned is a loss', () => {
    const o = parseGame(byUrl(1002), user)
    expect(o.kind === 'game' && o.game.result).toBe('loss')
    expect(o.kind === 'game' && o.game.sanPlies).toEqual(['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6'])
  })

  it('agreed draw is a draw with rapid time class', () => {
    const o = parseGame(byUrl(1003), user)
    expect(o.kind === 'game' && [o.game.result, o.game.timeClass]).toEqual(['draw', 'rapid'])
  })

  it('opponent abandoned is a win', () => {
    const o = parseGame(byUrl(1004), user)
    expect(o.kind === 'game' && [o.game.result, o.game.timeClass]).toEqual(['win', 'bullet'])
  })

  it('the user abandoning is a loss', () => {
    const g = { ...archive.games[0], white: { ...archive.games[0].white, result: 'abandoned' } }
    const o = parseGame(g, user)
    expect(o.kind === 'game' && o.game.result).toBe('loss')
  })

  it('matches the username case-insensitively and finds Black', () => {
    const o = parseGame(byUrl(1007), user)
    expect(o.kind === 'game' && [o.game.userColor, o.game.result, o.game.opponentRating]).toEqual(['black', 'win', 1700])
  })

  it('skips variants and malformed PGN, and games of other players', () => {
    expect(parseGame(byUrl(1005), user)).toEqual({ kind: 'variant' })
    expect(parseGame(byUrl(1006), user)).toEqual({ kind: 'unparsable' })
    expect(parseGame(byUrl(1001), 'someone_else')).toEqual({ kind: 'unparsable' })
    expect(parseGame(null, user)).toEqual({ kind: 'unparsable' })
    expect(parseGame({ ...archive.games[0], time_class: 'weird' }, user)).toEqual({ kind: 'unparsable' })
    expect(parseGame({ ...archive.games[0], url: 'http://evil.example/1' }, user)).toEqual({ kind: 'unparsable' })
  })

  it('maps every Chess.com result code', () => {
    for (const c of ['resigned', 'timeout', 'abandoned', 'checkmated', 'lose']) expect(mapResult(c), c).toBe('loss')
    for (const c of ['agreed', 'stalemate', 'repetition', 'insufficient', 'timevsinsufficient', '50move']) {
      expect(mapResult(c), c).toBe('draw')
    }
    expect(mapResult('win')).toBe('win')
    expect(mapResult('mystery')).toBeNull()
    expect(mapResult(undefined)).toBeNull()
  })

  it('counts skipped variants and unparsable games separately in an import', async () => {
    const r = await importGames(opts(mock()))
    expect(r).toMatchObject({ added: 5, duplicate: 0, skippedVariant: 1, skippedUnparsable: 1, gamesParsed: 5 })
  })

  it('stores only derived fields: no PGN and no opponent name', async () => {
    const store = new InMemoryProgressStore()
    await importGames(opts(mock(), store))
    const text = JSON.stringify(store.getImportedGames())
    expect(text).not.toMatch(/other_player|test_user_black|\[Event/)
    expect(Object.keys(store.getImportedGames().games[0]).sort()).toEqual(
      ['date', 'opponentRating', 'result', 'sanPlies', 'timeClass', 'url', 'userColor'],
    )
  })
})

describe('store merge', () => {
  it('saves username and lastImport', async () => {
    const store = new InMemoryProgressStore()
    await importGames(opts(mock(), store))
    const doc = store.getImportedGames()
    expect(doc.username).toBe('Test_User_White')
    expect(doc.lastImport).toBe(new Date(NOW).toISOString())
    expect(doc.games).toHaveLength(5)
  })

  it('importing the same archive twice adds zero games the second time', async () => {
    const store = new InMemoryProgressStore()
    const first = await importGames(opts(mock(), store))
    const second = await importGames(opts(mock(), store))
    expect(first.added).toBe(5)
    expect(second.added).toBe(0)
    expect(second.duplicate).toBe(5)
    expect(store.getImportedGames().games).toHaveLength(5)
  })
})
