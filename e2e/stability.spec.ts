import { Chess } from 'chess.js'
import { expect, test } from '@playwright/test'

/*
 * T-202 label stability with the REAL Stockfish worker (stockfish@19.0.2 lite
 * single-threaded WASM, served by the vite plugin). The page imports the
 * app's own modules from the dev server (as e2e/engine.spec.ts does): the
 * browser engine, ANALYSIS_BUDGET (the classification limit) and
 * moveFeedback (the labels the UI shows). No test hook is added to the app.
 *
 * Every case is analysed in 3 runs:
 *   run 1: a fresh engine, cases in order;
 *   run 2: the same engine again, cases in reverse order;
 *   run 3: a fresh engine, with a strength-limited bot search on another
 *          position before each analysis (fills the hash with unrelated
 *          entries).
 * The labels must be identical in every run, and every analysis must reach
 * the target depth (a search stopped by the wall-clock cap would make the
 * comparison meaningless, so it fails the test instead).
 *
 * Off by default (about a minute of engine time); run with
 * `npm run test:stability`. It prints one line per case per run, plus the
 * mover-view scores, cp loss and the distance to the nearest label threshold,
 * so the output can be recorded as evidence. Nothing about the cases is
 * claimed in advance: the printed numbers are the measurement.
 */
const RUN = process.env.STABILITY === '1'

interface Case {
  name: string
  /** SAN moves from the start; the last one is the move being judged. */
  moves: string[]
}

/*
 * Cases: the acceptance-suite moves (e2e/acceptance.spec.ts) plus moves
 * chosen from a wider measured run (33 candidate moves, 2026-12-24, depth 18)
 * because their cp loss came out close to a label threshold. Whether a case
 * is near a threshold is computed from this run's output, not assumed.
 */
const CASES: Case[] = [
  { name: '1.e4 e5 2.Nf3', moves: ['e4', 'e5', 'Nf3'] },
  { name: '1.e4 e5 2.Qh5', moves: ['e4', 'e5', 'Qh5'] },
  { name: '1.d4 d5 2.c4 Nf6 3.f3', moves: ['d4', 'd5', 'c4', 'Nf6', 'f3'] },
  { name: '1.e4 e5 2.Qh5 Nc6 3.Qxe5+', moves: ['e4', 'e5', 'Qh5', 'Nc6', 'Qxe5+'] },
  { name: '1.f3 e5 2.g4', moves: ['f3', 'e5', 'g4'] },
  { name: '1.d4 d5 2.h4', moves: ['d4', 'd5', 'h4'] },
  { name: '1.f4', moves: ['f4'] },
  { name: '1.b4', moves: ['b4'] },
  { name: '1.g4', moves: ['g4'] },
  { name: '1.e4 e5 2.f3', moves: ['e4', 'e5', 'f3'] },
  { name: '1.e4 e5 2.Ke2', moves: ['e4', 'e5', 'Ke2'] },
  { name: '1.e4 e5 2.Ba6', moves: ['e4', 'e5', 'Ba6'] },
  { name: '1.e4 a5', moves: ['e4', 'a5'] },
  { name: '1.d4 f6', moves: ['d4', 'f6'] },
  { name: '1.e4 e5 2.Nf3 f6', moves: ['e4', 'e5', 'Nf3', 'f6'] },
]

interface CaseInput {
  name: string
  fenBefore: string
  fenAfter: string
  san: string
}

interface CaseResult {
  name: string
  label: string
  /** White-view scores as returned by the engine. */
  before: { cp?: number; mate?: number } | null
  after: { cp?: number; mate?: number } | null
  beforeDepth: number
  afterDepth: number
  /** Present when a search ended before the target depth. */
  cut: boolean
  ms: number
}

/** The parts of src/engine/engine.ts `Engine` used inside the page. */
interface PageEngine {
  whenReady(): Promise<void>
  analyse(
    fen: string,
    budget: unknown,
  ): Promise<{ score: { cp?: number; mate?: number } | null; depth: number; targetDepth?: number }>
  botMove(fen: string, elo: number, budget: unknown): Promise<unknown>
  dispose(): void
}

const RUNS = 3

/** Winning-chances model (src/coach/classify.ts, from lila/scalachess). */
const MULT = -0.00368208
const wc = (cp: number) => Math.min(1, Math.max(-1, 2 / (1 + Math.exp(MULT * cp)) - 1))
/** cp value whose winning chances are `y` (inverse of wc for -1 < y < 1). */
const wcInv = (y: number) => Math.log(2 / (y + 1) - 1) / MULT
const THRESHOLDS: Array<[string, number]> = [
  ['inaccuracy', 0.1],
  ['mistake', 0.2],
  ['blunder', 0.3],
]

function inputs(): CaseInput[] {
  return CASES.map((c) => {
    const g = new Chess()
    for (const m of c.moves.slice(0, -1)) g.move(m)
    const fenBefore = g.fen()
    const mv = g.move(c.moves[c.moves.length - 1])
    return { name: c.name, fenBefore, fenAfter: g.fen(), san: mv.san }
  })
}

