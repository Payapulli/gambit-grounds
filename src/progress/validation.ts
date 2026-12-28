import {
  ATTEMPT_RESULTS,
  CURRENT_SCHEMA_VERSION,
  DEFAULT_UNUSUAL_SETTING,
  UNUSUAL_SETTINGS,
  GAME_RESULTS,
  GAME_URL_PREFIX,
  MAX_SAN_PLIES,
  MAX_DEVIATION_LOSS_CP,
  TIME_CLASSES,
  MAX_BOX,
  MAX_TARGET_LENGTH,
  MIN_BOX,
  MAX_PINNED_PLIES,
  MIN_RATING,
  MIN_TARGET_LENGTH,
  type Attempt,
  type DailySession,
  type DeviationLoss,
  type DrillMoveRecord,
  type DrillProgress,
  type DrillProgressMove,
  type DrillRecord,
  type GameSummary,
  type ImportedGames,
  type ItemState,
  type ProgressDocument,
  type ProgressSettings,
  type UnusualSetting,
  type RatingState,
  type SessionPlan,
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

function sessionPlan(v: unknown, path: string): SessionPlan {
  const o = obj(v, path)
  const targetLength = int(field(o, 'targetLength', path), `${path}.targetLength`, MIN_TARGET_LENGTH, MAX_TARGET_LENGTH)
  const itemKeys = strArr(field(o, 'itemKeys', path), `${path}.itemKeys`)
  if (itemKeys.length > targetLength) fail(`${path}.itemKeys`, `more items (${itemKeys.length}) than the target length ${targetLength}`)
  const plan: SessionPlan = { targetLength, moves: strArr(field(o, 'moves', path), `${path}.moves`), itemKeys }
  // Optional (T-662): kept only when present, so older documents stay byte-identical.
  if (o.unusual !== undefined) {
    const u = obj(o.unusual, `${path}.unusual`)
    plan.unusual = { from: str(field(u, 'from', `${path}.unusual`), `${path}.unusual.from`), san: str(field(u, 'san', `${path}.unusual`), `${path}.unusual.san`) }
  }
  return plan
}

function settings(v: unknown, path: string): ProgressSettings {
  const o = obj(v, path)
  const u = o.unusualReplies === undefined ? DEFAULT_UNUSUAL_SETTING : str(o.unusualReplies, `${path}.unusualReplies`)
  if (!(UNUSUAL_SETTINGS as readonly string[]).includes(u)) fail(`${path}.unusualReplies`, 'expected off, sometimes or often')
  return { unusualReplies: u as UnusualSetting }
}

function num(v: unknown, path: string, min = -Infinity): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(path, 'expected a number')
  if ((v as number) < min) fail(path, `out of range (>= ${min}), got ${v}`)
  return v as number
}

function result(v: unknown, path: string): Attempt['result'] {
  const r = str(v, path)
  if (!(ATTEMPT_RESULTS as readonly string[]).includes(r)) fail(path, 'expected correct, playable or mistake')
  return r as Attempt['result']
}

function drillMove(v: unknown, path: string): DrillMoveRecord {
  const o = obj(v, path)
  return {
    itemKey: str(field(o, 'itemKey', path), `${path}.itemKey`),
    movePlayed: str(field(o, 'movePlayed', path), `${path}.movePlayed`),
    expected: strArr(field(o, 'expected', path), `${path}.expected`),
    result: result(field(o, 'result', path), `${path}.result`),
    difficulty: num(field(o, 'difficulty', path), `${path}.difficulty`),
  }
}

function drillRecord(v: unknown, path: string, openings: readonly string[]): DrillRecord {
  const o = obj(v, path)
  const openingId = str(field(o, 'openingId', path), `${path}.openingId`)
  if (!openings.includes(openingId)) fail(`${path}.openingId`, `${openingId} is not an opening of the session`)
  return {
    openingId,
    attempt: int(field(o, 'attempt', path), `${path}.attempt`, 0),
    line: strArr(field(o, 'line', path), `${path}.line`),
    moves: arr(field(o, 'moves', path), `${path}.moves`).map((m, i) => drillMove(m, `${path}.moves[${i}]`)),
    ratingBefore: num(field(o, 'ratingBefore', path), `${path}.ratingBefore`, MIN_RATING),
    ratingAfter: num(field(o, 'ratingAfter', path), `${path}.ratingAfter`, MIN_RATING),
    finishedAt: num(field(o, 'finishedAt', path), `${path}.finishedAt`, 0),
  }
}

