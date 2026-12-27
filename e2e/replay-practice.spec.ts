import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { Chess } from 'chess.js'

/*
 * T-653: Replay of a finished daily line is practice. It changes nothing in
 * the stored progress (ratings, schedule, streak, session, attempts), even
 * with a mistake, and shows only "Practice finished, N of M moves right".
 * Real engine, fixed date, empty localStorage.
 */
interface Item {
  key: string
  main: string
  accepted: string[]
}
const ITEMS = new Map<string, Item>()
for (const id of ['vienna', 'kings-indian', 'caro-kann']) {
  const t = JSON.parse(readFileSync(`data/repertoire/${id}.tree.json`, 'utf8')) as { items: Item[] }
  for (const i of t.items) ITEMS.set(i.key, i)
}
const key = (fen: string) => fen.split(' ').slice(0, 4).join(' ')
const DELIBERATE = ['g2g4', 'b2b4', 'h2h4', 'a2a3', 'h2h3', 'g7g5', 'b7b5', 'h7h5', 'a7a6', 'h7h6']

async function boardFen(page: Page): Promise<string> {
  const sans = await page.locator('[data-testid^="drill-ply-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-san') ?? ''))
  const c = new Chess()
  for (const s of sans) c.move(s)
  return c.fen()
}

/** Plays the open drill to its result card; one deliberate wrong move at your `mistakeAt`-th move (0-based) when set. */
async function playDrill(page: Page, mistakeAt: number | null): Promise<void> {
  const next = page.locator('[data-testid="drill-status"][data-phase="your-turn"], [data-testid="drill-status"][data-phase="correcting"], [data-testid="drill-summary"], [data-testid="drill-practice-result"]').first()
  let k = 0
  for (;;) {
    await next.waitFor({ timeout: 20_000 })
    if ((await page.getByTestId('drill-summary').count()) + (await page.getByTestId('drill-practice-result').count()) > 0) return
    const phase = await page.getByTestId('drill-status').getAttribute('data-phase')
    if (phase === 'correcting') {
      await page.getByTestId('drill-continue').click()
      continue
    }
    if (phase !== 'your-turn') continue
    const fen = await boardFen(page)
    const item = ITEMS.get(key(fen))
    expect(item, `position ${fen} is a line item`).toBeDefined()
    const chess = new Chess(fen)
    let uci: string
    if (k === mistakeAt) {
      const legal = chess.moves({ verbose: true })
      const pick = DELIBERATE.map((u) => legal.find((m) => `${m.from}${m.to}` === u)).find((m) => m && !item!.accepted.includes(m.san) && m.san !== item!.main)
      expect(pick, 'a deliberate non-accepted move').toBeDefined()
      uci = `${pick!.from}${pick!.to}`
    } else {
      const m = chess.move(item!.main)
      uci = `${m.from}${m.to}`
    }
    k++
    const before = await page.locator('[data-testid^="drill-ply-"]').count()
    await page.getByTestId(`square-${uci.slice(0, 2)}`).click()
    await page.getByTestId(`square-${uci.slice(2, 4)}`).click()
    await expect
      .poll(async () => (await page.locator('[data-testid^="drill-ply-"]').count()) !== before || (await page.getByTestId('drill-summary').count()) + (await page.getByTestId('drill-practice-result').count()) > 0, { timeout: 20_000 })
      .toBe(true)
  }
}

const stored = (page: Page) => page.evaluate(() => localStorage.getItem('gambit-grounds.progress'))

test('Replay is practice: a mistake in it changes no rating, schedule, streak or session', async ({ page }) => {
  test.setTimeout(300_000)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/?daily&testDate=2026-12-25')
  await expect(page.getByTestId('daily-date')).toContainText('2026-12-25')
  const ids = await page.locator('[data-testid^="daily-opening-"]').evaluateAll((els) => els.map((e) => (e.getAttribute('data-testid') ?? '').replace('daily-opening-', '')))
  expect(ids.length).toBeGreaterThanOrEqual(1)
  await page.getByTestId('daily-start').click()
  await playDrill(page, 1)
  for (let i = 1; i < ids.length; i++) {
    await page.getByTestId('drill-next').click()
    await playDrill(page, null)
  }
  await page.getByTestId('drill-next').click()
  await expect(page.getByTestId('daily-done-today')).toBeVisible()
  const rating = await page.getByTestId('daily-rating').getAttribute('data-value')
  const change = await page.getByTestId('daily-rating-change').textContent()
  const before = await stored(page)

  // Replay from the finish screen, with a mistake.
  await page.getByTestId(`replay-${ids[0]}`).click()
  await expect(page.getByTestId('drill-practice-label')).toContainText('Practice, does not count')
  await playDrill(page, 1)
  await expect(page.getByTestId('drill-practice-counts')).toContainText(/Practice finished, \d+ of \d+ moves right/)
  await expect(page.getByTestId('drill-summary')).toHaveCount(0)
  await expect(page.getByTestId('drill-rating')).toHaveCount(0)
  expect(await stored(page)).toBe(before)

  // Replay again, then back to the finish screen: unchanged.
  await page.getByTestId('drill-replay-again').click()
  await expect(page.getByTestId('drill-practice-label')).toBeVisible()
  await playDrill(page, null)
  await page.getByTestId('drill-practice-back').click()
  await expect(page.getByTestId('daily-done-today')).toBeVisible()
  await expect(page.getByTestId('daily-rating')).toHaveAttribute('data-value', rating ?? '')
  await expect(page.getByTestId('daily-rating-change')).toHaveText(change ?? '')
  expect(await stored(page)).toBe(before)

  // A reload mid-practice drops it and counts nothing.
  await page.getByTestId(`replay-${ids[0]}`).click()
  await page.getByTestId('drill-status').waitFor()
  await page.reload()
  await expect(page.getByTestId('daily-done-today')).toBeVisible()
  expect(await stored(page)).toBe(before)
})
