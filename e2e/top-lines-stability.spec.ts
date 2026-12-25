import { Chess } from 'chess.js'
import { expect, test } from '@playwright/test'

/*
 * T-222 with the REAL Stockfish worker (stockfish@19.0.2 lite single-threaded
 * WASM, served by the vite plugin), part of `npm run test:stability` (off
 * unless STABILITY=1). The page imports the app's own modules from the dev
 * server, as e2e/stability.spec.ts does.
 *
 * 1. Determinism: the top-3 search (TOP_LINES_BUDGET, MultiPV 3, Clear Hash)
 *    of every position gives identical moves, evals and lines in 3 runs:
 *      run 1: a fresh engine, positions in order;
 *      run 2: the same engine again, reverse order;
 *      run 3: a fresh engine, with a strength-limited bot search and a
 *             classification analysis of another position before each search.
 * 2. Labels: the classification analyses (ANALYSIS_BUDGET) and the labels
 *    are identical with and without top-3 searches in between, both at the
 *    engine level (a complete and a stopped top-3 search before each
 *    analysis) and through GameSession (manual mode, the same moves, top-3
 *    on vs off, each move played while a top-3 search runs when there is
 *    one, so it is pre-empted).
 * The printed numbers are the measurement; nothing about the positions is
 * claimed in advance.
 */
const RUN = process.env.STABILITY === '1'