/** Every key of a per-opening map (plans, attemptCounters) must be an opening of the session. */
function checkSessionKeys(keys: readonly string[], openings: readonly string[], path: string): void {
  for (const k of keys) if (!openings.includes(k)) fail(`${path}.${k}`, 'not an opening of the session')
}

function session(v: unknown, path: string): DailySession {
  const o = obj(v, path)
  const openings = strArr(field(o, 'openings', path), `${path}.openings`)
  const plansRaw = obj(field(o, 'plans', path), `${path}.plans`)
  checkSessionKeys(Object.keys(plansRaw), openings, `${path}.plans`)
  const plans: Record<string, SessionPlan> = {}
  for (const [k, p] of Object.entries(plansRaw)) plans[k] = sessionPlan(p, `${path}.plans.${k}`)
  for (const id of openings) if (!(id in plans)) fail(`${path}.plans.${id}`, 'missing (every session opening needs a plan)')
  const countersRaw = obj(field(o, 'attemptCounters', path), `${path}.attemptCounters`)
  checkSessionKeys(Object.keys(countersRaw), openings, `${path}.attemptCounters`)
  const attemptCounters: Record<string, number> = {}
  for (const [k, n] of Object.entries(countersRaw)) attemptCounters[k] = int(n, `${path}.attemptCounters.${k}`, 0)
  const completedOpenings = strArr(field(o, 'completedOpenings', path), `${path}.completedOpenings`)
  completedOpenings.forEach((id, i) => {
    if (!openings.includes(id)) fail(`${path}.completedOpenings[${i}]`, `${id} is not an opening of the session`)
  })
  const out: DailySession = {
    date: date(field(o, 'date', path), `${path}.date`),
    openings,
    plans,
    attemptCounters,
    completedOpenings,
    completed: bool(field(o, 'completed', path), `${path}.completed`),
  }
  // Optional fields (T-406): kept only when present, so older documents stay byte-identical.
  if (o.drills !== undefined) {
    out.drills = arr(o.drills, `${path}.drills`).map((d, i) => drillRecord(d, `${path}.drills[${i}]`, openings))
  }
  if (o.overallChange !== undefined) {
    const c = obj(o.overallChange, `${path}.overallChange`)
    out.overallChange = {
      before: num(field(c, 'before', `${path}.overallChange`), `${path}.overallChange.before`, MIN_RATING),
      after: num(field(c, 'after', `${path}.overallChange`), `${path}.overallChange.after`, MIN_RATING),
    }
  }
  if (o.drillProgress !== undefined) {
    const raw = obj(o.drillProgress, `${path}.drillProgress`)
    checkSessionKeys(Object.keys(raw), openings, `${path}.drillProgress`)
    const progress: Record<string, DrillProgress> = {}
    for (const [k, p] of Object.entries(raw)) progress[k] = drillProgress(p, `${path}.drillProgress.${k}`)
    out.drillProgress = progress
  }
  return out
}

const ENGINE_CLASSES: readonly string[] = ['book', 'good', 'inaccuracy', 'mistake', 'blunder']

function drillProgress(v: unknown, path: string): DrillProgress {
  const o = obj(v, path)
  const moves = arr(field(o, 'moves', path), `${path}.moves`).map((m, i): DrillProgressMove => {
    const mp = `${path}.moves[${i}]`
    const mo = obj(m, mp)
    const uci = str(field(mo, 'uci', mp), `${mp}.uci`)
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) fail(`${mp}.uci`, 'expected a UCI move')
    const cls = field(mo, 'engineClass', mp)
    if (cls !== null && !(typeof cls === 'string' && ENGINE_CLASSES.includes(cls))) fail(`${mp}.engineClass`, 'expected a move class or null')
    const tb = mo.takenBack
    if (tb !== undefined && typeof tb !== 'boolean') fail(`${mp}.takenBack`, 'expected a boolean')
    return tb === true ? { uci, engineClass: cls as string | null, takenBack: true } : { uci, engineClass: cls as string | null }
  })
  return { moves }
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

