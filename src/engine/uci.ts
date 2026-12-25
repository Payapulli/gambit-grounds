/**
 * Pure UCI output parsing (no worker, no DOM). Covers the engine -> GUI lines
 * the app relies on: `info ... score cp|mate ... [lowerbound|upperbound] ...
 * pv ...`, `bestmove <move> [ponder <move>]` (including `bestmove (none)`),
 * and `option name ... type spin default ... min ... max ...` from the `uci`
 * handshake.
 *
 * UCI scores are reported from the point of view of the side to move. Use
 * `toWhitePov` with the FEN's side to move to normalise them.
 */

export type Score = { cp: number } | { mate: number }

export type Bound = 'exact' | 'lower' | 'upper'

export interface InfoLine {
  depth?: number
  seldepth?: number
  multipv?: number
  /** Score from the side to move's point of view, as sent by the engine. */
  score?: Score
  bound: Bound
  nodes?: number
  nps?: number
  time?: number
  /** Principal variation in UCI long algebraic notation (e.g. e2e4, e7e8q). */
  pv: string[]
}

export interface BestMoveLine {
  /** null when the engine sends `bestmove (none)` (no legal moves). */
  bestmove: string | null
  ponder?: string
}

export interface SpinOption {
  name: string
  type: 'spin'
  default: number
  min: number
  max: number
}

const INT_KEYS = ['depth', 'seldepth', 'multipv', 'nodes', 'nps', 'time'] as const
type IntKey = (typeof INT_KEYS)[number]

function isIntKey(k: string): k is IntKey {
  return (INT_KEYS as readonly string[]).includes(k)
}

function toInt(s: string | undefined): number | undefined {
  if (s === undefined || !/^-?\d+$/.test(s)) return undefined
  const n = Number(s)
  // Normalise -0 (e.g. "mate -0") to 0.
  return n === 0 ? 0 : n
}

function tokens(line: string): string[] {
  return line.trim().split(/\s+/).filter((t) => t.length > 0)
}

/**
 * Parse an `info` line. Returns null for non-info lines and for info lines
 * that carry neither a score nor a pv (e.g. `info string ...`,
 * `info depth 5 currmove e2e4 currmovenumber 1`).
 */
export function parseInfo(line: string): InfoLine | null {
  const t = tokens(line)
  if (t[0] !== 'info') return null
  if (t[1] === 'string') return null
  const out: InfoLine = { bound: 'exact', pv: [] }
  for (let i = 1; i < t.length; i++) {
    const key = t[i]
    if (isIntKey(key)) {
      const v = toInt(t[i + 1])
      if (v !== undefined) {
        out[key] = v
        i++
      }
    } else if (key === 'score') {
      const kind = t[i + 1]
      const v = toInt(t[i + 2])
      if ((kind === 'cp' || kind === 'mate') && v !== undefined) {
        out.score = kind === 'cp' ? { cp: v } : { mate: v }
        i += 2
      }
    } else if (key === 'lowerbound') {
      out.bound = 'lower'
    } else if (key === 'upperbound') {
      out.bound = 'upper'
    } else if (key === 'pv') {
      // pv is the last field on the line: everything after it is moves.
      out.pv = t.slice(i + 1)
      break
    } else if (key === 'string') {
      // `info string` may also appear after other fields; the rest is text.
      break
    }
  }
  if (out.score === undefined && out.pv.length === 0) return null
  return out
}

/** Parse a `bestmove` line, or return null if the line is not one. */
export function parseBestMove(line: string): BestMoveLine | null {
  const t = tokens(line)
  if (t[0] !== 'bestmove' || t.length < 2) return null
  const move = t[1]
  const out: BestMoveLine = { bestmove: move === '(none)' || move === '0000' ? null : move }
  if (t[2] === 'ponder' && t[3] !== undefined && t[3] !== '(none)') out.ponder = t[3]
  return out
}

/**
 * Parse an `id name <name...>` line of the `uci` handshake (T-302): the
 * engine's own name, or null for other lines.
 */
export function parseIdName(line: string): string | null {
  const m = /^id\s+name\s+(.+)$/.exec(line.trim())
  return m ? m[1].trim() : null
}

/**
 * Parse the name and type of any `option name <name...> type <type> ...` line
 * (check, spin, combo, button, string). Returns null for other lines.
 */
export function parseOptionDecl(line: string): { name: string; type: string } | null {
  const t = tokens(line)
  if (t[0] !== 'option' || t[1] !== 'name') return null
  const typeIdx = t.indexOf('type', 2)
  if (typeIdx < 3 || t[typeIdx + 1] === undefined) return null
  return { name: t.slice(2, typeIdx).join(' '), type: t[typeIdx + 1] }
}

/**
 * Parse an `option name <name...> type spin default <n> min <n> max <n>`
 * line. Returns null for other lines or non-spin options. Option names may
 * contain spaces.
 */
export function parseSpinOption(line: string): SpinOption | null {
  const t = tokens(line)
  if (t[0] !== 'option' || t[1] !== 'name') return null
  const typeIdx = t.indexOf('type', 2)
  if (typeIdx < 3 || t[typeIdx + 1] !== 'spin') return null
  const name = t.slice(2, typeIdx).join(' ')
  const field = (k: string): number | undefined => {
    const idx = t.indexOf(k, typeIdx + 2)
    return idx === -1 ? undefined : toInt(t[idx + 1])
  }
  const def = field('default')
  const min = field('min')
  const max = field('max')
  if (def === undefined || min === undefined || max === undefined) return null
  return { name, type: 'spin', default: def, min, max }
}

/** Side to move ('w' | 'b') from a FEN string. */
export function sideToMove(fen: string): 'w' | 'b' {
  const field = fen.trim().split(/\s+/)[1]
  if (field !== 'w' && field !== 'b') throw new Error(`invalid FEN side to move: ${fen}`)
  return field
}

/**
 * Convert a side-to-move score to White's point of view. Positive cp means
 * White is better; positive mate means White mates, negative means Black
 * mates. `mate 0` (side to move is already mated) has no sign in UCI, so it
 * is returned as { mate: 0 }; callers read the result from the game status.
 */
export function toWhitePov(score: Score, stm: 'w' | 'b'): Score {
  if (stm === 'w') return score
  if ('cp' in score) return { cp: score.cp === 0 ? 0 : -score.cp }
  return { mate: score.mate === 0 ? 0 : -score.mate }
}
