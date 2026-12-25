import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { Chess } from 'chess.js'

/*
 * T-215: latency out of book, with the REAL engine bot (no ?testBot) and the
 * real analysis engine. Targets (docs/milestones/MVP.md): bot reply < 3 s and
 * move feedback < 2 s.
 *
 * The user plays 1.d4 and then quiet moves chosen from a fixed preference
 * list (the first one that is legal and not a capture in the position the
 * bot left), so every user move is out of book (the app's book is the Vienna
 * Game, 1.e4). Each move is played as soon as the board accepts input: right
 * after the bot's reply appears, while the app's advance analysis of that
 * position is still running (the case where the reply could wait behind
 * analysis).
 *
 * Timing is measured inside the page (performance.now): from the pointerdown
 * of the click that completes the user's move to the first DOM change that
 * shows (a) the move's feedback label in the move list and (b) the bot's
 * reply in the move list. The measured times are printed as LATENCY lines.
 */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)

/** Quiet user moves in order of preference (from, to). */
const PREFERENCES: Array<[string, string]> = [
  ['h2', 'h4'],
  ['a2', 'a3'],
  ['g1', 'f3'],
  ['e2', 'e3'],
  ['c2', 'c3'],
  ['g2', 'g3'],
  ['b1', 'd2'],
  ['h4', 'h5'],
  ['a3', 'a4'],
  ['b2', 'b3'],
  ['f1', 'e2'],
  ['f1', 'd3'],
  ['e1', 'd2'],
  ['e1', 'f1'],
]

const USER_MOVES = 4

function pickMove(chess: Chess): [string, string] {
  for (const [from, to] of PREFERENCES) {
    const m = chess.moves({ verbose: true }).find((x) => x.from === from && x.to === to)
    if (m && !m.captured) return [from, to]
  }
  const any = chess.moves({ verbose: true })[0]
  if (!any) throw new Error('no legal move')
  return [any.from, any.to]
}

interface Times {
  click: number
  feedback: number
  reply: number
  label: string
}

test('real engine, out of book: bot reply < 3 s and feedback < 2 s when the user moves at once', async ({ page }) => {
  test.setTimeout(120_000)
  await playAndMeasure(page, false)
})

/*
 * T-222: the same with the top-3 search active (the app always runs it). Here
 * each user move is played only once the top-3 search of the position is
 * running (hidden test-only probe `top-lines-probe`, data-state
 * "searching"), so the move has to pre-empt it: the worst case for the
 * feedback. The start position's lines are awaited until ready first, which
 * shows the search completes in the app.
 */
test('real engine, out of book, top-3 search running: bot reply < 3 s and feedback < 2 s', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/#/explorer')
  const probe = page.getByTestId('top-lines-probe')
  await expect(probe).toHaveAttribute('data-state', 'ready', { timeout: 20_000 })
  const lines = (await probe.getAttribute('data-lines')) ?? ''
  console.log(`LATENCY-TOP3 start position lines: ${lines}`)
  expect(lines.split(' ').filter(Boolean)).toHaveLength(3)
  await playAndMeasure(page, true)
})

async function playAndMeasure(page: Page, duringTop3: boolean): Promise<void> {
  if (!duringTop3) await page.goto('/#/explorer')
  await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'your-move')
  const chess = new Chess()
  const results: Array<{ move: string; feedbackMs: number; replyMs: number; label: string }> = []
  let preempted = 0
  const tag = duringTop3 ? 'LATENCY-TOP3' : 'LATENCY'

  for (let i = 0; i < USER_MOVES; i++) {
    const ply = i * 2 + 1 // the user's move; the bot replies on ply + 1
    const [from, to] = i === 0 ? ['d2', 'd4'] : pickMove(chess)
    if (duringTop3 && i > 0) {
      // Wait until the top-3 search of this position is running (or, if it was very quick, done).
      const fen = chess.fen()
      await page.waitForFunction(
        (fen) => {
          const el = document.querySelector('[data-testid="top-lines-probe"]')
          return !!el && el.getAttribute('data-fen') === fen && el.getAttribute('data-state') !== 'none'
        },
        fen,
        { timeout: 15_000, polling: 5 },
      )
      if ((await page.getByTestId('top-lines-probe').getAttribute('data-state')) === 'searching') preempted++
    }
    const san = chess.move({ from, to }).san
    await sq(page, from).click()
    // Arm the in-page timers, then complete the move with the second click.
    await page.evaluate((ply) => {
      const w = window as unknown as { __latency: Times | null }
      const t: Times = { click: 0, feedback: 0, reply: 0, label: '' }
      w.__latency = t
      document.addEventListener('pointerdown', () => (t.click = performance.now()), { capture: true, once: true })
      const check = () => {
        const now = performance.now()
        const lab = document.querySelector(`[data-testid="move-label-${ply}"]`)
        if (!t.feedback && t.click && lab) {
          t.feedback = now
          t.label = lab.getAttribute('data-label') ?? ''
        }
        if (!t.reply && t.click && document.querySelector(`[data-testid="move-${ply + 1}"]`)) t.reply = now
        if (t.feedback && t.reply) obs.disconnect()
      }
      const obs = new MutationObserver(check)
      obs.observe(document.body, { subtree: true, childList: true, attributes: true })
    }, ply)
    await sq(page, to).click()
    await page.waitForFunction(
      () => {
        const t = (window as unknown as { __latency: Times | null }).__latency
        return !!t && t.feedback > 0 && t.reply > 0
      },
      null,
      { timeout: 15_000 },
    )
    const t = await page.evaluate(() => (window as unknown as { __latency: Times }).__latency)
    const reply = (await page.getByTestId(`move-${ply + 1}`).textContent())?.trim() ?? ''
    chess.move(reply) // keep the test's board in step with the app
    const feedbackMs = t.feedback - t.click
    const replyMs = t.reply - t.click
    results.push({ move: `${Math.ceil(ply / 2)}.${san}`, feedbackMs, replyMs, label: t.label })
    console.log(
      `${tag} ${Math.ceil(ply / 2)}.${san} (${t.label}): feedback ${feedbackMs.toFixed(0)} ms, bot reply ${replyMs.toFixed(0)} ms (${reply})`,
    )
    // Move again as soon as the board accepts input.
    await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'your-move')
  }

  const worst = (k: 'feedbackMs' | 'replyMs') => Math.max(...results.map((r) => r[k]))
  console.log(`${tag} worst: feedback ${worst('feedbackMs').toFixed(0)} ms, bot reply ${worst('replyMs').toFixed(0)} ms`)
  if (duringTop3) console.log(`${tag} moves played while a top-3 search was running: ${preempted}/${USER_MOVES - 1}`)
  for (const r of results) {
    expect(r.label, `${r.move} is out of book`).not.toBe('book')
    expect(r.feedbackMs, `feedback for ${r.move}`).toBeLessThan(2000)
    expect(r.replyMs, `bot reply to ${r.move}`).toBeLessThan(3000)
  }
  expect(results.filter((r) => r.label !== 'book').length).toBeGreaterThanOrEqual(3)
  if (duringTop3) expect(preempted).toBeGreaterThanOrEqual(1)
}
