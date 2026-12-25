import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

/*
 * T-302: Analysis panel with the real Stockfish worker: tab row, Analysis
 * switch, depth + engine name header, three line rows with eval badge and
 * chevron, opening strip. Manual mode (Bot replies off) shows lines at once.
 */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
const botToggle = (page: Page) => page.getByRole('switch', { name: 'Bot replies' })
const analysis = (page: Page) => page.getByRole('switch', { name: 'Analysis' })
const evals = (page: Page) => page.locator('[data-testid^="line-eval-"]')

async function mv(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

test.setTimeout(120000)

test('tab row: tablist/tab roles, Analysis active, Explore placeholder, Games disabled, arrow keys move between tabs', async ({ page }) => {
  await page.goto('/#/explorer')
  await expect(page.getByRole('tablist')).toBeVisible()
  const tabA = page.getByRole('tab', { name: 'Analysis' })
  const tabE = page.getByRole('tab', { name: 'Explore' })
  await expect(tabA).toHaveAttribute('aria-selected', 'true')
  await expect(tabE).toHaveAttribute('aria-selected', 'false')
  await expect(page.getByTestId('tab-games')).toHaveAttribute('aria-disabled', 'true')
  await expect(page.getByTestId('tab-games')).toHaveAttribute('title', /./)

  await tabA.focus()
  await page.keyboard.press('ArrowRight')
  await expect(tabE).toBeFocused()
  await expect(tabE).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('explore')).toBeVisible()
  await expect(page.getByTestId('tabpanel-analysis')).toBeHidden()
  await page.keyboard.press('ArrowLeft')
  await expect(tabA).toBeFocused()
  await expect(tabA).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('tabpanel-analysis')).toBeVisible()
})

test('header shows the real depth and the engine-reported name; rows have eval badge, ellipsis line and chevron; screenshot + axe', async ({ page }) => {
  await page.goto('/#/explorer')
  await botToggle(page).uncheck()
  await expect(evals(page)).toHaveCount(3, { timeout: 30000 })
  const meta = page.getByTestId('engine-meta')
  await expect(meta).toHaveText(/depth=\d+ \| \S+/)
  await expect(meta).toContainText('Stockfish')
  const depth = Number(/depth=(\d+)/.exec((await meta.textContent()) ?? '')![1])
  expect(depth).toBeGreaterThan(0)
  expect(await meta.getAttribute('data-depth')).toBe(String(depth))

  for (const t of await evals(page).allTextContents()) expect(t).toMatch(/^(-?M\d+|[+-]?\d+\.\d)$/)
  // Collapsed rows are one line with an ellipsis rule.
  const text0 = page.getByTestId('line-play-0')
  expect(await text0.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe('nowrap')
  expect(await page.getByTestId('line-text-0').evaluate((el) => getComputedStyle(el).textOverflow)).toBe('ellipsis')

  await expect(page.getByTestId('opening-name')).toHaveText('Starting Position')
  const bg = await page.getByTestId('lines-box').evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(bg).not.toBe('rgb(0, 0, 0)')

  await page.waitForTimeout(300)
  const results = await new AxeBuilder({ page }).include('[data-testid="lines-box"]').withRules(['color-contrast']).analyze()
  expect(results.violations.map((v) => v.nodes.map((n) => n.target))).toEqual([])
  await page.getByTestId('lines-box').screenshot({ path: 'docs/screenshots/m3-engine-panel.png' })
})

test('chevron toggles aria-expanded and the expanded row shows more moves', async ({ page }) => {
  await page.goto('/#/explorer')
  await botToggle(page).uncheck()
  await expect(evals(page)).toHaveCount(3, { timeout: 30000 })
  const chevron = page.getByTestId('line-chevron-0')
  const text = page.getByTestId('line-text-0')
  await expect(chevron).toHaveAttribute('aria-expanded', 'false')
  const collapsed = (await text.textContent()) ?? ''
  await chevron.click()
  await expect(chevron).toHaveAttribute('aria-expanded', 'true')
  const open = (await text.textContent()) ?? ''
  const plies = (s: string) => s.replace(/\d+\.(\.\.)?/g, ' ').trim().split(/\s+/).length
  expect(plies(open)).toBeGreaterThan(plies(collapsed))
  await chevron.click()
  await expect(chevron).toHaveAttribute('aria-expanded', 'false')
  expect(plies((await text.textContent()) ?? '')).toBe(plies(collapsed))
})

test('opening strip names the position (ECO) and follows the shown position', async ({ page }) => {
  await page.goto('/#/explorer')
  await botToggle(page).uncheck()
  await mv(page, 'e2', 'e4')
  await mv(page, 'e7', 'e5')
  await mv(page, 'b1', 'c3')
  await expect(page.getByTestId('opening-name')).toHaveText('Vienna Game', { timeout: 15000 })
  await page.getByTestId('jump-start').click()
  await expect(page.getByTestId('opening-name')).toHaveText('Starting Position')
})

test('Analysis switch: off hides rows and arrows, starts no top-3 search, is remembered; feedback is unaffected', async ({ page }) => {
  await page.goto('/#/explorer')
  await botToggle(page).uncheck()
  await expect(analysis(page)).toBeChecked()
  await expect(evals(page)).toHaveCount(3, { timeout: 30000 })
  await expect(page.getByTestId('arrow-best')).toHaveCount(1)

  await analysis(page).uncheck()
  await expect(evals(page)).toHaveCount(0)
  await expect(page.locator('[data-testid^="line-row-"]')).toHaveCount(0)
  await expect(page.getByTestId('line-arrows')).toHaveCount(0)

  // A move still gets its feedback label, and no top-3 search starts.
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('feedback-label')).toBeVisible({ timeout: 30000 })
  const probe = page.getByTestId('top-lines-probe')
  await page.waitForTimeout(1500)
  await expect(probe).toHaveAttribute('data-state', 'none')
  await expect(evals(page)).toHaveCount(0)

  await page.reload()
  await expect(analysis(page)).not.toBeChecked()
  await botToggle(page).uncheck()
  await page.waitForTimeout(1500)
  await expect(evals(page)).toHaveCount(0)
  await expect(page.getByTestId('line-arrows')).toHaveCount(0)

  await analysis(page).check()
  await expect(evals(page)).toHaveCount(3, { timeout: 30000 })
  await expect(page.getByTestId('arrow-best')).toHaveCount(1)
})
