import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { openGear } from './menu'

/*
 * Production build (T-203). These tests run against `vite preview` of the
 * production build (port 4173; started by playwright.config.ts after
 * `npm run build`), where `import.meta.env.DEV` is false. The test-only URL
 * parameters ?testBot, ?testEngineFault and ?testDate must have no effect there; in the
 * dev server (used by every other spec) they do.
 */
const PREVIEW = process.env.PREVIEW_URL ?? 'http://localhost:4173'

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

  test('?testDate is ignored: Daily Lines shows the session of the real local date (T-416)', async ({ page }) => {
    // First visit (empty storage) WITH the parameter: if the gate were removed, the session would be 2031-03-15's.
    await page.goto(`${PREVIEW}/?daily&testDate=2031-03-15`)
    const date = page.getByTestId('daily-date')
    await expect(date).toBeVisible({ timeout: 15_000 })
    const today = await page.evaluate(() => {
      const d = new Date()
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    })
    await expect(date).toContainText(`Session of ${today}`)
    await expect(date).not.toContainText('2031-03-15')
    const withParam = await date.textContent()
    // the same session as without the parameter
    await page.goto(`${PREVIEW}/?daily`)
    await expect(page.getByTestId('daily-date')).toHaveText(withParam ?? '')
  })

  test('the production build still serves the engine and the footer', async ({ page }) => {
    await page.goto(`${PREVIEW}/`)
    await expect(page.getByTestId('site-footer')).toBeVisible()
  })
})
