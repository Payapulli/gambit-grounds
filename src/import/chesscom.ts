/**
 * Chess.com public API import (T-502, D49). Runs in the browser, no login or key.
 * Only derived per-game summaries leave this module (no PGN, no opponent name).
 * Network access is injected (`fetch`, `sleep`, `now`) so unit tests never touch the network.
 */
import { Chess } from 'chess.js'
import type { ProgressStore } from '../progress'
import { GAME_URL_PREFIX, MAX_SAN_PLIES, TIME_CLASSES } from '../progress/types'
import type { GameResult, GameSummary, TimeClass } from '../progress/types'

export const API_BASE = 'https://api.chess.com/pub/player'
export const REQUEST_DELAY_MS = 300
export const DEFAULT_WINDOW_MONTHS = 6
export const MAX_IMPORT_GAMES = 1500

export type ImportErrorKind = 'unknown-user' | 'rate-limit' | 'network' | 'invalid-username' | 'bad-response'

/** Base class of every error importGames throws; `kind` lets the UI choose its wording. */
export class ImportError extends Error {
  readonly kind: ImportErrorKind
  /** True when trying again later can help (the caller decides when; there is no automatic retry). */
  readonly retryable: boolean
  constructor(kind: ImportErrorKind, message: string, retryable: boolean) {
    super(message)
    this.name = 'ImportError'
    this.kind = kind
    this.retryable = retryable
  }
}

export class InvalidUsernameError extends ImportError {
  constructor() {
    super('invalid-username', 'Chess.com usernames use only letters, digits, underscores and hyphens.', false)
    this.name = 'InvalidUsernameError'
  }
}

export class UnknownUserError extends ImportError {
  constructor(username: string) {
    super('unknown-user', `Chess.com has no player called "${username}". Check the spelling and try again.`, false)
    this.name = 'UnknownUserError'
  }
}

export class RateLimitError extends ImportError {
  constructor() {
    super('rate-limit', 'Chess.com asked us to slow down (too many requests). Wait a minute, then try again.', true)
    this.name = 'RateLimitError'
  }
}

export class NetworkError extends ImportError {
  constructor() {
    super('network', 'Could not reach Chess.com. Check your internet connection and try again.', true)
    this.name = 'NetworkError'
  }
}

export class BadResponseError extends ImportError {
  constructor(status?: number) {
    super(
      'bad-response',
      status === undefined
        ? 'Chess.com sent data in an unexpected format.'
        : `Chess.com answered with an unexpected error (HTTP ${status}).`,
      status === undefined ? false : status >= 500,
    )
    this.name = 'BadResponseError'
  }
}

export type FetchLike = (url: string) => Promise<Response>

export interface ImportProgress {
  archivesDone: number
  archivesTotal: number
  gamesParsed: number
}

export interface ImportOptions {
  username: string
  fetch: FetchLike
  sleep: (ms: number) => Promise<void>
  /** Current time in epoch milliseconds. */
  now: () => number
  store: ProgressStore
  /** Months per window (default 6). */
  window?: number
  /** Months already covered by earlier windows (default 0); loadOlder sets it. */
  skipMonths?: number
  /** Game cap for this import (default 1500). */
  maxGames?: number
  onProgress?: (p: ImportProgress) => void
}

export interface ImportResult {
  /** Newly stored games. */
  added: number
  /** Parsed games already in the store (same url). */
  duplicate: number
  skippedVariant: number
  skippedUnparsable: number
  archivesDone: number
  archivesTotal: number
  gamesParsed: number
  /** True when the game cap stopped the import early. */
  capped: boolean
  /** True when older archives exist beyond this window. */
  hasOlder: boolean
  /** Pass as skipMonths to continue with the next older window. */
  nextSkipMonths: number
}

export function validateUsername(raw: string): string {
  const name = raw.trim()
  if (!/^[A-Za-z0-9_-]{1,50}$/.test(name)) throw new InvalidUsernameError()
  return name
}

const WIN_CODES = new Set(['win'])
const DRAW_CODES = new Set(['agreed', 'stalemate', 'repetition', 'insufficient', 'timevsinsufficient', '50move'])
const LOSS_CODES = new Set(['resigned', 'timeout', 'abandoned', 'checkmated', 'lose', 'kingofthehill', 'threecheck', 'bughousepartnerlose'])

/** Maps a Chess.com result code of the user's side to win/draw/loss, or null when unknown. */
export function mapResult(code: unknown): GameResult | null {
  if (typeof code !== 'string') return null
  if (WIN_CODES.has(code)) return 'win'
  if (DRAW_CODES.has(code)) return 'draw'
  if (LOSS_CODES.has(code)) return 'loss'
  return null
}

export type ParseOutcome = { kind: 'game'; game: GameSummary } | { kind: 'variant' } | { kind: 'unparsable' }

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isoDay(epochSeconds: number): string {
  return new Date(epochSeconds * 1000).toISOString().slice(0, 10)
}

