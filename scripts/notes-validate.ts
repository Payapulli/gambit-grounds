/**
 * scripts/notes-validate (T-308): `npm run notes:validate`.
 *
 * Validates every coach notes file anywhere under data/coach (any JSON with a
 * top-level "notes" key, e.g. data/coach/notes/<set>.json or
 * data/coach/<set>.json; the packets directory is skipped but may hold no
 * notes) and the fixture note in src/coach/notes/fixtures/notes against the
 * stored packets data/coach/packets/<set>.json: schema + structural lint,
 * eval/frequency word bands, copy detection against the full data/raw/sources
 * pages, and packetHash/contentHash freshness (src/coach/notes/validate.ts).
 * Any other JSON under data/coach that is not a packets file fails, so no
 * note can sit in an unvalidated file.
 *
 * The validator modules import the app's TypeScript without file extensions,
 * which Node's type stripping cannot load, so the work happens in the vitest
 * test src/coach/notes/notesData.test.ts. scripts/verify.sh runs that same
 * test with every other vitest test. This file only checks the arguments,
 * starts vitest on that test and passes on its exit code.
 */
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

const args = process.argv.slice(2)
if (args.length > 0) {
  console.error(`notes-validate: unknown argument(s) ${args.join(' ')} (no arguments are supported)`)
  process.exit(2)
}

const r = spawnSync('npx', ['vitest', 'run', 'src/coach/notes/notesData.test.ts', '--reporter=verbose'], {
  cwd: ROOT,
  env: process.env,
  stdio: 'inherit',
})
if (r.error) {
  console.error(`notes-validate: could not start vitest: ${r.error.message}`)
  process.exit(1)
}
const code = r.status ?? 1
console.log(`notes-validate: ${code === 0 ? 'passed' : 'FAILED'} (exit ${code})`)
process.exit(code)
