/**
 * scripts/notes-rehash: `npm run notes:rehash -- <set>` (T-423).
 * After a text fix to data/coach/notes/<set>.json, recompute each note's
 * contentHash (noteContentHash, src/coach/notes/hash.ts) and replace the stale
 * value in the file text, so the file formatting is kept. Prints how many
 * hashes changed. Run `npm run notes:validate` afterwards.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { noteContentHash } from '../src/coach/notes/hash.ts'

const set = process.argv[2]
if (!set || !/^[a-z0-9-]+$/.test(set)) {
  console.error('usage: npm run notes:rehash -- <set>')
  process.exit(2)
}
const path = fileURLToPath(new URL(`../data/coach/notes/${set}.json`, import.meta.url))
let text = readFileSync(path, 'utf8')
const data = JSON.parse(text) as { notes: Array<Record<string, unknown> & { contentHash: string }> }
let changed = 0
for (const note of data.notes) {
  const fresh = noteContentHash(note as never)
  if (fresh !== note.contentHash) {
    if (text.split(note.contentHash).length !== 2) {
      console.error(`notes-rehash: stale hash ${note.contentHash} is not unique in the file`)
      process.exit(1)
    }
    text = text.replace(note.contentHash, fresh)
    changed++
  }
}
writeFileSync(path, text)
console.log(`notes-rehash: ${changed} of ${data.notes.length} contentHash value(s) updated in ${set}.json`)
