/**
 * The repertoire opening list (data/repertoire/openings.json), validated.
 * Data only: adding an opening is a data change (Caro-Kann is added by T-410).
 */
import { Chess } from 'chess.js'
import openingsData from '../../data/repertoire/openings.json'
import type { OpeningConfig, OpeningsFile } from './types'

/** Validate an openings file; throws with the reason on bad data. */
export function parseOpenings(data: unknown): OpeningConfig[] {
  const raw = data as OpeningsFile
  // A missing openings list means "no openings yet": the screens show an empty state (T-415).
  const f = raw && typeof raw === 'object' && raw.version === 1 && raw.openings === undefined ? { ...raw, openings: [] } : raw
  if (!f || typeof f !== 'object' || f.version !== 1 || !Array.isArray(f.openings)) {
    throw new Error('openings file: expected { version: 1, openings: [...] }')
  }
  const ids = new Set<string>()
  for (const o of f.openings) {
    if (typeof o.id !== 'string' || o.id === '' || ids.has(o.id)) throw new Error(`openings file: bad or duplicate id ${String(o.id)}`)
    ids.add(o.id)
    if (typeof o.name !== 'string' || o.name === '') throw new Error(`opening ${o.id}: missing name`)
    if (o.colour !== 'white' && o.colour !== 'black') throw new Error(`opening ${o.id}: colour must be white or black`)
    if (typeof o.snapshot !== 'string' || o.snapshot === '') throw new Error(`opening ${o.id}: missing snapshot`)
    if (!Array.isArray(o.start)) throw new Error(`opening ${o.id}: start must be a list of SAN moves`)
    const c = new Chess()
    for (const san of o.start) {
      try {
        c.move(san)
      } catch {
        throw new Error(`opening ${o.id}: illegal start move ${String(san)}`)
      }
    }
    if (o.prefer !== undefined) {
      if (!Array.isArray(o.prefer)) throw new Error(`opening ${o.id}: prefer must be a list of SAN lines`)
      for (const line of o.prefer) preferredLineMoves(o, line)
    }
  }
  return f.openings.map((o) => ({
    id: o.id,
    name: o.name,
    colour: o.colour,
    start: [...o.start],
    snapshot: o.snapshot,
    ...(o.prefer !== undefined ? { prefer: [...o.prefer] } : {}),
  }))
}

/** One preferred move: the position (first four FEN fields) and the SAN played there. */
export interface PreferredPly {
  key: string
  fen: string
  san: string
  /** True when the move is made by the opening's colour (your move). */
  yours: boolean
}

/**
 * Validates one `prefer` line of an opening and returns every ply AFTER the
 * opening's start (T-606). Throws when the line is not a string, is illegal,
 * does not begin with `start` (outside the opening) or has no move of yours
 * after the start.
 */
export function preferredLineMoves(o: Pick<OpeningConfig, 'id' | 'colour' | 'start'>, line: unknown): PreferredPly[] {
  if (typeof line !== 'string' || line.trim() === '') throw new Error(`opening ${o.id}: a prefer line must be a non-empty SAN string`)
  const sans = line.trim().split(/\s+/)
  if (sans.length <= o.start.length || o.start.some((s, i) => sans[i] !== s)) {
    throw new Error(`opening ${o.id}: prefer line "${line}" must begin with the opening start ${o.start.join(' ')} and go beyond it`)
  }
  const c = new Chess()
  const out: PreferredPly[] = []
  sans.forEach((san, i) => {
    const fen = c.fen()
    let played: string
    try {
      played = c.move(san).san
    } catch {
      throw new Error(`opening ${o.id}: prefer line "${line}" has the illegal move ${san}`)
    }
    if (i >= o.start.length) {
      const stm = fen.split(' ')[1] === 'w' ? 'white' : 'black'
      out.push({ key: fen.split(' ').slice(0, 4).join(' '), fen, san: played, yours: stm === o.colour })
    }
  })
  if (!out.some((p) => p.yours)) throw new Error(`opening ${o.id}: prefer line "${line}" has no move of yours after the start`)
  return out
}

/**
 * Every move on every preferred line of `openings` (both colours), keyed by
 * the position before it: the Explorer shows these moves as book (T-606).
 */
export function preferredMoveIndex(openings: readonly OpeningConfig[]): Map<string, Set<string>> {
  const idx = new Map<string, Set<string>>()
  for (const o of openings) {
    for (const line of o.prefer ?? []) {
      for (const p of preferredLineMoves(o, line)) {
        const s = idx.get(p.key) ?? new Set<string>()
        s.add(p.san)
        idx.set(p.key, s)
      }
    }
  }
  return idx
}

export const REPERTOIRE_OPENINGS: OpeningConfig[] = parseOpenings(openingsData)

const PREFERRED_INDEX = preferredMoveIndex(REPERTOIRE_OPENINGS)

/** True when `san` played from `fenBefore` is a move on a preferred line of the repertoire (T-606). */
export function isPreferredMove(fenBefore: string, san: string): boolean {
  return PREFERRED_INDEX.get(fenBefore.trim().split(/\s+/).slice(0, 4).join(' '))?.has(san) ?? false
}