test('real engine: classification labels are identical across 3 runs', async ({ page }) => {
  test.skip(!RUN, 'run with npm run test:stability')
  test.setTimeout(600_000)
  await page.goto('/?testBot=off#/explorer') // board only: the page itself starts no engine
  const cases = inputs()
  const runs = await page.evaluate(
    async ({ cases, runs }) => {
      const browser = '/src/engine/browser.ts'
      const feedback = '/src/coach/feedback.ts'
      const session = '/src/coach/session.ts'
      const { createBrowserEngine } = (await import(/* @vite-ignore */ browser)) as { createBrowserEngine: () => PageEngine }
      const { moveFeedback } = await import(/* @vite-ignore */ feedback)
      const { ANALYSIS_BUDGET } = await import(/* @vite-ignore */ session)
      const NOISE_FEN = 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4'
      const one = async (engine: PageEngine, c: CaseInput, noise: boolean): Promise<CaseResult> => {
        const t0 = performance.now()
        if (noise) await engine.botMove(NOISE_FEN, 1500, { movetimeMs: 200 })
        const before = await engine.analyse(c.fenBefore, ANALYSIS_BUDGET)
        if (noise) await engine.botMove(NOISE_FEN, 2500, { movetimeMs: 200 })
        const after = await engine.analyse(c.fenAfter, ANALYSIS_BUDGET)
        const fb = moveFeedback({
          fenBefore: c.fenBefore,
          playedSan: c.san,
          move: c.san,
          book: { status: 'no-book-data', name: null, bookMoves: [] },
          before,
          after,
        })
        return {
          name: c.name,
          label: fb.kind === 'evaluated' ? fb.label : 'not-evaluated',
          before: before.score,
          after: after.score,
          beforeDepth: before.depth,
          afterDepth: after.depth,
          cut: before.targetDepth !== undefined || after.targetDepth !== undefined,
          ms: performance.now() - t0,
        }
      }
      const out: CaseResult[][] = []
      const e1 = createBrowserEngine()
      await e1.whenReady()
      const r1: CaseResult[] = []
      for (const c of cases) r1.push(await one(e1, c, false))
      out.push(r1)
      const r2: CaseResult[] = []
      for (const c of [...cases].reverse()) r2.push(await one(e1, c, false))
      out.push(r2)
      e1.dispose()
      const e3 = createBrowserEngine()
      await e3.whenReady()
      const r3: CaseResult[] = []
      for (const c of cases) r3.push(await one(e3, c, true))
      out.push(r3)
      e3.dispose()
      return out.slice(0, runs).map((r) => r)
    },
    { cases, runs: RUNS },
  )

  const byName = (r: CaseResult[]) => new Map(r.map((x) => [x.name, x]))
  const maps = runs.map(byName)
  const fmt = (s: { cp?: number; mate?: number } | null) => (s === null ? 'null' : s.cp !== undefined ? `cp ${s.cp}` : `mate ${s.mate}`)
  for (const [i, r] of runs.entries()) {
    console.log(`STABILITY run ${i + 1} (${['fresh engine, in order', 'same engine, reverse order', 'fresh engine, bot searches in between'][i]})`)
    for (const c of cases) {
      const x = byName(r).get(c.name)!
      console.log(
        `  RUN${i + 1} ${c.name.padEnd(28)} ${x.label.padEnd(13)} before ${fmt(x.before).padEnd(9)} d${x.beforeDepth}  after ${fmt(x.after).padEnd(9)} d${x.afterDepth}${x.cut ? '  CUT BY TIME CAP' : ''}  ${x.ms.toFixed(0)} ms`,
      )
    }
  }

  let near = 0
  console.log('STABILITY summary (scores from the mover\'s point of view, run 1)')
  for (const c of cases) {
    const labels = maps.map((m) => m.get(c.name)!.label)
    const x = maps[0].get(c.name)!
    const moverWhite = new Chess(inputs().find((i) => i.name === c.name)!.fenBefore).turn() === 'w'
    const sign = moverWhite ? 1 : -1
    let detail = 'mate score involved: no cp threshold'
    if (x.before?.cp !== undefined && x.after?.cp !== undefined) {
      const b = x.before.cp * sign
      const a = x.after.cp * sign
      const dists = THRESHOLDS.map(([name, t]) => {
        const y = wc(b) - t
        return y <= -1 ? null : { name, dist: Math.abs(a - wcInv(y)), lossAt: Math.round(b - wcInv(y)) }
      }).filter((d): d is { name: string; dist: number; lossAt: number } => d !== null)
      const nearest = dists.reduce((m, d) => (d.dist < m.dist ? d : m))
      const isNear = nearest.dist <= 15
      if (isNear) near++
      detail = `before ${b} after ${a} loss ${b - a} cp; nearest threshold ${nearest.name} at loss ${nearest.lossAt} cp, distance ${nearest.dist.toFixed(1)} cp${isNear ? ' (NEAR, <= 15 cp)' : ''}`
    }
    console.log(`  ${c.name.padEnd(28)} labels ${labels.join(' / ').padEnd(40)} ${labels.every((l) => l === labels[0]) ? 'SAME' : 'DIFFERENT'}  ${detail}`)
  }
  console.log(`STABILITY cases ${cases.length}, near a threshold (<= 15 cp): ${near}`)

  for (const c of cases) {
    const labels = maps.map((m) => m.get(c.name)!.label)
    expect(new Set(labels).size, `labels for ${c.name}: ${labels.join(', ')}`).toBe(1)
    for (const m of maps) expect(m.get(c.name)!.cut, `${c.name} stopped by the time cap`).toBe(false)
  }
  expect(cases.length).toBeGreaterThanOrEqual(10)
  expect(near).toBeGreaterThanOrEqual(3)
})
