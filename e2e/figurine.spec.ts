import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

/* T-301: figurine SAN in the move list. */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
async function mv(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

test('2.Nf3 shows a knight icon and no bare visible N', async ({ page }) => {
  await page.goto('/?testBot=e5,Nc6#/explorer')
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await mv(page, 'g1', 'f3')
  const cell = page.getByTestId('move-3')
  await expect(cell).toHaveText('Nf3') // SAN still reads as text
  await expect(cell.locator('.san')).toHaveAttribute('data-san', 'Nf3')
  const glyph = cell.locator('.fig-glyph')
  const content = await glyph.evaluate((el) => getComputedStyle(el, '::before').content)
  expect(content).toContain('\u265E') // knight icon drawn by CSS
  // the letter is only visually hidden (1px clipped box), never a visible "N"
  const hidden = cell.locator('.visually-hidden')
  await expect(hidden).toHaveText('N')
  const box = await hidden.boundingBox()
  expect(box!.width).toBeLessThanOrEqual(1)
  expect(box!.height).toBeLessThanOrEqual(1)
  // pawn moves stay plain
  await expect(page.getByTestId('move-1').locator('.fig')).toHaveCount(0)
})
