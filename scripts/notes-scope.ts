/**
 * scripts/notes-scope (T-310): `npm run notes:scope [-- --set <name>] [-- --check]`
 * (set defaults to vienna; sets, snapshots and thresholds: src/coach/notes/sets.ts).
 *
 * Computes the coach-note scope of the set (src/coach/notes/scope.ts) from its
 * explorer snapshot (vienna: data/raw/explorer/masters-vienna.json) and writes
 *   - the set's entry in data/coach/packets/inputs.json (the notes:packets inputs;
 *     other sets are kept), and
 *   - the set's scope doc (vienna: docs/COACH_SCOPE.md; rule, counts, per-position
 *     table). Engine-derived columns (top moves, commonMistakes candidates,
 *     sub-entry counts) come from data/coach/packets/<set>.engine.json when it
 *     covers the positions.
 * Workflow: notes:scope, then notes:packets, then notes:scope again (fills the
 * engine columns). With `--check` nothing is written; exit 1 if either file
 * is stale. Pure function of the files: re-running gives identical bytes.
 * Run by Node directly (type stripping), so imports carry the .ts extension.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  computeScope,
  mergeScopeDoc,
  renderInputs,
  renderScopeMarkdown,
  scopeDocIsFresh,
  scopeInputs,
  scopeTotals,
  type ScopeEngineRecord,
  type Snapshot,
} from '../src/coach/notes/scope.ts'
import { parseSetArgs, setConfig, setPaths } from '../src/coach/notes/sets.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

const parsed = parseSetArgs(process.argv.slice(2))
if ('error' in parsed) {
  console.error(`notes-scope: ${parsed.error}`)
  process.exit(2)
}
const { set: SET, check } = parsed
const cfg = setConfig(SET)
const SNAPSHOT = cfg.snapshot
const ENGINE = setPaths(SET).engine
const INPUTS = setPaths(SET).inputs
const DOC = cfg.scopeDoc

const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8')
const snapshot = JSON.parse(read(SNAPSHOT)) as Snapshot
const record = existsSync(join(ROOT, ENGINE)) ? (JSON.parse(read(ENGINE)) as ScopeEngineRecord) : null
const existingInputs = existsSync(join(ROOT, INPUTS)) ? JSON.parse(read(INPUTS)) : null

const scope = computeScope(snapshot, cfg.rule)
// T-311: the scope doc is a generated part (ending with the SCOPE_GENERATED_END marker line) plus a hand-written tail
// (the note drafting log). --check compares only the generated part; regeneration keeps the tail.
const existingDoc = existsSync(join(ROOT, DOC)) ? read(DOC) : null
const generatedDoc = renderScopeMarkdown(SET, SNAPSHOT, snapshot, scope, record, ENGINE)
const files: Array<[string, string, (current: string) => boolean]> = [
  [INPUTS, renderInputs(existingInputs, SET, scopeInputs(scope)), (current) => current === renderInputs(existingInputs, SET, scopeInputs(scope))],
  [DOC, mergeScopeDoc(generatedDoc, existingDoc), (current) => scopeDocIsFresh(current, generatedDoc)],
]
const t = scopeTotals(scope, record)
console.log(
  `notes-scope: ${t.nodes} nodes >= ${scope.rule.minTotal} (${t.nodeNotes} node-notes) -> ${t.positions} positions, ${t.notes} notes/packets, ` +
    `${t.commonMistakesPositions} commonMistakes positions, ${t.commonMistakesCandidates ?? 'pending'} commonMistakes candidates, ` +
    `${t.subEntries ?? 'pending'} packet sub-entries, ${t.engineSearches ?? 'pending'} engine searches`,
)

let stale = 0
for (const [path, text, fresh] of files) {
  const abs = join(ROOT, path)
  const current = existsSync(abs) ? readFileSync(abs, 'utf8') : null
  const same = current !== null && (check ? fresh(current) : current === text)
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
