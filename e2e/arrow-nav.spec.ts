import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

/* Arrow-key navigation and read-only review (T-201). Scripted bot via ?testBot. */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
const piece = (page: Page, s: string) => page.getByTestId(`piece-${s}`)
async function clickMove(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

test('Left/Right/Home/End navigate; edges are no-ops; review is read-only', async ({ page }) => {
  await page.goto('/?testBot=e5,Nf6')
  await clickMove(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await clickMove(page, 'b1', 'c3')
  await expect(page.getByTestId('move-4')).toHaveText('Nf6')

  await page.keyboard.press('ArrowRight') // at latest: no-op
  await expect(piece(page, 'f6')).toBeVisible()
  await expect(page.getByTestId('viewing-earlier')).toHaveCount(0)

  await page.keyboard.press('ArrowLeft')
  await expect(page.getByTestId('viewing-earlier')).toBeVisible()
  await expect(page.getByTestId('move-3')).toHaveAttribute('aria-current', 'step')
  await expect(page.getByTestId('feedback-move')).toHaveText('2. Nc3')
  await expect(piece(page, 'f6')).toHaveCount(0)

  // read-only: a click move is rejected and the game is unchanged
  await clickMove(page, 'd2', 'd4')
  await expect(piece(page, 'd2')).toBeVisible()
  await expect(piece(page, 'd4')).toHaveCount(0)
  await expect(page.getByTestId('move-5')).toHaveCount(0)

  await page.keyboard.press('Home')
  await expect(page.getByTestId('jump-start')).toHaveAttribute('aria-current', 'step')
  await expect(page.getByTestId('feedback')).toContainText('Make a move to get feedback.')
  await page.keyboard.press('ArrowLeft') // at start: no-op
  await expect(page.getByTestId('jump-start')).toHaveAttribute('aria-current', 'step')

  await page.keyboard.press('ArrowRight')
  await expect(page.getByTestId('move-1')).toHaveAttribute('aria-current', 'step')
  await page.keyboard.press('End')
  await expect(page.getByTestId('viewing-earlier')).toHaveCount(0)
  await expect(piece(page, 'f6')).toBeVisible()
})

test('bot reply arriving while viewing an earlier position leaves the view alone', async ({ page }) => {
  await page.goto('/?testBot=e5,Nf6&testBotDelayMs=1500')
  await clickMove(page, 'e2', 'e4')
  await page.keyboard.press('ArrowLeft') // view the start while the bot is thinking
  await expect(page.getByTestId('jump-start')).toHaveAttribute('aria-current', 'step')
  await expect(page.getByTestId('move-2')).toHaveText('e5', { timeout: 5000 })
  await expect(page.getByTestId('jump-start')).toHaveAttribute('aria-current', 'step')
  await expect(piece(page, 'e2')).toBeVisible() // still the start position
  await expect(page.getByTestId('viewing-earlier')).toBeVisible()
  await page.screenshot({ path: 'docs/screenshots/m2-arrow-navigation.png' })
  await page.getByTestId('jump-latest').click()
  await expect(piece(page, 'e5')).toBeVisible()
  await clickMove(page, 'b1', 'c3') // the user can continue
  await expect(piece(page, 'c3')).toBeVisible()
})

test('arrow keys do not navigate from the ELO slider', async ({ page }) => {
  await page.goto('/')
  await clickMove(page, 'e2', 'e4')
  await expect(page.getByTestId('move-1')).toBeVisible()
  const slider = page.getByTestId('elo-slider')
  const before = await slider.inputValue()
  await slider.focus()
  await page.keyboard.press('ArrowLeft')
  expect(await slider.inputValue()).not.toBe(before)
  await expect(page.getByTestId('viewing-earlier')).toHaveCount(0)
})
