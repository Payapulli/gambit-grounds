import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

/* T-303: Explore tab with explorer snapshot rows; clicking a move plays it. */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
async function mv(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

test('Explore tab after 1.e4 e5 2.Nc3 lists moves; click plays; unknown position is quiet', async ({ page }) => {
  await page.goto('/#/explorer')
  await page.getByRole('switch', { name: 'Bot replies' }).uncheck()
  await mv(page, 'e2', 'e4')
  await mv(page, 'e7', 'e5')
  await mv(page, 'b1', 'c3')
  await page.getByRole('tab', { name: 'Explore' }).click()
  const rows = page.getByTestId('explore-row')
  expect(await rows.count()).toBeGreaterThanOrEqual(2)
  await expect(page.getByTestId('explore-pct').first()).toHaveText(/^\d+(\.\d)?%$/)
  await expect(page.getByTestId('explore-source')).toContainText(/Lichess masters.*2026-12-24/)
  await expect(rows.first().locator('.san')).toHaveAttribute('data-san', 'Nf6')
  await page.screenshot({ path: 'docs/screenshots/m3-explore-tab.png' })

  await rows.first().getByRole('button').click()
  await expect(page.getByTestId('explore-list')).toBeVisible()
  await expect(rows.first().locator('.san')).not.toHaveAttribute('data-san', 'Nf6')

  await mv(page, 'a2', 'a3')
  await mv(page, 'a7', 'a6')
  await expect(page.getByTestId('explore-empty')).toHaveText('No explorer data for this position')
})
