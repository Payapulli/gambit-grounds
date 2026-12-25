import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

/*
 * T-414: after a game has ended (checkmate), stepping back and playing a
 * different legal move starts a new branch with feedback (D42/T-217 rule).
 * Fool's mate: 1.f3 e5 2.g4 Qh4#, bot replies scripted (?testBot=e5,Qh4).
 */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
const piece = (page: Page, s: string) => page.getByTestId(`piece-${s}`)

async function mv(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

test.setTimeout(120000)

test('after checkmate, stepping back to 1...e5 and playing 2.e4 starts a new branch with feedback', async ({ page }) => {
  await page.goto('/?testBot=e5,Qh4#/explorer')
  await mv(page, 'f2', 'f3')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await mv(page, 'g2', 'g4')
  await expect(page.getByTestId('move-4')).toHaveText('Qh4#')

  // The game is over: step back to after 1...e5 (two plies back from the end).
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByTestId('move-2')).toHaveAttribute('aria-current', 'step')
  await expect(page.getByTestId('nav-next')).toBeEnabled()

  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-3')).toHaveText('e4')
  await expect(piece(page, 'e4')).toHaveAttribute('data-piece', 'wp')
  await expect(page.getByTestId('move-1')).toHaveText('f3')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await expect(page.getByTestId('feedback-move')).toHaveText('2. e4')
  await expect(page.getByTestId('feedback-label')).toBeVisible()
})
