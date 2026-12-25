/**
 * scripts/notes-scope (T-310): `npm run notes:scope [-- --check]`.
 *
 * Computes the coach-note pilot scope (src/coach/notes/scope.ts) from
 * data/raw/explorer/masters-vienna.json and writes
 *   - set "vienna" of data/coach/packets/inputs.json (the notes:packets inputs;
 *     other sets are kept), and
 *   - docs/COACH_SCOPE.md (rule, counts, per-position table). Engine-derived
 *     columns (top moves, commonMistakes candidates, sub-entry counts) come from
 *     data/coach/packets/vienna.engine.json when it covers the positions.
 * Workflow: notes:scope, then notes:packets, then notes:scope again (fills the
 * engine columns). With `--check` nothing is written; exit 1 if either file
 * is stale. Pure function of the files: re-running gives identical bytes.
 * Run by Node directly (type stripping), so imports carry the .ts extension.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { computeScope, renderInputs, renderScopeMarkdown, scopeInputs, scopeTotals, type ScopeEngineRecord, type Snapshot } from '../src/coach/notes/scope.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SET = 'vienna'
const SNAPSHOT = 'data/raw/explorer/masters-vienna.json'
const ENGINE = `data/coach/packets/${SET}.engine.json`
const INPUTS = 'data/coach/packets/inputs.json'
const DOC = 'docs/COACH_SCOPE.md'

const args = process.argv.slice(2)
const unknown = args.filter((a) => a !== '--check')
if (unknown.length > 0) {
  console.error(`notes-scope: unknown argument(s) ${unknown.join(' ')} (only --check is supported)`)
  process.exit(2)
}
const check = args.includes('--check')

const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8')
const snapshot = JSON.parse(read(SNAPSHOT)) as Snapshot
const record = existsSync(join(ROOT, ENGINE)) ? (JSON.parse(read(ENGINE)) as ScopeEngineRecord) : null
const existingInputs = existsSync(join(ROOT, INPUTS)) ? JSON.parse(read(INPUTS)) : null

const scope = computeScope(snapshot)
const files: Array<[string, string]> = [
  [INPUTS, renderInputs(existingInputs, SET, scopeInputs(scope))],
  [DOC, renderScopeMarkdown(SET, SNAPSHOT, snapshot, scope, record, ENGINE)],
]
const t = scopeTotals(scope, record)
console.log(
  `notes-scope: ${t.nodes} nodes >= ${scope.rule.minTotal} (${t.nodeNotes} node-notes) -> ${t.positions} positions, ${t.notes} notes/packets, ` +
    `${t.commonMistakesPositions} commonMistakes positions, ${t.commonMistakesCandidates ?? 'pending'} commonMistakes candidates, ` +
    `${t.subEntries ?? 'pending'} packet sub-entries, ${t.engineSearches ?? 'pending'} engine searches`,
)

let stale = 0
for (const [path, text] of files) {
  const abs = join(ROOT, path)
  const same = existsSync(abs) && readFileSync(abs, 'utf8') === text
  if (check) {
    console.log(`  ${path}: ${same ? 'up to date' : 'STALE'}`)
    if (!same) stale++
  } else {
    if (!same) writeFileSync(abs, text)
    console.log(`  ${path}: ${same ? 'unchanged' : 'written'}`)
  }
}
if (check && stale > 0) {
  console.error(`notes-scope: ${stale} file(s) stale; run npm run notes:scope`)
  process.exit(1)
}
