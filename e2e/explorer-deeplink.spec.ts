import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

/* T-506: `#/explorer?line=...&side=...` opens the Explorer with the line already played. */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
async function mv(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

test.setTimeout(60000)

test('deep link plays a 4-ply line, fills the move list, and feedback works for the next move', async ({ page }) => {
  await page.goto('/?testBot=off#/explorer?line=e4,e5,Nc3,Nf6&side=white')
  await expect(page.getByTestId('move-1')).toHaveText('e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await expect(page.getByTestId('move-3')).toHaveText('Nc3')
  await expect(page.getByTestId('move-4')).toHaveText('Nf6')
  await expect(page.getByTestId('move-4')).toHaveAttribute('aria-current', 'step')
  await expect(page.getByTestId('link-notice')).toHaveCount(0)
  await expect(sq(page, 'c3')).toContainText(/\S/)
  await expect(sq(page, 'f6')).toContainText(/\S/)
})

test('after one more move the coach gives feedback (real engine, scripted bot)', async ({ page }) => {
  await page.goto('/?testBot=e5,Nf6,Nc6#/explorer?line=e4,e5,Nc3,Nf6&side=white')
  await expect(page.getByTestId('move-4')).toHaveText('Nf6')
  await expect(page.getByTestId('move-4')).toHaveAttribute('aria-current', 'step')
  await mv(page, 'g1', 'f3')
  await expect(page.getByTestId('move-5')).toHaveText('Nf3')
  await expect(page.getByTestId('feedback-label')).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('feedback-move')).toContainText('3. Nf3')
})

test('an illegal line falls back to the start with a notice; plain #/explorer still works; hashchange re-applies', async ({ page }) => {
  await page.goto('/?testBot=off#/explorer?line=e4,e5,Qh8&side=white')
  await expect(page.getByTestId('link-notice')).toBeVisible()
  await expect(page.getByTestId('move-1')).toHaveCount(0)
  await page.evaluate(() => {
    window.location.hash = '#/explorer?line=d4,d5'
  })
  await expect(page.getByTestId('move-2')).toHaveText('d5')
  await expect(page.getByTestId('link-notice')).toHaveCount(0)
  await page.getByTestId('nav-explorer').click()
  await expect(page.getByTestId('move-2')).toHaveText('d5') // plain link leaves the Explorer as it is
})
