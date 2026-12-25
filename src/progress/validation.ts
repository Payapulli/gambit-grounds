import {
  ATTEMPT_RESULTS,
  CURRENT_SCHEMA_VERSION,
  MAX_BOX,
  MIN_BOX,
  MIN_RATING,
  type Attempt,
  type DailySession,
  type ItemState,
  type ProgressDocument,
  type RatingState,
  type StreakState,
} from './types'

export type ValidationResult = { ok: true; doc: ProgressDocument } | { ok: false; error: string }

class Invalid extends Error {}

const fail = (path: string, what: string): never => {
  throw new Invalid(`${path}: ${what}`)
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function obj(v: unknown, path: string): Record<string, unknown> {
  if (!isObject(v)) fail(path, 'expected an object')
  return v as Record<string, unknown>
}

function field(o: Record<string, unknown>, key: string, path: string): unknown {
  if (!(key in o) || o[key] === undefined) fail(`${path}.${key}`, 'missing')
  return o[key]
}

function str(v: unknown, path: string): string {
  if (typeof v !== 'string') fail(path, 'expected a string')
  return v as string
}

function int(v: unknown, path: string, min: number, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof v !== 'number' || !Number.isInteger(v)) fail(path, 'expected an integer')
  const n = v as number
  if (n < min || n > max) {
    fail(path, `out of range (${min}..${max === Number.MAX_SAFE_INTEGER ? 'any' : max}), got ${n}`)
  }
  return n
}

function bool(v: unknown, path: string): boolean {
  if (typeof v !== 'boolean') fail(path, 'expected true or false')
  return v as boolean
}

function arr(v: unknown, path: string): unknown[] {
  if (!Array.isArray(v)) fail(path, 'expected an array')
  return v as unknown[]
}

function strArr(v: unknown, path: string): string[] {
  return arr(v, path).map((x, i) => str(x, `${path}[${i}]`))
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function date(v: unknown, path: string): string {
  const s = str(v, path)
  const d = new Date(`${s}T00:00:00Z`)
  if (!DATE_RE.test(s) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) {
    fail(path, 'expected a date YYYY-MM-DD')
  }
  return s
}

function attempt(v: unknown, path: string): Attempt {
  const o = obj(v, path)
  const result = str(field(o, 'result', path), `${path}.result`)
  if (!(ATTEMPT_RESULTS as readonly string[]).includes(result)) {
    fail(`${path}.result`, 'expected correct, playable or mistake')
  }
  const ts = field(o, 'timestamp', path)
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts < 0) {
    fail(`${path}.timestamp`, 'expected a non-negative number')
  }
  return {
    openingId: str(field(o, 'openingId', path), `${path}.openingId`),
    itemKey: str(field(o, 'itemKey', path), `${path}.itemKey`),
    movePlayed: str(field(o, 'movePlayed', path), `${path}.movePlayed`),
    expected: strArr(field(o, 'expected', path), `${path}.expected`),
    result: result as Attempt['result'],
    timestamp: ts as number,
  }
}

function itemState(v: unknown, path: string): ItemState {
  const o = obj(v, path)
  return {
    box: int(field(o, 'box', path), `${path}.box`, MIN_BOX, MAX_BOX),
    lastSeen: date(field(o, 'lastSeen', path), `${path}.lastSeen`),
    nextDue: date(field(o, 'nextDue', path), `${path}.nextDue`),
  }
}

function ratingState(v: unknown, path: string): RatingState {
  const o = obj(v, path)
  const rating = field(o, 'rating', path)
  if (typeof rating !== 'number' || !Number.isFinite(rating)) fail(`${path}.rating`, 'expected a number')
  if ((rating as number) < MIN_RATING) fail(`${path}.rating`, `out of range (>= ${MIN_RATING}), got ${rating}`)
  return { rating: rating as number, attempted: int(field(o, 'attempted', path), `${path}.attempted`, 0) }
}

function session(v: unknown, path: string): DailySession {
  const o = obj(v, path)
  const pathsRaw = obj(field(o, 'paths', path), `${path}.paths`)
  const paths: Record<string, string[]> = {}
  for (const [k, p] of Object.entries(pathsRaw)) paths[k] = strArr(p, `${path}.paths.${k}`)
  return {
    date: date(field(o, 'date', path), `${path}.date`),
    openings: strArr(field(o, 'openings', path), `${path}.openings`),
    paths,
    attemptCounter: int(field(o, 'attemptCounter', path), `${path}.attemptCounter`, 0),
    completedOpenings: strArr(field(o, 'completedOpenings', path), `${path}.completedOpenings`),
    completed: bool(field(o, 'completed', path), `${path}.completed`),
  }
}

function streak(v: unknown, path: string): StreakState {
  const o = obj(v, path)
  const last = field(o, 'lastCompletedDate', path)
  return {
    current: int(field(o, 'current', path), `${path}.current`, 0),
    longest: int(field(o, 'longest', path), `${path}.longest`, 0),
    lastCompletedDate: last === null ? null : date(last, `${path}.lastCompletedDate`),
  }
}

/** Validates an already-parsed value as a current-version document; returns a clean copy. */
export function validateDocument(value: unknown): ValidationResult {
  try {
    const o = obj(value, 'document')
    const version = field(o, 'schemaVersion', 'document')
    if (version !== CURRENT_SCHEMA_VERSION) {
      fail('document.schemaVersion', `unsupported version ${JSON.stringify(version)} (expected ${CURRENT_SCHEMA_VERSION})`)
    }
    const items: ProgressDocument['items'] = {}
    for (const [oid, byKey] of Object.entries(obj(field(o, 'items', 'document'), 'document.items'))) {
      items[oid] = {}
      for (const [key, s] of Object.entries(obj(byKey, `document.items.${oid}`))) {
        items[oid][key] = itemState(s, `document.items.${oid}[${key}]`)
      }
    }
    const ratingsRaw = obj(field(o, 'ratings', 'document'), 'document.ratings')
    const openings: Record<string, RatingState> = {}
    const openingsRaw = obj(field(ratingsRaw, 'openings', 'document.ratings'), 'document.ratings.openings')
    for (const [oid, r] of Object.entries(openingsRaw)) {
      openings[oid] = ratingState(r, `document.ratings.openings.${oid}`)
    }
    const sessionRaw = field(o, 'session', 'document')
    return {
      ok: true,
      doc: {
        schemaVersion: CURRENT_SCHEMA_VERSION,
        attempts: arr(field(o, 'attempts', 'document'), 'document.attempts').map((a, i) =>
          attempt(a, `document.attempts[${i}]`),
        ),
        items,
        ratings: {
          overall: ratingState(field(ratingsRaw, 'overall', 'document.ratings'), 'document.ratings.overall'),
          openings,
        },
        session: sessionRaw === null ? null : session(sessionRaw, 'document.session'),
        streak: streak(field(o, 'streak', 'document'), 'document.streak'),
      },
    }
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, error: e.message }
    throw e
  }
}
