import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { Chess } from 'chess.js'
import { ordinaryLinesOnly } from './ordinaryLines'

test.beforeEach(async ({ page }) => ordinaryLinesOnly(page)) // ordinary lines only; unusual replies: unusual-replies.spec.ts (T-662)

/*
 * T-604: the Daily Lines redesign, with the REAL engine (as drill.spec.ts and
 * m4-acceptance.spec.ts do; the day is fixed with ?testDate, localStorage
 * starts empty, data is synthetic). One session per viewport:
 *   start screen (rating, streak, openings with status, one Start button, no
 *   moves) -> drill screen (one prompt, dots, Exit keeps progress) -> a wrong
 *   move shows the mistake card -> result card with Next -> finish screen
 *   (rating change, 'Come back tomorrow') -> reload on each screen.
 */
interface Item {
  key: string
  main: string
  accepted: string[]
}
const TREE_IDS = ['vienna', 'kings-indian', 'caro-kann']
const ITEMS = new Map<string, Item>()
for (const id of TREE_IDS) {
  const t = JSON.parse(readFileSync(`data/repertoire/${id}.tree.json`, 'utf8')) as { items: Item[] }
  for (const i of t.items) ITEMS.set(i.key, i)
}
const key = (fen: string) => fen.split(' ').slice(0, 4).join(' ')
const DATE = '2026-12-25'
const DELIBERATE = ['g2g4', 'b2b4', 'h2h4', 'a2a3', 'h2h3', 'g7g5', 'b7b5', 'h7h5', 'a7a6', 'h7h6']
const SHOTS = 'docs/screenshots'
const KEY = 'gambit-grounds.progress'
/** A move written the way a line is: "1.", "2...", "e4", "Nc3", "O-O". The start screen must never show any. */
const MOVE_TEXT = /\b\d+\.{1,3}\s?[a-hKQRBNO]|\b[KQRBN][a-h][1-8]\b|\b[a-h][1-8]\b|\bO-O/

async function boardFen(page: Page): Promise<string> {
  const sans = await page.locator('[data-testid^="drill-ply-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-san') ?? ''))
  const c = new Chess()
  for (const s of sans) c.move(s)
  return c.fen()
}

/**
 * Plays the open drill to its result card: the main move everywhere, except a
 * deliberate move at your `mistakeAt`-th move (0-based). `onMiss` runs while the
 * mistake card is up (before Continue takes the move back).
 */
async function playDrill(page: Page, mistakeAt: number | null, onMiss?: () => Promise<void>): Promise<number> {
  const status = page.getByTestId('drill-status')
  const ready = page.locator('[data-testid="drill-status"][data-phase="your-turn"], [data-testid="drill-status"][data-phase="correcting"], [data-testid="drill-summary"]').first()
  let k = 0
  let missed = false
  for (;;) {
    await ready.waitFor({ timeout: 20_000 })
    if (await page.getByTestId('drill-summary').count()) break
    const phase = await status.getAttribute('data-phase')
    if (phase === 'correcting') {
      await onMiss?.()
      await page.getByTestId('drill-continue').click()
      continue
    }
    const fen = await boardFen(page)
    const item = ITEMS.get(key(fen))
    expect(item, `position ${fen} is a line item`).toBeDefined()
    const chess = new Chess(fen)
    let uci: string
    if (k === mistakeAt && !missed) {
      missed = true
      const legal = chess.moves({ verbose: true })
      const pick = DELIBERATE.map((u) => legal.find((m) => `${m.from}${m.to}` === u)).find((m) => m && !item!.accepted.includes(m.san) && m.san !== item!.main)
      expect(pick, 'a deliberate non-accepted move').toBeDefined()
      uci = `${pick!.from}${pick!.to}`
    } else {
      const m = chess.move(item!.main)
      uci = `${m.from}${m.to}`
      k++
    }
    const before = await page.locator('[data-testid^="drill-ply-"]').count()
    await page.getByTestId(`square-${uci.slice(0, 2)}`).click()
    await page.getByTestId(`square-${uci.slice(2, 4)}`).click()
    await expect
      .poll(async () => (await page.locator('[data-testid^="drill-ply-"]').count()) !== before || (await page.getByTestId('drill-summary').count()) > 0 || (await status.getAttribute('data-phase')) === 'correcting', { timeout: 20_000 })
      .toBe(true)
    if (k === mistakeAt && missed) k++ // the missed move counts as the answered move
  }
  return k
}

