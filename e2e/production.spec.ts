import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { openGear } from './menu'

/*
 * Production build (T-203). These tests run against `vite preview` of the
 * production build (port 4173; started by playwright.config.ts after
 * `npm run build`), where `import.meta.env.DEV` is false. The test-only URL
 * parameters ?testBot and ?testEngineFault must have no effect there; in the
 * dev server (used by every other spec) they do.
 */
const PREVIEW = 'http://localhost:4173'

const clickMove = async (page: Page, from: string, to: string) => {
  await page.getByTestId(`square-${from}`).click()
  await page.getByTestId(`square-${to}`).click()
}

test.describe('production build ignores test-only URL parameters', () => {
  test('?testBot=a6 is ignored: the real bot replies from the book, not with the scripted a6', async ({ page }) => {
    await page.goto(`${PREVIEW}/?testBot=a6#/explorer`)
    await expect(page.locator('[data-testid^="piece-"]')).toHaveCount(32)
    await clickMove(page, 'e2', 'e4')
    await expect(page.getByTestId('move-2')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('move-2')).not.toHaveText('a6')
    await expect(page.getByTestId('bot-status')).not.toHaveAttribute('data-status', 'script-finished')
  })

  test('?testBot=off is ignored: the bot and the coach are present', async ({ page }) => {
    await page.goto(`${PREVIEW}/?testBot=off#/explorer`)
    await expect(page.getByTestId('bot-status')).toBeVisible()
    await expect(page.getByTestId('feedback')).toBeVisible()
    await openGear(page)
    await expect(page.getByTestId('elo-slider')).toBeVisible()
  })

  test('?testEngineFault=crash is ignored: no injected engine error, feedback arrives', async ({ page }) => {
    await page.goto(`${PREVIEW}/?testEngineFault=crash&testEngineFaultCount=3#/explorer`)
    await clickMove(page, 'd2', 'd4') // out of book: the real engine is used for feedback and the bot
    await expect(page.getByTestId('feedback-label')).toHaveText(/^(Good|Inaccuracy|Mistake|Blunder)$/, {
      timeout: 15_000,
    })
    await expect(page.getByTestId('move-2')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('bot-status')).not.toHaveAttribute('data-status', 'error')
    await expect(page.getByText('test fault: injected worker crash')).toHaveCount(0)
  })

  test('the production build still serves the engine and the footer', async ({ page }) => {
    await page.goto(`${PREVIEW}/`)
    await expect(page.getByTestId('site-footer')).toBeVisible()
  })
})
