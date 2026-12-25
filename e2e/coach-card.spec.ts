import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

/* Coach section, line idea strip and Sources footnote (T-312). Bot scripted via ?testBot. */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
async function mv(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}
test.setTimeout(60000)

async function afterNc3Nf6(page: Page, bot: string) {
  await page.goto(`/?testBot=${bot}#/explorer`)
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await mv(page, 'b1', 'c3')
  await expect(page.getByTestId('move-4')).toHaveText('Nf6')
}

test('line idea shows before you move; sources are a collapsed footnote', async ({ page }) => {
  await afterNc3Nf6(page, 'e5,Nf6')
  const note = page.getByTestId('line-note')
  await expect(note).toBeVisible()
  await expect(page.getByTestId('line-note-text')).toContainText('Bc4')
  await expect(page.getByTestId('line-note-sources-footnote-toggle')).toHaveText('Sources')
  await expect(page.getByTestId('line-note-sources-footnote-body')).toBeHidden()
  await page.getByTestId('line-note-sources-footnote-toggle').click()
  await expect(page.getByTestId('line-note-sources-footnote-body')).toBeVisible()
  await expect(page.getByTestId('line-note-sources')).toContainText('Licence:')
  await expect(page.getByTestId('line-note-text')).not.toContainText('Licence')
})

test('a noted main-line move shows the Coach section in the card', async ({ page }) => {
  await afterNc3Nf6(page, 'e5,Nf6')
  await mv(page, 'f1', 'c4')
  const card = page.getByTestId('coach-card')
  await expect(card).toBeVisible({ timeout: 15000 })
  await expect(card).toHaveAttribute('data-kind', 'note')
  await expect(page.getByTestId('coach-line-idea')).toContainText('Bc4')
  await expect(page.getByTestId('coach-why')).toContainText('Bc4')
  await expect(page.getByTestId('coach-watch')).toBeVisible()
  // Deviation text: the sibling notes (g3, f4, Nf3) say what 3.Bc4 means compared with their move.
  await expect(page.getByTestId('coach-deviates')).toBeVisible()
  await expect(page.getByTestId('coach-deviates')).toContainText('Bc4')
  await expect(page.getByTestId('coach-sources-footnote-body')).toBeHidden()
  await page.screenshot({ path: 'docs/screenshots/m3-coach-card.png', fullPage: true })
})

test('a move the notes do not cover keeps the plan, without a why', async ({ page }) => {
  await afterNc3Nf6(page, 'e5,Nf6')
  await mv(page, 'a2', 'a3')
  const card = page.getByTestId('coach-card')
  await expect(card).toBeVisible({ timeout: 15000 })
  await expect(card).toHaveAttribute('data-kind', 'line')
  await expect(page.getByTestId('coach-why')).toHaveCount(0)
  await expect(page.getByTestId('coach-line-idea')).toBeVisible()
})