async function expectStartScreen(page: Page, opts: { continuing: boolean }) {
  await expect(page.getByRole('heading', { name: 'Daily Lines', exact: true })).toBeVisible()
  await expect(page.getByTestId('daily-rating')).toHaveAttribute('data-value', /^\d+$/)
  await expect(page.getByTestId('daily-streak')).toBeVisible()
  await expect(page.locator('[data-testid^="daily-opening-"]')).toHaveCount(TREE_IDS.length)
  await expect(page.getByTestId('daily-start')).toHaveCount(1)
  await expect(page.getByTestId('daily-start')).toContainText(opts.continuing ? 'Continue' : 'Start')
  await expect(page.getByTestId('drill')).toHaveCount(0)
  await expect(page.locator('[data-testid^="drill-ply-"]')).toHaveCount(0)
  await expect(page.getByTestId('board')).toHaveCount(0)
  expect(await page.getByTestId('daily-lines').innerText()).not.toMatch(MOVE_TEXT)
}

for (const vp of [
  { name: '1280x720', width: 1280, height: 720, suffix: '1280' },
  { name: '390x844', width: 390, height: 844, suffix: '390' },
]) {
  test(`Daily Lines redesign at ${vp.name}: start, drill, mistake card, result, finish, reload on each (T-604)`, async ({ page }) => {
    test.setTimeout(420_000)
    await page.setViewportSize({ width: vp.width, height: vp.height })
    const shot = (n: string) => page.screenshot({ path: `${SHOTS}/m4c-daily-${n}-${vp.suffix}.png`, fullPage: true })
    const url = `/?daily&testDate=${DATE}`
    const noHorizontalScroll = async () =>
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'no horizontal overflow').toBe(true)

    // (1) Start screen: rating (number only), streak, openings with status, one Start button, no moves.
    await page.goto(url)
    await expectStartScreen(page, { continuing: false })
    await expect(page.getByTestId('daily-rating')).toHaveText('1000')
    await expect(page.getByTestId('daily-streak')).toHaveAttribute('data-value', '0')
    for (const id of TREE_IDS) await expect(page.getByTestId(`daily-status-${id}`)).toHaveText('Not started')
    await noHorizontalScroll()
    await shot('start')

    // (5a) Reload on the start screen: the same screen.
    await page.reload()
    await expectStartScreen(page, { continuing: false })

    // (2) Drill screen: one prompt, dots (not moves), Exit keeps progress.
    await page.getByTestId('daily-start').click()
    const status = page.getByTestId('drill-status')
    await expect(status).toHaveAttribute('data-phase', 'your-turn', { timeout: 20_000 })
    await expect(status).toHaveText('Your move')
    await expect(page.getByTestId('drill-title')).toContainText(/you play (White|Black)/)
    await expect(page.getByTestId('board')).toBeVisible()
    await expect(page.locator('[data-testid="drill-status"]')).toHaveCount(1)
    const dots = page.locator('[data-testid="drill-dots"] .drill-dot')
    const total = await dots.count()
    expect(total).toBeGreaterThanOrEqual(3)
    await expect(page.locator('.drill-dot[data-state="current"]')).toHaveCount(1)
    await expect(page.locator('.drill-dot[data-state="done"]')).toHaveCount(0)
    for (const t of await dots.allInnerTexts()) expect(t, 'a dot shows no move').not.toMatch(MOVE_TEXT)
    await expect(page.getByTestId('drill-leave')).toBeVisible()
    await expect(page.getByRole('tab')).toHaveCount(0)
    await noHorizontalScroll()

    // The first move (the tree's main move): one dot done, the next current.
    const firstId = (await page.getByTestId('drill').getAttribute('data-opening'))!
    const firstFen = await boardFen(page)
    const m0 = new Chess(firstFen).move(ITEMS.get(key(firstFen))!.main)
    await page.getByTestId(`square-${m0.from}`).click()
    await page.getByTestId(`square-${m0.to}`).click()
    await expect(page.locator('.drill-dot[data-state="done"]')).toHaveCount(1, { timeout: 20_000 })
    await expect(status).toHaveAttribute('data-phase', /your-turn|done/, { timeout: 20_000 })
    await expect(page.getByTestId('drill-feedback')).toHaveAttribute('data-state', 'correct')
    await shot('drill')

    // Exit keeps progress: the start screen shows In progress and Continue; Continue resumes with the dot done.
    await page.getByTestId('drill-leave').click()
    await expectStartScreen(page, { continuing: true })
    await expect(page.getByTestId(`daily-status-${firstId}`)).toHaveText('In progress')
    await page.getByTestId('daily-start').click()
    await expect(status).toHaveAttribute('data-phase', 'your-turn', { timeout: 20_000 })
    await expect(page.locator('.drill-dot[data-state="done"]')).toHaveCount(1)

    // (5b) Reload mid-drill: the same drill, same moves, same progress.
    const sansBefore = await page.locator('[data-testid^="drill-ply-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-san')))
    await page.reload()
    await expect(status).toHaveAttribute('data-phase', 'your-turn', { timeout: 20_000 })
    expect(await page.locator('[data-testid^="drill-ply-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-san')))).toEqual(sansBefore)
    await expect(page.locator('.drill-dot[data-state="done"]')).toHaveCount(1)

    // (3) Play the line with a wrong move at your 2nd move: the mistake card; then (4) the result card with Next.
    let sawMiss = false
    const miss = async () => {
      sawMiss = true
      await expect(page.getByTestId('drill-feedback')).toHaveAttribute('data-state', /playable|mistake/)
      await expect(page.getByTestId('drill-line').filter({ hasText: 'Your repertoire' }).first()).toBeVisible({ timeout: 15_000 })
      await expect(page.getByTestId('drill-continue')).toBeVisible()
      await expect(page.locator('.drill-dot[data-result="mistake"], .drill-dot[data-result="playable"]')).toHaveCount(1)
    }
    await playDrill(page, 1, miss)
    expect(sawMiss, 'the mistake card was shown').toBe(true)
    await expect(page.getByTestId('drill-summary')).toBeVisible()
    await expect(page.getByTestId('drill-counts')).toBeVisible()
    await expect(page.getByTestId('drill-next')).toHaveText('Next opening')
    await expect(page.getByTestId('drill-leave')).toHaveCount(0)

    // Next goes on to the next opening of today; it is a fresh drill.
    await page.getByTestId('drill-next').click()
    await expect(page.getByTestId('drill')).not.toHaveAttribute('data-opening', firstId)
    await expect(status).toHaveAttribute('data-phase', 'your-turn', { timeout: 20_000 })
    await playDrill(page, null)
    await expect(page.getByTestId('drill-next')).toHaveText('Next opening')
    await page.getByTestId('drill-next').click()
    await expect(status).toHaveAttribute('data-phase', 'your-turn', { timeout: 20_000 })
    await playDrill(page, null)
    // The last opening: the button reads Finish.
    await expect(page.getByTestId('drill-next')).toHaveText('Finish')
    await expect(page.getByTestId('drill-overall')).toBeVisible()
    await page.getByTestId('drill-next').click()

    // (4) Finish screen: rating change, what to review, Come back tomorrow.
    const finish = async () => {
      await expect(page.getByTestId('daily-done-today')).toContainText('Come back tomorrow for new lines')
      await expect(page.getByTestId('daily-rating-change')).toContainText(/Rating change today: [+-]?\d+/)
      await expect(page.getByTestId('daily-review-summary')).toBeVisible()
      await expect(page.getByTestId('daily-start')).toHaveCount(0)
      await expect(page.getByTestId('drill')).toHaveCount(0)
      for (const id of TREE_IDS) await expect(page.getByTestId(`daily-opening-${id}`)).toHaveAttribute('data-done', 'true')
    }
    await finish()
    await noHorizontalScroll()
    const rating = Number(await page.getByTestId('daily-rating').getAttribute('data-value'))
    const doc = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), KEY)
    expect(doc.session.completed).toBe(true)
    expect(doc.session.overallChange).toBeTruthy()
    await shot('finish')

    // (5c) Reload on the finish screen, and reopening the page the same day: the finish screen, not a new drill, same rating.
    await page.reload()
    await finish()
    expect(Number(await page.getByTestId('daily-rating').getAttribute('data-value'))).toBe(rating)
    await page.goto(url)
    await finish()
    const after = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), KEY)
    expect(after.attempts).toHaveLength(doc.attempts.length)
  })
}
