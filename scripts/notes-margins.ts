/**
 * scripts/notes-margins (T-413, D50): `npm run notes:margins` rewrites
 * data/coach/margins.json from the stored packets. The computation lives in
 * src/coach/margins.ts (TypeScript without file extensions, which Node cannot
 * load), so this starts the vitest file src/coach/margins.test.ts with
 * UPDATE_MARGINS=1, which writes the file before its checks run.
 */
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const r = spawnSync('npx', ['vitest', 'run', 'src/coach/margins.test.ts'], {
  cwd: ROOT,
  env: { ...process.env, UPDATE_MARGINS: '1' },
  stdio: 'inherit',
})
process.exit(r.status ?? 1)
