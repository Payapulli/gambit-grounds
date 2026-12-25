import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'
import { judgeTarget, SANITY_BUDGET, SANITY_MAX_LOSS_CP, sanityTargets, type EngineResult, type SanityTarget } from '../src/ideas/sanity'
import { validateIdeasFile } from '../src/ideas/validate'

/*
 * T-209 engine sanity harness with the REAL Stockfish worker (stockfish@19.0.2
 * lite single-threaded WASM served by the vite plugin), run in the browser the
 * same way as e2e/stability.spec.ts: the page imports the app's own engine
 * module from the dev server; no test hook is added to the app.
 *
 * Rule (M2 section 3): in every positive example of every idea, each on-plan
 * move legal there is no worse than SANITY_MAX_LOSS_CP (50) cp below the
 * engine's best move. Fixed setting: SANITY_BUDGET (src/ideas/sanity.ts),
 * `go depth 18 movetime 20000` after Clear Hash; a search stopped by the time
 * cap before depth 18 fails. The setting is printed with the results.
 *
 * Files checked: every data/ideas/*.json (validated first) plus the TEST-ONLY
 * sample fixture src/ideas/fixtures/sample.test-only.json. A second test runs
 * the TEST-ONLY negative control src/ideas/fixtures/bad-move.test-only.json
 * and requires the harness to FAIL it, so a harness that passes everything is
 * caught.
 *
 * Off by default; run with `npm run ideas:sanity`.
 */
const RUN = process.env.IDEAS_SANITY === '1'
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const DATA_DIR = join(ROOT, 'data/ideas')
const SAMPLE = join(ROOT, 'src/ideas/fixtures/sample.test-only.json')
const BAD = join(ROOT, 'src/ideas/fixtures/bad-move.test-only.json')

function loadTargets(path: string, label: string): SanityTarget[] {
  const r = validateIdeasFile(JSON.parse(readFileSync(path, 'utf8')))
  if (!r.ok) throw new Error(`${label} is not valid:\n${r.errors.join('\n')}`)
  return sanityTargets(r.file, label)
}

/** The parts of src/engine/engine.ts `Engine` used inside the page. */
interface PageEngine {
  whenReady(): Promise<void>
  analyse(
    fen: string,
    budget: unknown,
  ): Promise<{ score: { cp: number } | { mate: number } | null; bestMove: { san: string } | null; depth: number; targetDepth?: number }>
  dispose(): void
}

/** Analyse each FEN once (deduplicated) with a fresh engine at SANITY_BUDGET. */
async function analyseAll(page: Page, fens: string[]): Promise<Map<string, EngineResult>> {
  const unique = [...new Set(fens)]
  const results = await page.evaluate(
    async ({ fens, budget }) => {
      const browser = '/src/engine/browser.ts'
      const { createBrowserEngine } = (await import(/* @vite-ignore */ browser)) as { createBrowserEngine: () => PageEngine }
      const engine = createBrowserEngine()
      await engine.whenReady()
      const out: Array<[string, { score: unknown; bestMoveSan: string | null; depth: number; targetDepth?: number }]> = []
      for (const fen of fens) {
        const a = await engine.analyse(fen, budget)
        out.push([fen, { score: a.score, bestMoveSan: a.bestMove?.san ?? null, depth: a.depth, targetDepth: a.targetDepth }])
      }
      engine.dispose()
      return out
    },
    { fens: unique, budget: SANITY_BUDGET },
  )
  return new Map(results as Array<[string, EngineResult]>)
}

async function runHarness(page: Page, targets: SanityTarget[]) {
  const scores = await analyseAll(
    page,
    targets.flatMap((t) => [t.fen, t.fenAfter]),
  )
  console.log(`IDEAS SANITY setting: ${JSON.stringify(SANITY_BUDGET)} (go depth/movetime after Clear Hash), max loss ${SANITY_MAX_LOSS_CP} cp`)
  return targets.map((t) => {
    const before = scores.get(t.fen)!
    const after = scores.get(t.fenAfter)!
    const v = judgeTarget(t, before, after)
    const fmt = (r: EngineResult) => `${r.score === null ? 'null' : 'cp' in r.score ? `cp ${r.score.cp}` : `mate ${r.score.mate}`} d${r.depth}`
    console.log(
      `  ${v.pass ? 'PASS' : 'FAIL'} ${t.file} ${t.ideaId} positive[${t.exampleIndex}] ${t.san}: best ${before.bestMoveSan ?? '-'} (${fmt(before)}), after move ${fmt(after)}; ${v.reason}`,
    )
    return { t, v }
  })
}

test('real engine: every on-plan move in every positive example is within 50 cp of the best move', async ({ page }) => {
  test.skip(!RUN, 'run with npm run ideas:sanity')
  test.setTimeout(900_000)
  await page.goto('/?testBot=off#/explorer') // board only: the page itself starts no engine
  const dataFiles = existsSync(DATA_DIR) ? readdirSync(DATA_DIR).filter((f) => f.endsWith('.json')).sort() : []
  const targets = [
    ...dataFiles.flatMap((f) => loadTargets(join(DATA_DIR, f), `data/ideas/${f}`)),
    ...loadTargets(SAMPLE, 'src/ideas/fixtures/sample.test-only.json'),
  ]
  console.log(`IDEAS SANITY files: ${[...dataFiles.map((f) => `data/ideas/${f}`), 'src/ideas/fixtures/sample.test-only.json (TEST-ONLY)'].join(', ')}`)
  const out = await runHarness(page, targets)
  const failed = out.filter((x) => !x.v.pass)
  console.log(`IDEAS SANITY ${out.length} move(s), ${out.length - failed.length} PASS, ${failed.length} FAIL`)
  expect(out.length).toBeGreaterThan(0)
  expect(failed.map((x) => `${x.t.file} ${x.t.ideaId} ${x.t.san}: ${x.v.reason}`)).toEqual([])
})

test('real engine: negative control (TEST-ONLY fixture with a queen-losing on-plan move) is rejected', async ({ page }) => {
  test.skip(!RUN, 'run with npm run ideas:sanity')
  test.setTimeout(300_000)
  await page.goto('/?testBot=off#/explorer')
  const out = await runHarness(page, loadTargets(BAD, 'src/ideas/fixtures/bad-move.test-only.json (TEST-ONLY negative control)'))
  expect(out).toHaveLength(1)
  expect(out[0].v.pass, out[0].v.reason).toBe(false)
  expect(out[0].v.loss).not.toBeNull()
  expect(out[0].v.loss!).toBeGreaterThan(SANITY_MAX_LOSS_CP)
})
