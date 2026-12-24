import { expect, test } from '@playwright/test'

/*
 * Stability check for the acceptance suite's Mistake example (labels near a
 * threshold can flip because engine search is time-limited). Measured
 * 2026-12-24: 1.d4 d5 2.c4 Nf6 3.f3 was a Mistake 3/3; 1.e4 e5 2.Na3 and 2.f3
 * flipped between Mistake and Inaccuracy, so they are not used.
 * (Replaces a throwaway probe; delete by hand if unwanted.)
 */
for (let r = 0; r < 3; r++) {
  test(`1.d4 d5 2.c4 Nf6 3.f3 is a Mistake (run ${r + 1})`, async ({ page }) => {
    await page.goto('/?testBot=d5,Nf6')
    for (const [from, to, ply] of [['d2', 'd4', 2], ['c2', 'c4', 4]] as const) {
      await page.getByTestId(`square-${from}`).click()
      await page.getByTestId(`square-${to}`).click()
      await expect(page.getByTestId(`move-${ply}`)).toBeVisible()
    }
    await page.getByTestId('square-f2').click()
    await page.getByTestId('square-f3').click()
    await expect(page.getByTestId('feedback-label')).toHaveText('Mistake', { timeout: 5000 })
  })
}
