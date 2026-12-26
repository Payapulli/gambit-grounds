/**
 * scripts/repertoire-build (T-402): `npm run repertoire:build -- --opening <id> [--check] [--config <playwright config>]`
 * (ids are listed in data/repertoire/openings.json). `--config` (T-606) runs
 * the spec with another Playwright config, e.g. one whose dev server uses a
 * free port: the default config REUSES any server already on port 5173, which
 * may belong to another checkout and then serves that checkout's code.
 *
 * Records the REAL engine's top-3 lines (D44 budget) for every position of the
 * opening that the line tree needs, and writes data/repertoire/<id>.engine.json
 * and data/repertoire/<id>.tree.json. With `--check` nothing is written: both
 * are rebuilt and compared with the stored files; the exit code is non-zero on
 * any difference.
 *
 * The engine runs in the browser (Stockfish WASM worker), so the work happens
 * in the Playwright spec e2e/repertoire-build.spec.ts, gated by
 * REPERTOIRE_BUILD=1 so the normal e2e run skips it (same pattern as
 * scripts/notes-packets.ts). This file only parses arguments and starts it.
 */
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

const args = process.argv.slice(2)
let opening = ''
let check = false
/** Optional Playwright config (e.g. a dev server on another port when 5173 belongs to another checkout). */
let config = ''
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--check') check = true
  else if (args[i] === '--opening' && i + 1 < args.length) opening = args[++i]
  else if (args[i] === '--config' && i + 1 < args.length) config = args[++i]
  else if (args[i] === '--') continue
  else {
    console.error(`repertoire-build: unknown argument ${args[i]}`)
    process.exit(2)
  }
}
if (!opening) {
  console.error('repertoire-build: usage: npm run repertoire:build -- --opening <id> [--check]')
  process.exit(2)
}

const env: NodeJS.ProcessEnv = { ...process.env, REPERTOIRE_BUILD: '1', REPERTOIRE_OPENING: opening }
if (check) env.REPERTOIRE_BUILD_CHECK = '1'
else delete env.REPERTOIRE_BUILD_CHECK

const pwArgs = ['playwright', 'test', 'e2e/repertoire-build.spec.ts', '--reporter=list', '--workers=1', ...(config ? ['--config', config] : [])]
const r = spawnSync('npx', pwArgs, {
  cwd: ROOT,
  env,
  stdio: 'inherit',
})
if (r.error) {
  console.error(`repertoire-build: could not start Playwright: ${r.error.message}`)
  process.exit(1)
}
const code = r.status ?? 1
console.log(`repertoire-build: ${opening}, ${check ? 'check' : 'write'} ${code === 0 ? 'passed' : 'FAILED'} (exit ${code})`)
process.exit(code)
