import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

/*
 * Eval bar (T-216), real Stockfish worker, scripted bot replies (?testBot=...).
 * The bar only reads results the session already computes: the start position
 * and the positions where it is the user's turn are analysed in advance; a
 * position after a book move of the user (bot to move) is not analysed.
 */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
const bar = (page: Page) => page.getByTestId('eval-bar')
const barLabel = (page: Page) => page.getByTestId('eval-bar-label')
const SHOTS = 'docs/screenshots'
const CP_LABEL = /^(\+|-)?\d+\.\d$/

async function mv(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

test.setTimeout(120000)

test('no evaluation yet: neutral bar labelled "-"', async ({ page }) => {
  await page.goto('/?testBot=off') // no engine, so no evaluation ever
  await expect(bar(page)).toBeVisible()
  await expect(bar(page)).toHaveAttribute('data-state', 'none')
  await expect(bar(page)).toHaveAttribute('role', 'img')
  await expect(bar(page)).toHaveAttribute('aria-label', 'Evaluation not available')
  await expect(barLabel(page)).toHaveText('-')
  await expect(bar(page)).toHaveAttribute('data-white-share', '50.0')
})

test('start position gets a near-centred bar once evaluated; bar sits beside the board', async ({ page }) => {
  await page.goto('/?testBot=e5,Nf6')
  await expect(bar(page)).toHaveAttribute('data-state', 'ready', { timeout: 30000 })
  const label = (await barLabel(page).textContent()) ?? ''
  expect(label).toMatch(CP_LABEL)
  // The start position is roughly equal: the white share stays within 45..60 %.
  const share = Number(await bar(page).getAttribute('data-white-share'))
  expect(share).toBeGreaterThan(45)
  expect(share).toBeLessThan(60)
  await expect(bar(page)).toHaveAttribute('aria-label', /^Evaluation (0\.0, equal|[+-]\d\.\d, (White|Black) better)$/)

  const b = await bar(page).boundingBox()
  const board = await page.getByTestId('board').boundingBox()
  if (!b || !board) throw new Error('no boxes')
  expect(b.x + b.width).toBeLessThanOrEqual(board.x + 1) // directly left of the board
  expect(Math.abs(b.height - board.height)).toBeLessThan(3) // same height as the board
})

test('review mode shows the viewed position evaluation, "-" when none; flip moves the white side', async ({ page }) => {
  await page.goto('/?testBot=e5,Nf6')
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await expect(bar(page)).toHaveAttribute('data-state', 'ready', { timeout: 30000 })
  const latestLabel = await barLabel(page).textContent()
  expect(latestLabel).toMatch(CP_LABEL)
  await page.screenshot({ path: `${SHOTS}/m2b-eval-bar.png`, fullPage: true })

  await page.keyboard.press('ArrowLeft') // after 1.e4: bot to move, never analysed
  await expect(page.getByTestId('viewing-earlier')).toBeVisible()
  await expect(bar(page)).toHaveAttribute('data-state', 'none')
  await expect(barLabel(page)).toHaveText('-')

  await page.keyboard.press('ArrowRight')
  await expect(bar(page)).toHaveAttribute('data-state', 'ready')
  await expect(barLabel(page)).toHaveText(latestLabel ?? '')

  // Home: the start position was analysed in advance
  await page.keyboard.press('Home')
  await expect(bar(page)).toHaveAttribute('data-state', 'ready')
  await page.keyboard.press('End')

  // flip: White's segment moves from the bottom to the top
  await expect(page.getByTestId('eval-bar-white')).toHaveClass(/from-bottom/)
  await page.getByTestId('flip').click()
  await expect(bar(page)).toHaveAttribute('data-bottom', 'b')
  await expect(page.getByTestId('eval-bar-white')).toHaveClass(/from-top/)
  await page.getByTestId('flip').click()
  await expect(page.getByTestId('eval-bar-white')).toHaveClass(/from-bottom/)
})

test('playing Black puts Black at the bottom of the bar', async ({ page }) => {
  await page.goto('/?testBot=e4,Nf3')
  await page.getByTestId('new-game-black').click()
  await expect(bar(page)).toHaveAttribute('data-bottom', 'b')
  await expect(page.getByTestId('eval-bar-white')).toHaveClass(/from-top/)
})

test('height changes animate, except with reduced motion', async ({ page }) => {
  await page.goto('/?testBot=off')
  const duration = () =>
    page.getByTestId('eval-bar-white').evaluate((el) => getComputedStyle(el).transitionDuration)
  expect(await duration()).toBe('0.4s')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  expect(await duration()).toBe('0s')
})

test('the Eval bar toggle hides and shows the bar and persists across reload', async ({ page }) => {
  await page.goto('/?testBot=off')
  const toggle = page.getByTestId('eval-bar-toggle')
  await expect(page.getByRole('checkbox', { name: 'Eval bar' })).toBeChecked()
  await expect(bar(page)).toBeVisible()
  await toggle.uncheck()
  await expect(bar(page)).toHaveCount(0)
  await page.reload()
  await expect(toggle).not.toBeChecked()
  await expect(bar(page)).toHaveCount(0)
  await toggle.check()
  await expect(bar(page)).toBeVisible()
  await page.reload()
  await expect(toggle).toBeChecked()
  await expect(bar(page)).toBeVisible()
})

test('a forced mate renders as M<n> at the full end of the bar', async ({ page }) => {
  // 1.e4 f6 2.d4 g5: White has Qh5#, mate in 1.
  await page.goto('/?testBot=f6,g5')
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('f6')
  await mv(page, 'd2', 'd4')
  await expect(page.getByTestId('move-4')).toHaveText('g5')
  await expect(barLabel(page)).toHaveText('M1', { timeout: 30000 })
  await expect(bar(page)).toHaveAttribute('aria-label', 'Evaluation M1, White mates in 1')
  await expect(bar(page)).toHaveAttribute('data-white-share', '100.0')
})
