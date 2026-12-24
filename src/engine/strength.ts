/**
 * Bot strength range for the UI slider.
 *
 * Source: the pinned engine's own UCI handshake, recorded in
 * src/engine/fixtures/uci-handshake.txt
 * (`option name UCI_Elo type spin default 1320 min 1320 max 3190`), matching
 * Stockfish sf_19 src/search.h `LowestElo = 1320`, `HighestElo = 3190`
 * (docs/ARCHITECTURE.md). The numbers are approximate CCRL Blitz ratings,
 * not Lichess or Chess.com ratings, so the UI labels them approximate.
 */
export const ENGINE_ELO_MIN = 1320
export const ENGINE_ELO_MAX = 3190
export const ENGINE_ELO_STEP = 10
export const DEFAULT_BOT_ELO = 1500

/** Clamp to the supported range and round to a whole slider step. */
export function clampElo(elo: number): number {
  if (!Number.isFinite(elo)) return DEFAULT_BOT_ELO
  const stepped = ENGINE_ELO_MIN + Math.round((elo - ENGINE_ELO_MIN) / ENGINE_ELO_STEP) * ENGINE_ELO_STEP
  return Math.min(ENGINE_ELO_MAX, Math.max(ENGINE_ELO_MIN, stepped))
}
