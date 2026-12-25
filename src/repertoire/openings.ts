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
  }
  return f.openings.map((o) => ({ id: o.id, name: o.name, colour: o.colour, start: [...o.start], snapshot: o.snapshot }))
}

export const REPERTOIRE_OPENINGS: OpeningConfig[] = parseOpenings(openingsData)
