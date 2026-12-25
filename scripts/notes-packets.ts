/**
 * scripts/notes-packets (T-306): `npm run notes:packets [-- --check]`.
 *
 * Builds the coach-note fact packets listed in data/coach/packets/inputs.json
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

const ROOT = fileURLToPath(new URL('..', import.meta.url))

const args = process.argv.slice(2)
const unknown = args.filter((a) => a !== '--check')
if (unknown.length > 0) {
  console.error(`notes-packets: unknown argument(s) ${unknown.join(' ')} (only --check is supported)`)
  process.exit(2)
}
const check = args.includes('--check')

const env: NodeJS.ProcessEnv = { ...process.env, NOTES_PACKETS: '1' }
if (check) env.NOTES_PACKETS_CHECK = '1'
else delete env.NOTES_PACKETS_CHECK

const r = spawnSync('npx', ['playwright', 'test', 'e2e/notes-packets.spec.ts', '--reporter=list', '--workers=1'], {
  cwd: ROOT,
  env,
  stdio: 'inherit',
})
if (r.error) {
  console.error(`notes-packets: could not start Playwright: ${r.error.message}`)
  process.exit(1)
}
const code = r.status ?? 1
console.log(`notes-packets: ${check ? 'check' : 'write'} ${code === 0 ? 'passed' : 'FAILED'} (exit ${code})`)
process.exit(code)
