/**
 * The ideas data the app uses at runtime (T-212): every file in data/ideas,
 * validated with `validateIdeasFile` on first use. An invalid file is a build
 * error, not something to show: `loadIdeas` throws, and src/ideas/data.test.ts
 * already fails CI on any invalid file.
 *
 * Adding an opening: add `data/ideas/<opening>.json` and list it in FILES.
 * (src/coach/plan.test.ts checks that FILES covers every file in data/ideas.)
 */
import caroKann from '../../data/ideas/caro-kann.json'
import kingsIndian from '../../data/ideas/kings-indian.json'
import vienna from '../../data/ideas/vienna.json'
import type { Idea, IdeasFile, LineNote } from './schema'
import { validateIdeasFile } from './validate'

let noteCache: readonly LineNote[] | null = null

/** Every line note of every data file, validated. Throws if a file is invalid. */
export function loadLineNotes(): readonly LineNote[] {
  if (noteCache) return noteCache
  const out: LineNote[] = []
  for (const [name, data] of Object.entries(IDEAS_FILES)) {
    const r = validateIdeasFile(data)
    if (!r.ok) throw new Error(`data/ideas/${name} is invalid: ${r.errors.join('; ')}`)
    out.push(...(r.file as IdeasFile).lineNotes)
  }
  noteCache = Object.freeze(out)
  return noteCache
}

/** The data files, by file name in data/ideas. */
export const IDEAS_FILES: Readonly<Record<string, unknown>> = Object.freeze({
  'vienna.json': vienna,
  'kings-indian.json': kingsIndian,
  'caro-kann.json': caroKann,
})

let cache: readonly Idea[] | null = null

/** Every idea of every data file, validated. Throws if a file is invalid. */
export function loadIdeas(): readonly Idea[] {
  if (cache) return cache
  const out: Idea[] = []
  for (const [name, data] of Object.entries(IDEAS_FILES)) {
    const r = validateIdeasFile(data)
    if (!r.ok) throw new Error(`data/ideas/${name} is invalid: ${r.errors.join('; ')}`)
    out.push(...(r.file as IdeasFile).ideas)
  }
  cache = Object.freeze(out)
  return cache
}