/** Parses one game object of a monthly archive for `username` (case-insensitive). */
export function parseGame(raw: unknown, username: string): ParseOutcome {
  if (!isRecord(raw)) return { kind: 'unparsable' }
  if (raw.rules !== 'chess') return { kind: 'variant' }
  const white = raw.white
  const black = raw.black
  if (!isRecord(white) || !isRecord(black)) return { kind: 'unparsable' }
  const me = username.toLowerCase()
  let userColor: 'white' | 'black'
  if (typeof white.username === 'string' && white.username.toLowerCase() === me) userColor = 'white'
  else if (typeof black.username === 'string' && black.username.toLowerCase() === me) userColor = 'black'
  else return { kind: 'unparsable' }
  const mine = userColor === 'white' ? white : black
  const theirs = userColor === 'white' ? black : white
  const result = mapResult(mine.result)
  const url = raw.url
  const pgn = raw.pgn
  const timeClass = raw.time_class
  const endTime = raw.end_time
  if (
    result === null ||
    typeof url !== 'string' ||
    !url.startsWith(GAME_URL_PREFIX) ||
    typeof pgn !== 'string' ||
    typeof timeClass !== 'string' ||
    !(TIME_CLASSES as readonly string[]).includes(timeClass) ||
    typeof endTime !== 'number' ||
    !Number.isFinite(endTime)
  ) {
    return { kind: 'unparsable' }
  }
  let sanPlies: string[]
  try {
    const chess = new Chess()
    chess.loadPgn(pgn)
    sanPlies = chess.history().slice(0, MAX_SAN_PLIES)
  } catch {
    return { kind: 'unparsable' }
  }
  if (sanPlies.length === 0) return { kind: 'unparsable' }
  const rating = theirs.rating
  return {
    kind: 'game',
    game: {
      url,
      userColor,
      result,
      timeClass: timeClass as TimeClass,
      date: isoDay(endTime),
      opponentRating: typeof rating === 'number' && Number.isFinite(rating) && rating >= 0 ? rating : null,
      sanPlies,
    },
  }
}

async function getJson(fetchFn: FetchLike, url: string, username: string): Promise<unknown> {
  let res: Response
  try {
    res = await fetchFn(url)
  } catch {
    throw new NetworkError()
  }
  if (res.status === 404) throw new UnknownUserError(username)
  if (res.status === 429) throw new RateLimitError()
  if (!res.ok) throw new BadResponseError(res.status)
  try {
    return await res.json()
  } catch {
    throw new BadResponseError()
  }
}

/** Month index (year * 12 + month0) of an archive url ending in /YYYY/MM, or null. */
function archiveMonth(url: string): number | null {
  const m = /\/(\d{4})\/(\d{2})\/?$/.exec(url)
  if (!m) return null
  const month = Number(m[2])
  if (month < 1 || month > 12) return null
  return Number(m[1]) * 12 + (month - 1)
}

/**
 * Imports one window of months, newest archive first, one request at a time with a delay
 * between requests. Merges into the store only at the end, so a failed import changes nothing.
 */
export async function importGames(opts: ImportOptions): Promise<ImportResult> {
  const username = validateUsername(opts.username)
  const windowMonths = opts.window ?? DEFAULT_WINDOW_MONTHS
  const skip = opts.skipMonths ?? 0
  const cap = opts.maxGames ?? MAX_IMPORT_GAMES
  const nowDate = new Date(opts.now())
  const currentMonth = nowDate.getUTCFullYear() * 12 + nowDate.getUTCMonth()
  const newest = currentMonth - skip
  const oldest = newest - windowMonths + 1

  const listUrl = `${API_BASE}/${username.toLowerCase()}/games/archives`
  const list = await getJson(opts.fetch, listUrl, username)
  if (!isRecord(list) || !Array.isArray(list.archives)) throw new BadResponseError()
  const dated: { url: string; month: number }[] = []
  for (const u of list.archives) {
    if (typeof u !== 'string') continue
    const month = archiveMonth(u)
    if (month !== null) dated.push({ url: u, month })
  }
  dated.sort((a, b) => b.month - a.month)
  const chosen = dated.filter((a) => a.month <= newest && a.month >= oldest)
  const hasOlder = dated.some((a) => a.month < oldest)

  const batch: GameSummary[] = []
  const seen = new Set<string>()
  let skippedVariant = 0
  let skippedUnparsable = 0
  let archivesDone = 0
  let capped = false
  const report = (): void => {
    opts.onProgress?.({ archivesDone, archivesTotal: chosen.length, gamesParsed: batch.length })
  }
  report()
  for (const archive of chosen) {
    await opts.sleep(REQUEST_DELAY_MS)
    const body = await getJson(opts.fetch, archive.url, username)
    if (!isRecord(body) || !Array.isArray(body.games)) throw new BadResponseError()
    // Newest game first inside a month, so the cap keeps the most recent games.
    for (const raw of [...body.games].reverse()) {
      if (batch.length >= cap) {
        capped = true
        break
      }
      const outcome = parseGame(raw, username)
      if (outcome.kind === 'variant') skippedVariant++
      else if (outcome.kind === 'unparsable') skippedUnparsable++
      else if (!seen.has(outcome.game.url)) {
        seen.add(outcome.game.url)
        batch.push(outcome.game)
      }
    }
    archivesDone++
    report()
    if (capped) break
  }

  const { added, duplicate } = opts.store.mergeImportedGames(username, batch, new Date(opts.now()).toISOString())
  return {
    added,
    duplicate,
    skippedVariant,
    skippedUnparsable,
    archivesDone,
    archivesTotal: chosen.length,
    gamesParsed: batch.length,
    capped,
    hasOlder,
    nextSkipMonths: skip + windowMonths,
  }
}

/** Continues with the next older window after `previous`. */
export function loadOlder(opts: ImportOptions, previous: Pick<ImportResult, 'nextSkipMonths'>): Promise<ImportResult> {
  return importGames({ ...opts, skipMonths: previous.nextSkipMonths })
}
