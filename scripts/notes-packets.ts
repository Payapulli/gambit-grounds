/**
 * scripts/notes-packets (T-306): `npm run notes:packets [-- --set <name>] [-- --check] [-- --config <file>]`
 * (set defaults to vienna; sets are listed in src/coach/notes/sets.ts; --config: a Playwright config, T-424).
 *
 * Builds the coach-note fact packets of one set, listed in data/coach/packets/inputs.json
 * with the REAL engine and writes data/coach/packets/<set>.json (packets with
 * their sha256 packetHash) and <set>.engine.json (the recorded engine output
 * they were built from). With `--check` nothing is written: the packets are
 * regenerated and compared with the stored files; the exit code is non-zero if
 * any packet (or the recorded engine output) differs, and each difference is
 * printed.
 *
 * The engine runs in the browser (Stockfish WASM worker, as in the app), so
 * the work happens in the Playwright spec e2e/notes-packets.spec.ts, gated by
 * NOTES_PACKETS=1 so the normal e2e run skips it. The pure builder
 * (src/coach/notes/packet.ts) runs in that page too, loaded from the Vite dev
 * server: neither Node's type stripping (this file) nor Playwright's Node
 * loader can import the app modules' JSON data without import attributes.
 * The spec's Node side hashes, writes and compares. This file only parses the
 * arguments, starts Playwright and passes on its exit code.
 */
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parseSetArgs } from '../src/coach/notes/sets.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

// T-424: `--config <file>` (or `--config=<file>`) is passed on to Playwright as its config, so the run can start
// its own dev server on a free port instead of reusing whatever serves port 5173 (playwright.config.ts uses
// reuseExistingServer; a stale server from another checkout gives wrong packets, see the T-422 guard in the spec).
const argv = process.argv.slice(2)
let config: string | undefined
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--config') {
    config = argv[i + 1]
    if (!config) {
      console.error('notes-packets: --config needs a Playwright config file')
      process.exit(2)
    }
    argv.splice(i, 2)
    break
  }
  if (argv[i].startsWith('--config=')) {
    config = argv[i].slice('--config='.length)
    argv.splice(i, 1)
    break
  }
}

const parsed = parseSetArgs(argv)
if ('error' in parsed) {
  console.error(`notes-packets: ${parsed.error}`)
  process.exit(2)
}
const { set, check } = parsed

const env: NodeJS.ProcessEnv = { ...process.env, NOTES_PACKETS: '1', NOTES_PACKETS_SET: set }
if (check) env.NOTES_PACKETS_CHECK = '1'
else delete env.NOTES_PACKETS_CHECK

const pwArgs = ['playwright', 'test', 'e2e/notes-packets.spec.ts', '--reporter=list', '--workers=1']
if (config) pwArgs.push('--config', config)
const r = spawnSync('npx', pwArgs, {
  cwd: ROOT,
  env,
  stdio: 'inherit',
})
if (r.error) {
  console.error(`notes-packets: could not start Playwright: ${r.error.message}`)
  process.exit(1)
}
const code = r.status ?? 1
console.log(`notes-packets: set ${set}, ${check ? 'check' : 'write'} ${code === 0 ? 'passed' : 'FAILED'} (exit ${code})`)
process.exit(code)