function gameSummary(v: unknown, path: string): GameSummary {
  const o = obj(v, path)
  const url = str(field(o, 'url', path), `${path}.url`)
  if (!url.startsWith(GAME_URL_PREFIX)) fail(`${path}.url`, `expected a url starting with ${GAME_URL_PREFIX}`)
  const userColor = str(field(o, 'userColor', path), `${path}.userColor`)
  if (userColor !== 'white' && userColor !== 'black') fail(`${path}.userColor`, 'expected white or black')
  const res = str(field(o, 'result', path), `${path}.result`)
  if (!(GAME_RESULTS as readonly string[]).includes(res)) fail(`${path}.result`, 'expected win, draw or loss')
  const timeClass = str(field(o, 'timeClass', path), `${path}.timeClass`)
  if (!(TIME_CLASSES as readonly string[]).includes(timeClass)) {
    fail(`${path}.timeClass`, 'expected bullet, blitz, rapid or daily')
  }
  const rating = field(o, 'opponentRating', path)
  const sanPlies = strArr(field(o, 'sanPlies', path), `${path}.sanPlies`)
  if (sanPlies.length > MAX_SAN_PLIES) fail(`${path}.sanPlies`, `too many plies (${sanPlies.length}, max ${MAX_SAN_PLIES})`)
  return {
    url,
    userColor: userColor as GameSummary['userColor'],
    result: res as GameSummary['result'],
    timeClass: timeClass as GameSummary['timeClass'],
    date: date(field(o, 'date', path), `${path}.date`),
    opponentRating: rating === null ? null : num(rating, `${path}.opponentRating`, 0),
    sanPlies,
  }
}

function importedGames(v: unknown, path: string): ImportedGames {
  const o = obj(v, path)
  const lastImport = str(field(o, 'lastImport', path), `${path}.lastImport`)
  if (lastImport !== '' && (!/^\d{4}-\d{2}-\d{2}T/.test(lastImport) || Number.isNaN(Date.parse(lastImport)))) {
    fail(`${path}.lastImport`, 'expected an ISO timestamp')
  }
  return {
    username: str(field(o, 'username', path), `${path}.username`),
    lastImport,
    games: arr(field(o, 'games', path), `${path}.games`).map((g, i) => gameSummary(g, `${path}.games[${i}]`)),
  }
}

/** A deviation-loss cache key: `<position key>|<SAN>` (T-701). */
const DEVIATION_KEY_RE = /^[^|]+ [wb] [^|]+ [^|]+\|[^|\s]+$/

function deviationLosses(v: unknown, path: string): Record<string, DeviationLoss> {
  const out: Record<string, DeviationLoss> = {}
  for (const [key, entry] of Object.entries(obj(v, path))) {
    if (!DEVIATION_KEY_RE.test(key)) fail(`${path}[${key}]`, 'expected a key "<position key>|<move>"')
    const o = obj(entry, `${path}[${key}]`)
    out[key] = { lossCp: int(field(o, 'lossCp', `${path}[${key}]`), `${path}[${key}].lossCp`, 0, MAX_DEVIATION_LOSS_CP) }
  }
  return out
}

function pinnedLines(v: unknown, path: string): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const [id, entry] of Object.entries(obj(v, path))) {
    if (id === '') fail(path, 'expected an opening id')
    const line = strArr(entry, `${path}[${id}]`)
    if (line.length === 0 || line.length > MAX_PINNED_PLIES) fail(`${path}[${id}]`, `expected 1..${MAX_PINNED_PLIES} moves`)
    if (line.some((m) => m === '' || /\s/.test(m))) fail(`${path}[${id}]`, 'expected moves in SAN')
    out[id] = line
  }
  return out
}

