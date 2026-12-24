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

/** Engine fault injection from the URL; null (no injection) by default. */
export function parseEngineFault(search: string): EngineFault | null {
  const params = new URLSearchParams(search)
  const raw = params.get('testEngineFault')?.trim().toLowerCase()
  if (raw !== 'crash' && raw !== 'hang') return null
  const n = Number(params.get('testEngineFaultCount') ?? '1')
  const count = Number.isFinite(n) ? Math.min(MAX_TEST_FAULT_COUNT, Math.max(1, Math.round(n))) : 1
  return { kind: raw, count }
}

export type BotMode =
  | { kind: 'engine' }
  | { kind: 'off' }
  | { kind: 'script'; moves: string[]; delayMs: number }

export const MAX_TEST_DELAY_MS = 10_000

export function parseBotMode(search: string): BotMode {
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
