/**
 * Coach-note sets (T-315): the ONE place that says which openings have fact
 * packets and how each is scoped. A set is a name plus
 *   - its explorer snapshot (data/raw/explorer/masters-<x>.json),
 *   - its ideas file (data/ideas/<x>.json),
 *   - its scope rule (thresholds; the snapshot is fetched with its own, looser
 *     thresholds, e.g. KID min 300 games / 12 % share / ply 16, Vienna min 100
 *     games / 8 % / ply 18; the scope rule below is separate and applies on top).
 *
 * Adding an opening = its snapshot + its ideas file + one entry here. Nothing
 * else in the notes pipeline names an opening.
 *
 * No imports on purpose: the Node scripts (scripts/notes-*.ts, run with type
 * stripping) and the Playwright spec load this file directly.
 */

export interface SetRule {
  /** In-scope nodes: snapshot `total` at least this many games. */
  minTotal: number
  /** A note for every move with at least this share (percent) of the node. */
  minSharePercent: number
  /** commonMistakes for this many positions with the highest total. */
  commonMistakesPositions: number
  /** An explorer move gets its own engine search only with at least this many games. */
  altMinGames: number
  /** At most this many alternatives (sub-entries) per packet. */
  maxAlternatives: number
  /**
   * T-422: the side whose moves get notes ('w' or 'b'; the side the owner plays
   * in the repertoire). Only positions with this side to move are in scope; the
   * opponent's main moves are the positions. Unset: both sides (Vienna pilot).
   */
  noteSide?: 'w' | 'b'
}

export interface SetConfig {
  name: string
  /** Explorer snapshot, relative to the repo root. */
  snapshot: string
  /** Ideas file (ideas and line notes), relative to the repo root. */
  ideas: string
  /** Generated scope report, relative to the repo root. */
  scopeDoc: string
  rule: SetRule
}

/** The rule of the Vienna pilot (D45, T-310; sub-entry cap from T-315). */
export const DEFAULT_SET_RULE: SetRule = {
  minTotal: 2000,
  minSharePercent: 10,
  commonMistakesPositions: 20,
  altMinGames: 20,
  maxAlternatives: 4,
}

export const SETS: Readonly<Record<string, SetConfig>> = {
  vienna: {
    name: 'vienna',
    snapshot: 'data/raw/explorer/masters-vienna.json',
    ideas: 'data/ideas/vienna.json',
    scopeDoc: 'docs/COACH_SCOPE.md',
    rule: { ...DEFAULT_SET_RULE },
  },
  // T-422: the KID snapshot was fetched with min 300 games per node (not Vienna's 100); its scope
  // uses total >= 1000 as the M4b brief sets (docs/COACH_SCOPE.md, KID rule); the other values
  // are the default rule. The owner plays the KID as Black: notes for Black's moves only, at the
  // positions White's main moves lead to.
  kid: {
    name: 'kid',
    snapshot: 'data/raw/explorer/masters-kid.json',
    ideas: 'data/ideas/kings-indian.json',
    scopeDoc: 'docs/COACH_SCOPE_KID.md',
    rule: { ...DEFAULT_SET_RULE, minTotal: 1000, noteSide: 'b' },
  },
  // T-424: the owner plays the Caro-Kann as Black: notes for Black's moves only. The default
  // total >= 2000 already gives 36 positions (>= 10), so the 1000 fallback is not needed
  // (docs/COACH_SCOPE.md, Caro-Kann rule); the other values are the default rule.
  'caro-kann': {
    name: 'caro-kann',
    snapshot: 'data/raw/explorer/masters-caro-kann.json',
    ideas: 'data/ideas/caro-kann.json',
    scopeDoc: 'docs/COACH_SCOPE_CARO_KANN.md',
    rule: { ...DEFAULT_SET_RULE, noteSide: 'b' },
  },
}

export const DEFAULT_SET = 'vienna'

export function setConfig(name: string): SetConfig {
  const c = Object.prototype.hasOwnProperty.call(SETS, name) ? SETS[name] : undefined
  if (!c) throw new Error(`unknown set "${name}" (known: ${Object.keys(SETS).join(', ')})`)
  return c
}

/** Paths of the generated files of a set, relative to the repo root. */
export function setPaths(name: string): { packets: string; engine: string; inputs: string } {
  return { packets: `data/coach/packets/${name}.json`, engine: `data/coach/packets/${name}.engine.json`, inputs: 'data/coach/packets/inputs.json' }
}

/**
 * Parses `--set <name>` / `--set=<name>` and `--check` from argv (shared by the
 * notes scripts). Returns an error message instead of throwing.
 */
export function parseSetArgs(args: readonly string[]): { set: string; check: boolean } | { error: string } {
  let set = DEFAULT_SET
  let check = false
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--check') check = true
    else if (a === '--set') {
      const v = args[++i]
      if (!v) return { error: '--set needs a set name' }
      set = v
    } else if (a.startsWith('--set=')) set = a.slice('--set='.length)
    else return { error: `unknown argument ${a} (supported: --set <name>, --check)` }
  }
  if (!Object.prototype.hasOwnProperty.call(SETS, set)) return { error: `unknown set "${set}" (known: ${Object.keys(SETS).join(', ')})` }
  return { set, check }
}
