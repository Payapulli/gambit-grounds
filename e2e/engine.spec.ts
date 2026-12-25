import { Chess } from 'chess.js'
import { expect, test } from '@playwright/test'

/*
 * Real-engine check in the browser: the typed API (src/engine/browser.ts ->
 * Engine) driving stockfish@19.0.2 lite single-threaded in a Web Worker,
 * loaded via the vite dev server. No test hook is added to the app: the test
 * imports the engine module from the dev server inside the page.
 *
 * Budgets: the API defaults (movetime 1000 ms for both analyse and botMove).
 * Limits (T-104 AC6): bot reply < 3000 ms, analysis < 2000 ms per position.
 */
function fenAfter(san: string[]): string {
  const c = new Chess()
  for (const m of san) c.move(m)
  return c.fen()
}

const POSITIONS = [
  { name: 'start', fen: new Chess().fen() },
  { name: '1.e4 (Black to move)', fen: fenAfter(['e4']) },
  { name: '1.e4 e5 2.Nc3 Nf6 3.f4', fen: fenAfter(['e4', 'e5', 'Nc3', 'Nf6', 'f4']) },
  { name: '1.d4 d5 2.c4', fen: fenAfter(['d4', 'd5', 'c4']) },
]

interface Timing {
  name: string
  kind: 'analyse' | 'bot'
  elo?: number
  ms: number
  result: string
}

test('real Stockfish worker: botMove < 3 s and analyse < 2 s per position', async ({ page }) => {
  test.setTimeout(90_000)
  await page.goto('/#/explorer')
  const out = await page.evaluate(async (positions) => {
    const modulePath = '/src/engine/browser.ts'
    const { createBrowserEngine } = await import(/* @vite-ignore */ modulePath)
    const t0 = performance.now()
    const engine = createBrowserEngine()
    await engine.whenReady()
    const initMs = performance.now() - t0
    const range: { min: number; max: number } | null = engine.eloRange()
    if (!range) throw new Error('engine did not advertise UCI_Elo')
    const elos = [range.min, Math.round((range.min + range.max) / 2), range.max]
    const timings: Timing[] = []
    for (const p of positions) {
      const s = performance.now()
      const a = await engine.analyse(p.fen)
      timings.push({
        name: p.name,
        kind: 'analyse',
        ms: performance.now() - s,
        result: `${JSON.stringify(a.score)} depth ${a.depth} best ${a.bestMove?.san} pv ${a.pv.slice(0, 4).join(' ')}`,
      })
    }
    for (const p of positions) {
      for (const elo of elos) {
        const s = performance.now()
        const m = await engine.botMove(p.fen, elo)
        timings.push({ name: p.name, kind: 'bot', elo, ms: performance.now() - s, result: `${m.san} (${m.uci})` })
      }
    }
    engine.dispose()
    return { initMs, range, timings }
  }, POSITIONS)

  console.log(`engine init (uci + isready): ${out.initMs.toFixed(0)} ms; UCI_Elo range ${out.range.min}..${out.range.max}`)
  for (const t of out.timings) {
    const label = t.kind === 'bot' ? `bot elo ${t.elo}` : 'analyse'
    console.log(`${label.padEnd(14)} ${t.name.padEnd(26)} ${t.ms.toFixed(0).padStart(5)} ms  ${t.result}`)
  }

  expect(out.range).toEqual({ min: 1320, max: 3190 })
  for (const t of out.timings) {
    if (t.kind === 'analyse') expect(t.ms, `${t.kind} ${t.name}`).toBeLessThan(2000)
    else expect(t.ms, `${t.kind} ${t.elo} ${t.name}`).toBeLessThan(3000)
  }
  // The first request in a session also pays for engine start-up; keep that
  // within the bot limit too.
  const first = out.timings[0]
  expect(out.initMs + first.ms).toBeLessThan(3000)
})
