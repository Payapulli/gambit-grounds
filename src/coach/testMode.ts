/**
 * Bot mode, chosen from the page URL. The default (no parameter) is the real
 * engine bot. The other modes exist only for deterministic end-to-end tests
 * and are documented in README.md and docs/ARCHITECTURE.md:
 *
 * - `?testBot=e5,Nc6,Bc5` : the bot plays these SAN moves in order (its n-th
 *   move is the n-th entry, counted over the bot's moves in the game, so undo
 *   replays the same script). No engine is used for the bot's moves; the
 *   coach feedback still uses the engine. When the script runs out the bot
 *   stops ("Test script finished").
 * - `&testBotDelayMs=1500` : wait this long before each scripted reply, so a
 *   test can act while a reply is pending (0..10000 ms, default 0).
 * - `?testBot=off` : no bot and no coach: one person plays both sides (board
 *   mechanics tests).
 * - `?testEngineFault=crash|hang[&testEngineFaultCount=N]` (T-202): the first
 *   N engine workers that start a search (default 1, 1..5) fail on it: `crash`
 *   reports a worker error, `hang` never answers (the watchdog fires). Later
 *   workers are normal. Used by the engine-recovery e2e test; see
 *   src/engine/faults.ts.
 */
import type { EngineFault } from '../engine/faults'

export const MAX_TEST_FAULT_COUNT = 5

/**
 * Whether the test-only URL parameters (`?testBot`, `?testEngineFault`) are
 * honoured (T-203). They work in the Vite dev server (`npm start`, which the
 * e2e suite uses) and in unit tests, and are ignored in a production build
 * (`vite build`, where `import.meta.env.DEV` is false), so a visitor to a
 * deployed copy cannot script the bot or break the engine from the URL.
 */
export const TEST_PARAMS_ENABLED: boolean = import.meta.env.DEV

/** Engine fault injection from the URL; null (no injection) by default. */
export function parseEngineFault(search: string, enabled: boolean = TEST_PARAMS_ENABLED): EngineFault | null {
  if (!enabled) return null
  const params = new URLSearchParams(search)
  const raw = params.get('testEngineFault')?.trim().toLowerCase()
  if (raw !== 'crash' && raw !== 'hang') return null
  const n = Number(params.get('testEngineFaultCount') ?? '1')
  const count = Number.isFinite(n) ? Math.min(MAX_TEST_FAULT_COUNT, Math.max(1, Math.round(n))) : 1
  return { kind: raw, count }
}

/**
 * `?testDate=YYYY-MM-DD` (T-406): Daily Lines uses this local date (at noon)
 * as "now", so an e2e test gets a known, deterministic day's session. Null
 * (the real clock) by default, for a malformed or impossible date, and in a
 * production build.
 */
export function parseTestDate(search: string, enabled: boolean = TEST_PARAMS_ENABLED): Date | null {
  if (!enabled) return null
  const raw = new URLSearchParams(search).get('testDate')
  const m = raw ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw) : null
  if (!m) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0)
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]) ? d : null
}

export type BotMode =
  | { kind: 'engine' }
  | { kind: 'off' }
  | { kind: 'script'; moves: string[]; delayMs: number }

export const MAX_TEST_DELAY_MS = 10_000

export function parseBotMode(search: string, enabled: boolean = TEST_PARAMS_ENABLED): BotMode {
  if (!enabled) return { kind: 'engine' }
  const params = new URLSearchParams(search)
  const raw = params.get('testBot')
  if (raw === null) return { kind: 'engine' }
  if (raw.trim().toLowerCase() === 'off') return { kind: 'off' }
  const moves = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
  const d = Number(params.get('testBotDelayMs') ?? '0')
  const delayMs = Number.isFinite(d) ? Math.min(MAX_TEST_DELAY_MS, Math.max(0, Math.round(d))) : 0
  return { kind: 'script', moves, delayMs }
}
