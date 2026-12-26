/**
 * Loads the committed masters data for the gaps screen (T-507): masters-roots.json plus
 * each opening's snapshot (data/raw/explorer/*.json), as lazy chunks, and the ECO names.
 */
import { REPERTOIRE_OPENINGS } from '../repertoire/openings'
import type { EcoNameSource, MastersData, MastersFile } from './gaps'

const FILES = import.meta.glob<{ default: unknown }>('../../data/raw/explorer/masters-*.json')

async function loadFile(path: string): Promise<MastersFile> {
  const load = FILES[`../../${path}`]
  if (!load) throw new Error(`no masters data at ${path}`)
  return (await load()).default as MastersFile
}

export async function loadMastersData(): Promise<MastersData> {
  const roots = await loadFile('data/raw/explorer/masters-roots.json')
  const entries = await Promise.all(REPERTOIRE_OPENINGS.map(async (o) => [o.id, await loadFile(o.snapshot)] as const))
  return { roots, snapshots: Object.fromEntries(entries) }
}

export async function loadEcoNames(): Promise<EcoNameSource> {
  return (await import('../openings/eco')).ecoNames
}
