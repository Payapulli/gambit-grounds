import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { Chess } from 'chess.js'
import { ordinaryLinesOnly } from './ordinaryLines'

test.beforeEach(async ({ page }) => ordinaryLinesOnly(page)) // ordinary lines only; unusual replies: unusual-replies.spec.ts (T-662)

/*
 * T-417: keyboard use of Daily Lines (drill, review) and the Repertoire
 * drill-down, focus on the page heading after a route change, visible focus
 * rings, axe at 1280x720 and 390x844. The real engine is the opponent; the day
 * is fixed with ?testDate. No mouse: Tab / Shift+Tab, Enter, Space; a board
 * square is focused with the roving tab stop (focus()) and activated with Enter.
 */
interface Item {
  key: string
  main: string
}
const ITEMS = new Map<string, Item>()
for (const id of ['vienna', 'kings-indian', 'caro-kann']) {
  const t = JSON.parse(readFileSync(`data/repertoire/${id}.tree.json`, 'utf8')) as { items: Item[] }
  for (const i of t.items) ITEMS.set(i.key, i)
}
const key = (fen: string) => fen.split(' ').slice(0, 4).join(' ')
const DATE = '2026-12-25'

const activeTestId = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? '')

/** Presses Tab until the element with this test id has focus (keyboard-only navigation). */
async function tabTo(page: Page, testId: string, max = 80) {
  for (let i = 0; i < max; i++) {
    if ((await activeTestId(page)) === testId) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`Tab never reached ${testId}`)
}

async function boardFen(page: Page): Promise<string> {
  const sans = await page.locator('[data-testid^="drill-ply-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-san') ?? ''))
  const c = new Chess()
  for (const s of sans) c.move(s)
  return c.fen()
}

async function keyboardMove(page: Page, from: string, to: string) {
  await page.getByTestId(`square-${from}`).focus()
  await page.keyboard.press('Enter')
  await page.getByTestId(`square-${to}`).focus()
  await page.keyboard.press('Space')
}

async function playDrillWithKeyboard(page: Page) {
  const next = page.locator('[data-testid="drill-status"][data-phase="your-turn"], [data-testid="drill-summary"], [data-testid="review"]').first()
  for (;;) {
    await next.waitFor({ timeout: 20_000 })
    if (!(await page.getByTestId('drill-status').count())) break
    if ((await page.getByTestId('drill-status').getAttribute('data-phase')) !== 'your-turn') break
    const fen = await boardFen(page)
    const item = ITEMS.get(key(fen))
    expect(item, `position ${fen} is a line item`).toBeDefined()
    const m = new Chess(fen).move(item!.main)
    const before = await page.locator('[data-testid^="drill-ply-"]').count()
    await keyboardMove(page, m.from, m.to)
    await expect
      .poll(async () => (await page.locator('[data-testid^="drill-ply-"]').count()) !== before || (await page.getByTestId('drill-summary').count()) + (await page.getByTestId('review').count()) > 0, { timeout: 20_000 })
      .toBe(true)
  }
}

async function axeSeriousOrCritical(page: Page, scope: string) {
  const r = await new AxeBuilder({ page }).include(scope).analyze()
  const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(bad.map((v) => `${v.id}: ${v.help} ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}`)).toEqual([])
}

const focusRing = (page: Page, testId: string) =>
  page.getByTestId(testId).evaluate((el) => {
    const s = getComputedStyle(el)
    return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) }
  })

test('Home: plain Daily Lines copy, axe clean at 1280x720 and 390x844, focus rings on nav and buttons', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(`/?testDate=${DATE}`)
  await expect(page.getByTestId('daily-lines')).toBeVisible()
  await expect(page.getByTestId('daily-intro')).toContainText('Daily Lines')
  await expect(page.getByTestId('daily-intro')).toContainText("Today's openings and your streak")
  await expect(page.getByTestId('daily-streak')).toBeVisible()
  await axeSeriousOrCritical(page, 'main')

  await tabTo(page, 'nav-repertoire')
  expect((await focusRing(page, 'nav-repertoire')).style).not.toBe('none')
  await tabTo(page, 'daily-start')
  const ring = await focusRing(page, 'daily-start')
  expect(ring.style).not.toBe('none')
  expect(ring.width).toBeGreaterThanOrEqual(2)

  await page.setViewportSize({ width: 390, height: 844 })
  await axeSeriousOrCritical(page, 'main')
  await page.screenshot({ path: 'docs/screenshots/m4b-home-390.png', fullPage: true })
})

test('Keyboard only: full drill, review, repertoire drill-down; focus lands on the page heading', async ({ page }) => {
  test.setTimeout(300_000)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/?testDate=${DATE}`)
  await expect(page.getByTestId('daily-lines')).toBeVisible()
  const ids = await page.locator('[data-testid^="daily-opening-"]').evaluateAll((els) => els.map((e) => (e.getAttribute('data-testid') ?? '').replace('daily-opening-', '')))
  expect(ids.length).toBeGreaterThanOrEqual(1)

  // Every opening is started with Tab + Enter and played with the keyboard.
  for (const [n, id] of ids.entries()) {
    await tabTo(page, n > 0 ? 'drill-next' : 'daily-start')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('drill')).toHaveAttribute('data-opening', id)
    await playDrillWithKeyboard(page)
  }

  // Finish and the Review button are reached by keyboard; the Review is operable by keyboard.
  await tabTo(page, 'drill-next')
  await page.keyboard.press('Enter')
  await tabTo(page, 'open-review')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('review')).toBeVisible({ timeout: 20_000 })
  await tabTo(page, 'review-back')
  expect((await focusRing(page, 'review-back')).style).not.toBe('none')
  await page.setViewportSize({ width: 1280, height: 720 })
  await axeSeriousOrCritical(page, '[data-testid="review"]')
  await page.setViewportSize({ width: 390, height: 844 })
  await axeSeriousOrCritical(page, '[data-testid="review"]')
  await page.screenshot({ path: 'docs/screenshots/m4b-review-390.png', fullPage: true })
  await page.keyboard.press('Enter') // Back to Daily Lines
  await expect(page.getByTestId('daily-lines')).toBeVisible()

  // Route changes by keyboard: the page heading takes focus.
  await tabTo(page, 'nav-repertoire')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('repertoire')).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('repertoire-heading')

  // Repertoire drill-down with Space / Enter on the opening toggle.
  const first = ids[0]
  await tabTo(page, `repertoire-toggle-${first}`)
  expect((await focusRing(page, `repertoire-toggle-${first}`)).style).not.toBe('none')
  await page.keyboard.press('Space')
  await expect(page.getByTestId(`repertoire-toggle-${first}`)).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByTestId(`repertoire-lines-${first}`)).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId(`repertoire-toggle-${first}`)).toHaveAttribute('aria-expanded', 'false')
  await page.keyboard.press('Enter')
  await axeSeriousOrCritical(page, 'main')
  await page.setViewportSize({ width: 1280, height: 720 })
  await axeSeriousOrCritical(page, 'main')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: 'docs/screenshots/m4b-repertoire-390.png', fullPage: true })

  await tabTo(page, 'nav-explorer')
  await page.keyboard.press('Enter')
  await expect(page.locator('.game')).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.activeElement?.textContent?.trim())).toBe('Explorer')

  await tabTo(page, 'nav-daily')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('daily-heading')
})