/** Positions as SAN move lists from the start (replayed with chess.js, not hand-typed FENs). */
const POSITIONS: Array<{ name: string; moves: string[] }> = [
  { name: 'start', moves: [] },
  { name: '1.e4', moves: ['e4'] },
  { name: '1.e4 e5 2.Nc3', moves: ['e4', 'e5', 'Nc3'] },
  { name: 'Vienna 2...Nf6 3.f4', moves: ['e4', 'e5', 'Nc3', 'Nf6', 'f4'] },
  { name: 'Vienna 2...Nc6 3.Bc4', moves: ['e4', 'e5', 'Nc3', 'Nc6', 'Bc4'] },
  { name: 'Italian 4.c3', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3'] },
  { name: 'KID 4.e4 d6', moves: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6'] },
  { name: 'QGD 3.Nc3 Nf6 4.Bg5', moves: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5'] },
  { name: 'Sicilian 5.Nc3 a6', moves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6'] },
  { name: '1.e4 e5 2.Qh5 Nc6 3.Bc4', moves: ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4'] },
  { name: '1.d4 d5 2.c4 Nf6 3.f3', moves: ['d4', 'd5', 'c4', 'Nf6', 'f3'] },
  { name: 'Scholar threat 3...Nf6', moves: ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6'] },
]

/** Moves judged by the label comparison (classification of every move, both sides). */
const LABEL_GAME = ['d4', 'd5', 'c4', 'Nf6', 'f3', 'e5', 'dxe5', 'Nfd7', 'cxd5', 'Nxe5', 'e4', 'Bc5', 'Nc3', 'O-O']

type PageScore = { cp?: number; mate?: number }
interface PageLine {
  uci: string
  san: string
  scoreStm: PageScore
  score: PageScore
  pv: string[]
}
interface PageEngine {
  whenReady(): Promise<void>
  analyse(fen: string, budget: unknown, options?: { multiPv?: number }): Promise<PageAnalysis>
  botMove(fen: string, elo: number, budget: unknown): Promise<unknown>
  cancel(): void
  dispose(): void
}
interface PageAnalysis {
  fen: string
  score: PageScore | null
  bestMove: { uci: string; san: string } | null
  pv: string[]
  depth: number
  targetDepth?: number
}

/** The parts of the app modules used inside the page (imported from the dev server). */
interface SessionModule {
  ANALYSIS_BUDGET: unknown
  TOP_LINES_BUDGET: unknown
  GameSession: new (o: { createEngine: () => PageEngine; botReplies: boolean; topLines: boolean }) => PageSession
}
interface PageSession {
  start(): void
  stop(): void
  subscribe(l: () => void): () => void
  userMove(san: string): unknown
  topLinesState(fen: string): 'ready' | 'searching' | 'none'
  feedbackFor(ply: number): { state: string; feedback: { kind: string; label?: string } } | null
  readonly game: { fen(): string }
}
interface TopLinesModule {
  TOP_LINES_COUNT: number
  topLinesResult(fen: string, a: PageAnalysis): { depth: number; lines: PageLine[] } | null
}
interface FeedbackModule {
  moveFeedback(input: unknown): { kind: string; label?: string }
}
const MODULES = {
  browser: '/src/engine/browser.ts',
  session: '/src/coach/session.ts',
  topLines: '/src/coach/topLines.ts',
  feedback: '/src/coach/feedback.ts',
}

const fenOf = (moves: string[]) => {
  const c = new Chess()
  for (const m of moves) c.move(m)
  return c.fen()
}
const fmt = (s: PageScore) => (s.cp !== undefined ? `${s.cp >= 0 ? '+' : ''}${(s.cp / 100).toFixed(2)}` : `${(s.mate ?? 0) < 0 ? '-' : ''}M${Math.abs(s.mate ?? 0)}`)

test('real engine: top-3 lines are identical across 3 runs', async ({ page }) => {
  test.skip(!RUN, 'run with npm run test:stability')
  test.setTimeout(600_000)
  await page.goto('/?testBot=off#/explorer') // board only: the page itself starts no engine
  const fens = POSITIONS.map((p) => ({ name: p.name, fen: fenOf(p.moves) }))
  type R = { name: string; ms: number; depth: number; lines: PageLine[] | null }
  const runs = await page.evaluate(
    async ({ fens, m }) => {
      const { createBrowserEngine } = (await import(/* @vite-ignore */ m.browser)) as { createBrowserEngine: () => PageEngine }
      const { ANALYSIS_BUDGET, TOP_LINES_BUDGET } = (await import(/* @vite-ignore */ m.session)) as SessionModule
      const { topLinesResult, TOP_LINES_COUNT } = (await import(/* @vite-ignore */ m.topLines)) as TopLinesModule
      const NOISE_FEN = 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4'
      const one = async (e: PageEngine, p: { name: string; fen: string }, noise: boolean): Promise<R> => {
        if (noise) {
          await e.botMove(NOISE_FEN, 1500, { movetimeMs: 200 })
          await e.analyse(NOISE_FEN, ANALYSIS_BUDGET)
        }
        const t0 = performance.now()
        const a = await e.analyse(p.fen, TOP_LINES_BUDGET, { multiPv: TOP_LINES_COUNT })
        const ms = performance.now() - t0
        const r = topLinesResult(p.fen, a)
        return { name: p.name, ms, depth: r ? r.depth : 0, lines: r ? r.lines : null }
      }
      const out: R[][] = []
      const e1 = createBrowserEngine()
      await e1.whenReady()
      const r1: R[] = []
      for (const p of fens) r1.push(await one(e1, p, false))
      const r2: R[] = []
      for (const p of [...fens].reverse()) r2.push(await one(e1, p, false))
      e1.dispose()
      const e3 = createBrowserEngine()
      await e3.whenReady()
      const r3: R[] = []
      for (const p of fens) r3.push(await one(e3, p, true))
      e3.dispose()
      out.push(r1, r2, r3)
      return out
    },
    { fens, m: MODULES },
  )

  const key = (r: R) => (r.lines ? r.lines.map((l) => `${l.uci} ${JSON.stringify(l.scoreStm)} ${l.pv.join(' ')}`).join(' | ') : 'none')
  const maps = runs.map((r) => new Map(r.map((x) => [x.name, x])))
  console.log(`TOPLINES positions ${fens.length}, runs 3 (1: fresh engine; 2: same engine, reverse order; 3: fresh engine, bot search + analysis in between)`)
  let same = 0
  for (const p of fens) {
    const xs = maps.map((m) => m.get(p.name)!)
    const ok = xs.every((x) => key(x) === key(xs[0]))
    if (ok) same++
    const shown = xs[0].lines ? xs[0].lines.map((l) => `${l.san} ${fmt(l.score)}`).join(', ') : 'none'
    console.log(
      `  ${p.name.padEnd(26)} ${ok ? 'SAME' : 'DIFFERENT'}  d${xs.map((x) => x.depth).join('/')}  ${xs.map((x) => x.ms.toFixed(0)).join('/')} ms  ${shown}  pv1: ${xs[0].lines?.[0].pv.join(' ') ?? '-'}`,
    )
    if (!ok) for (const [i, x] of xs.entries()) console.log(`    run ${i + 1}: ${key(x)}`)
  }
  const all = runs.flat()
  console.log(`TOPLINES identical in 3 runs: ${same}/${fens.length}; search time min ${Math.min(...all.map((x) => x.ms)).toFixed(0)} ms, max ${Math.max(...all.map((x) => x.ms)).toFixed(0)} ms`)

  expect(fens.length).toBeGreaterThanOrEqual(10)
  for (const p of fens) {
    const xs = maps.map((m) => m.get(p.name)!)
    expect(xs[0].lines, `${p.name}: a complete top-3 result`).not.toBeNull()
    expect(xs[0].lines!.length).toBe(3)
    for (const x of xs) expect(key(x), `${p.name}: identical in every run`).toBe(key(xs[0]))
  }
})

test('real engine: top-3 searches never change classification analyses or labels', async ({ page }) => {
  test.skip(!RUN, 'run with npm run test:stability')
  test.setTimeout(600_000)
  // The move list is legal (replayed here with chess.js, before any engine work).
  const replay = new Chess()
  const cases: Array<{ before: string; after: string; san: string }> = []
  for (const m of LABEL_GAME) {
    const before = replay.fen()
    const mv = replay.move(m)
    cases.push({ before, after: replay.fen(), san: mv.san })
  }
  await page.goto('/?testBot=off#/explorer')
  const result = await page.evaluate(
    async ({ moves, cases, mod }) => {
      const { createBrowserEngine } = (await import(/* @vite-ignore */ mod.browser)) as { createBrowserEngine: () => PageEngine }
      const { ANALYSIS_BUDGET, TOP_LINES_BUDGET, GameSession } = (await import(/* @vite-ignore */ mod.session)) as SessionModule
      const { TOP_LINES_COUNT } = (await import(/* @vite-ignore */ mod.topLines)) as TopLinesModule
      const { moveFeedback } = (await import(/* @vite-ignore */ mod.feedback)) as FeedbackModule
      const sig = (a: PageAnalysis) => JSON.stringify([a.score, a.bestMove, a.pv, a.depth, a.targetDepth ?? null])

      // (a) Engine level.
      const off = createBrowserEngine()
      const on = createBrowserEngine()
      await Promise.all([off.whenReady(), on.whenReady()])
      const engineRows: Array<{ san: string; same: boolean; labelOff: string; labelOn: string }> = []
      const withTop3 = async (fen: string) => {
        // a complete top-3 search, then one that is stopped after 50 ms (as a pre-emption does)
        await on.analyse(fen, TOP_LINES_BUDGET, { multiPv: TOP_LINES_COUNT })
        const p = on.analyse(fen, TOP_LINES_BUDGET, { multiPv: TOP_LINES_COUNT }).catch(() => null)
        await new Promise((r) => setTimeout(r, 50))
        on.cancel()
        await p
        return on.analyse(fen, ANALYSIS_BUDGET)
      }
      for (const c of cases) {
        const b0 = await off.analyse(c.before, ANALYSIS_BUDGET)
        const a0 = await off.analyse(c.after, ANALYSIS_BUDGET)
        const b1 = await withTop3(c.before)
        const a1 = await withTop3(c.after)
        const label = (before: PageAnalysis, after: PageAnalysis) => {
          const fb = moveFeedback({
            fenBefore: c.before,
            playedSan: c.san,
            move: c.san,
            book: { status: 'no-book-data', name: null, bookMoves: [] },
            before,
            after,
          })
          return fb.kind === 'evaluated' ? (fb.label ?? 'none') : 'not-evaluated'
        }
        engineRows.push({ san: c.san, same: sig(b0) === sig(b1) && sig(a0) === sig(a1), labelOff: label(b0, a0), labelOn: label(b1, a1) })
      }
      off.dispose()
      on.dispose()

      // (b) GameSession, manual mode (feedback for every move), top-3 on vs off.
      const playSession = async (topLines: boolean) => {
        const s = new GameSession({ createEngine: () => createBrowserEngine(), botReplies: false, topLines })
        s.start()
        const waitFor = (pred: () => boolean, ms = 30_000) =>
          new Promise<boolean>((resolve) => {
            if (pred()) return resolve(true)
            const t = setTimeout(() => {
              un()
              resolve(false)
            }, ms)
            const un = s.subscribe(() => {
              if (pred()) {
                clearTimeout(t)
                un()
                resolve(true)
              }
            })
          })
        let preempted = 0
        for (const m of moves) {
          if (topLines) {
            // Move while this position's top-3 search runs, so the move pre-empts it.
            const fen = s.game.fen()
            await waitFor(() => s.topLinesState(fen) !== 'none', 10_000)
            if (s.topLinesState(fen) === 'searching') preempted++
          }
          if (!s.userMove(m)) throw new Error(`move ${m} rejected`)
        }
        const n = moves.length
        await waitFor(() => {
          for (let p = 1; p <= n; p++) if (s.feedbackFor(p)?.state !== 'ready') return false
          return true
        }, 120_000)
        const labels: string[] = []
        for (let p = 1; p <= n; p++) {
          const f = s.feedbackFor(p)
          labels.push(f?.state === 'ready' ? (f.feedback.kind === 'evaluated' ? (f.feedback.label ?? 'none') : 'not-evaluated') : `missing:${f?.state}`)
        }
        s.stop()
        return { labels, preempted }
      }
      const sessionOff = await playSession(false)
      const sessionOn = await playSession(true)
      return { engineRows, sessionOff, sessionOn }
    },
    { moves: LABEL_GAME, cases, mod: MODULES },
  )

  console.log('TOPLINES-LABELS engine level (classification analyses with vs without top-3 searches before them)')
  for (const r of result.engineRows) console.log(`  ${r.san.padEnd(6)} analyses ${r.same ? 'SAME' : 'DIFFERENT'}  label off ${r.labelOff.padEnd(12)} on ${r.labelOn}`)
  console.log(`TOPLINES-LABELS session off: ${result.sessionOff.labels.join(' ')}`)
  console.log(`TOPLINES-LABELS session on:  ${result.sessionOn.labels.join(' ')}  (moves played during a running top-3 search: ${result.sessionOn.preempted}/${LABEL_GAME.length})`)

  for (const r of result.engineRows) {
    expect(r.same, `${r.san}: analyses identical`).toBe(true)
    expect(r.labelOn, `${r.san}: label`).toBe(r.labelOff)
  }
  expect(result.sessionOn.labels).toEqual(result.sessionOff.labels)
  for (const l of result.sessionOff.labels) expect(l.startsWith('missing')).toBe(false)
  expect(result.sessionOn.preempted).toBeGreaterThan(0)
})
