/**
 * scripts/generate-eco (T-204): `npm run data:eco`.
 *
 * Reads data/raw/lichess-chess-openings/{a..e}.tsv (CC0, lichess-org/chess-
 * openings at the commit recorded in SOURCE.txt) and writes
 * data/openings/eco-names.json. Pure function of the raw files: re-running
 * gives a byte-identical file. Fails if the imported rows differ from the
 * source rows. No network access.
 * Run by Node directly (type stripping), so imports carry the .ts extension.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { VOLUMES, buildEcoData, parseSourceNote, serialise } from '../src/openings/eco-data.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const RAW = join(ROOT, 'data', 'raw', 'lichess-chess-openings')
const OUT = join(ROOT, 'data', 'openings', 'eco-names.json')

const note = parseSourceNote(readFileSync(join(RAW, 'SOURCE.txt'), 'utf8'))
const volumes = VOLUMES.map((volume) => ({ volume, text: readFileSync(join(RAW, `${volume}.tsv`), 'utf8') }))
const data = buildEcoData(volumes, note)
writeFileSync(OUT, serialise(data))
console.log(`wrote ${OUT}: ${data.source.rowCount} rows (commit ${note.commit}, retrieved ${note.retrieved})`)
