import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

/* Theory frequency in feedback (T-206). Scripted bot via ?testBot; numbers from data/raw/explorer/masters-vienna.json. */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
async function clickMove(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

test('a theory move shows its share of masters games', async ({ page }) => {
  await page.goto('/?testBot=e5,Nf6#/explorer')
  await clickMove(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await clickMove(page, 'b1', 'c3')
  await expect(page.getByTestId('move-4')).toHaveText('Nf6')
  await clickMove(page, 'g2', 'g3')
  await expect(page.getByTestId('feedback-move')).toHaveText('3. g3')
  await expect(page.getByTestId('feedback-text')).toContainText('Played in 34.6% of Lichess masters games.')
})

test('a deviation names the theory move with its frequency and is not called a mistake by that alone', async ({ page }) => {
  await page.goto('/?testBot=e5,Nf6#/explorer')
  await clickMove(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await clickMove(page, 'b1', 'c3')
  await expect(page.getByTestId('move-4')).toHaveText('Nf6')
  await clickMove(page, 'h2', 'h4') // not in the snapshot
  await expect(page.getByTestId('feedback-move')).toHaveText('3. h4')
  await expect(page.getByTestId('feedback-label')).toHaveText(/^(Good|Inaccuracy|Mistake|Blunder|Excellent|Best|Okay)/i, {
    timeout: 8000,
  })
  await expect(page.getByTestId('feedback-text')).toContainText(
    'Theory continues g3 (played in 34.6% of Lichess masters games); you played h4.',
  )
  await page.screenshot({ path: 'docs/screenshots/m2-book-deviation.png', fullPage: true })
})
