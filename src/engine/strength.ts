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

export interface EloRange {
  min: number
  max: number
}

/** The recorded range, used until the engine's handshake has reported its own (T-203). */
export const FALLBACK_ELO_RANGE: EloRange = { min: ENGINE_ELO_MIN, max: ENGINE_ELO_MAX }

/**
 * The slider range: the engine's reported UCI_Elo range (`Engine.eloRange()`)
 * when it is usable (finite whole numbers, min <= max), else the recorded
 * fallback.
 */
export function resolveEloRange(reported: EloRange | null | undefined): EloRange {
  if (
    reported &&
    Number.isInteger(reported.min) &&
    Number.isInteger(reported.max) &&
    reported.min <= reported.max
  ) {
    return { min: reported.min, max: reported.max }
  }
  return FALLBACK_ELO_RANGE
}

/** Clamp to the range and round to a whole slider step (steps count from the range minimum). */
export function clampElo(elo: number, range: EloRange = FALLBACK_ELO_RANGE): number {
  if (!Number.isFinite(elo)) elo = DEFAULT_BOT_ELO
  const stepped = range.min + Math.round((elo - range.min) / ENGINE_ELO_STEP) * ENGINE_ELO_STEP
  return Math.min(range.max, Math.max(range.min, stepped))
}