/** Validates one pinned line before it is stored; throws an Error with a clear message. */
export function assertPinnedLine(openingId: string, line: unknown): string[] {
  try {
    return pinnedLines({ [openingId]: line }, 'pinnedLine')[openingId]
  } catch (e) {
    if (e instanceof Invalid) throw new Error(e.message)
    throw e
  }
}

/** Validates one deviation-loss entry before it is stored; throws an Error with a clear message. */
export function assertDeviationLoss(key: string, v: unknown): DeviationLoss {
  try {
    return deviationLosses({ [key]: v }, 'deviationLoss')[key]
  } catch (e) {
    if (e instanceof Invalid) throw new Error(e.message)
    throw e
  }
}

/** Validates one game summary (before merging a batch into the store); throws an Error with a clear message. */
export function assertGameSummary(v: unknown, path = 'game'): GameSummary {
  try {
    return gameSummary(v, path)
  } catch (e) {
    if (e instanceof Invalid) throw new Error(e.message)
    throw e
  }
}

const FORBIDDEN_KEYS: readonly string[] = ['__proto__', 'constructor', 'prototype']

/** Rejects prototype-pollution keys anywhere in the value (JSON.parse creates "__proto__" as an own key). */
function checkForbiddenKeys(v: unknown, path: string): void {
  if (Array.isArray(v)) {
    v.forEach((x, i) => checkForbiddenKeys(x, `${path}[${i}]`))
  } else if (isObject(v)) {
    for (const k of Object.keys(v)) {
      if (FORBIDDEN_KEYS.includes(k)) fail(`${path}.${k}`, 'forbidden key')
      checkForbiddenKeys(v[k], `${path}.${k}`)
    }
  }
}

/** Session ids (openings, plans, attemptCounters, completedOpenings) must all be known opening ids. */
function checkKnownOpenings(sessionRaw: unknown, known: readonly string[]): void {
  if (!isObject(sessionRaw)) return
  const check = (id: unknown, path: string) => {
    if (typeof id === 'string' && !known.includes(id)) fail(path, `${id} is not an opening of the repertoire`)
  }
  const list = (v: unknown, path: string) => {
    if (Array.isArray(v)) v.forEach((id, i) => check(id, `${path}[${i}]`))
  }
  list(sessionRaw.openings, 'document.session.openings')
  list(sessionRaw.completedOpenings, 'document.session.completedOpenings')
  for (const name of ['plans', 'attemptCounters', 'drillProgress'] as const) {
    const m = sessionRaw[name]
    if (isObject(m)) for (const id of Object.keys(m)) check(id, `document.session.${name}.${id}`)
  }
}

export interface ValidateOptions {
  /** When given, the session's opening ids must all be among these (used for imports; stored data is not restricted). */
  knownOpeningIds?: readonly string[]
}

/** Validates an already-parsed value as a current-version document; returns a clean copy. */
export function validateDocument(value: unknown, options: ValidateOptions = {}): ValidationResult {
  try {
    checkForbiddenKeys(value, 'document')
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
    if (options.knownOpeningIds) checkKnownOpenings(sessionRaw, options.knownOpeningIds)
    const settingsOut = o.settings === undefined ? {} : { settings: settings(o.settings, 'document.settings') }
    // T-701: optional, kept only when present so older documents stay byte-identical.
    const lossesOut =
      o.deviationLosses === undefined ? {} : { deviationLosses: deviationLosses(o.deviationLosses, 'document.deviationLosses') }
    const pinsOut = o.pinnedLines === undefined ? {} : { pinnedLines: pinnedLines(o.pinnedLines, 'document.pinnedLines') }
    return {
      ok: true,
      doc: {
        ...settingsOut,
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
        importedGames: importedGames(field(o, 'importedGames', 'document'), 'document.importedGames'),
        // last, where setDeviationLoss adds it, so export -> import -> export is byte-identical
        ...lossesOut,
        ...pinsOut,
      },
    }
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, error: e.message }
    throw e
  }
}
