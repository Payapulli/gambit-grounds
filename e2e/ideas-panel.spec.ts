import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

/* "Ideas in this position" panel and "Line note" strip (T-213). Scripted bot via ?testBot. */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
async function clickMove(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

test('Ideas panel and Line note follow the viewed position', async ({ page }) => {
  await page.goto('/?testBot=e5,Nf6#/explorer')
  // Start position: nothing is known; the panel says so and no line note is shown.
  await expect(page.getByTestId('ideas-empty')).toHaveText('No plan is known for this position.')
  await expect(page.getByTestId('line-note')).toHaveCount(0)

  await clickMove(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  // After 1.e4 e5 the Vienna line note (2.Nc3) is shown, with attribution and licence.
  await expect(page.getByTestId('line-note')).toBeVisible()
  await expect(page.getByTestId('line-note-text')).toContainText('2.Nc3')
  await expect(page.getByTestId('line-note-sources')).toContainText('CC BY-SA')
  await expect(page.getByTestId('line-note-sources').locator('a').first()).toHaveAttribute('href', /wikipedia\.org.*oldid=\d+/)
  await page.screenshot({ path: 'docs/screenshots/m2-line-note.png', fullPage: true })

  await clickMove(page, 'b1', 'c3')
  await expect(page.getByTestId('move-4')).toHaveText('Nf6')
  // After 2.Nc3 Nf6 White has plans: 1 to 3 ideas, each with a source link and licence.
  const ideas = page.getByTestId('idea')
  await expect(ideas.first()).toBeVisible()
  const n = await ideas.count()
  expect(n).toBeGreaterThanOrEqual(1)
  expect(n).toBeLessThanOrEqual(3)
  await expect(page.getByTestId('idea-sources').first()).toContainText('Licence:')
  await expect(page.getByTestId('idea-sources').first().locator('a').first()).toHaveAttribute('href', /^https:\/\//)
  // T-312: this position has coach notes, so the strip shows the coach's line idea instead of the Wikipedia line note.
  await expect(page.getByTestId('line-note')).toHaveAttribute('data-note-id', 'coach')
  await page.screenshot({ path: 'docs/screenshots/m2-ideas-panel.png', fullPage: true })

  // Arrow keys: back to the position after 1.e4 e5 (the line note returns), then Home (empty).
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByTestId('move-2')).toHaveAttribute('aria-current', 'step')
  await expect(page.getByTestId('line-note')).toBeVisible()
  await page.keyboard.press('Home')
  await expect(page.getByTestId('line-note')).toHaveCount(0)
  await expect(page.getByTestId('ideas-empty')).toBeVisible()
  await page.keyboard.press('End')
  await expect(ideas.first()).toBeVisible()
})
