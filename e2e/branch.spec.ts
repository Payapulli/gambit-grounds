import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { clickMenu } from './menu'

/*
 * T-217: play a different move from an earlier position (branch). Bot replies
 * are scripted (?testBot=..., the bot's n-th entry is its n-th move in the
 * current game, so after a branch the script follows the new line); feedback
 * comes from the real Stockfish worker or the book data.
 */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
const piece = (page: Page, s: string) => page.getByTestId(`piece-${s}`)
const SHOTS = 'docs/screenshots'
const ENGINE_LABELS = /^(Good|Inaccuracy|Mistake|Blunder|Not evaluated)$/

async function mv(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

test.setTimeout(120000)

test('after 1.e4 e5 2.Nc3 Nc6, go back to 1...e5 and play 2.Nf3: new line, new feedback, the bot answers it', async ({
  page,
}) => {
  await page.goto('/?testBot=e5,Nc6,Nf6#/explorer')
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await mv(page, 'b1', 'c3')
  await expect(page.getByTestId('move-4')).toHaveText('Nc6')
  await expect(page.getByTestId('feedback-move')).toHaveText('2. Nc3')
  await expect(page.getByTestId('feedback-label')).toHaveText('Book')
  const viennaIdea = page.locator('[data-testid="idea"][data-idea-id="vienna-gambit-nc6-f4"]')
  await expect(viennaIdea).toBeVisible()
  const oldBookStatus = (await page.getByTestId('book-status').textContent()) ?? ''
  expect(oldBookStatus).toMatch(/^Opening: /)

  // After 2.Nc3 (Black, the bot, to move): read-only, as before T-217.
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByTestId('move-3')).toHaveAttribute('aria-current', 'step')
  await expect(page.getByTestId('nav-next')).toBeEnabled()
  await mv(page, 'g8', 'f6')
  await mv(page, 'd2', 'd4')
  await expect(piece(page, 'f6')).toHaveCount(0)
  await expect(piece(page, 'd4')).toHaveCount(0)
  await expect(page.getByTestId('move-4')).toHaveText('Nc6')
  await expect(page.getByTestId('move-5')).toHaveCount(0)

  // After 1...e5 (White, the user, to move): a move branches.
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByTestId('move-2')).toHaveAttribute('aria-current', 'step')
  await expect(page.getByTestId('nav-next')).toBeEnabled()
  await mv(page, 'g1', 'f3')
  await expect(page.getByTestId('move-3')).toHaveText('Nf3')
  await expect(page.getByTestId('nav-next')).toBeDisabled() // the view is at the new live end
  await expect(page.getByTestId('move-4')).toHaveText('Nc6') // the bot answers 2.Nf3
  await expect(page.getByTestId('move-1')).toHaveText('e4') // move list: 1.e4 e5 2.Nf3 Nc6
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await expect(page.getByTestId('move-5')).toHaveCount(0)
  await expect(piece(page, 'f3')).toHaveAttribute('data-piece', 'wn')
  await expect(piece(page, 'c6')).toHaveAttribute('data-piece', 'bn')
  await expect(piece(page, 'c3')).toHaveCount(0)

  // Feedback, book status, ideas and the eval bar describe the new line.
  await expect(page.getByTestId('feedback-move')).toHaveText('2. Nf3')
  await expect(page.getByTestId('feedback-label')).toHaveText(ENGINE_LABELS, { timeout: 10000 })
  await expect(page.getByTestId('feedback-text')).toContainText('Out of book (book moves here: Nc3)')
  await expect(page.getByTestId('move-label-3')).toHaveAttribute('data-label', /^(good|inaccuracy|mistake|blunder|not-evaluated)$/)
  await expect(page.getByTestId('book-status')).not.toHaveText(oldBookStatus)
  await expect(viennaIdea).toHaveCount(0)
  await expect(page.getByTestId('eval-bar')).toHaveAttribute('data-state', 'ready', { timeout: 30000 })
  await page.screenshot({ path: `${SHOTS}/m2b-branch.png`, fullPage: true })

  // Left/Right/Home/End still work; Right/End only follow the new line.
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByTestId('move-3')).toHaveAttribute('aria-current', 'step')
  await page.keyboard.press('Home')
  await expect(page.getByTestId('jump-start')).toHaveAttribute('aria-current', 'step')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByTestId('move-3')).toHaveAttribute('aria-current', 'step')
  await expect(piece(page, 'f3')).toHaveAttribute('data-piece', 'wn')
  await expect(piece(page, 'c3')).toHaveCount(0)
  await page.keyboard.press('End')
  await expect(page.getByTestId('move-4')).toHaveAttribute('aria-current', 'step')
  await expect(page.getByTestId('nav-next')).toBeDisabled()
  await page.keyboard.press('ArrowRight') // at the end: no-op
  await expect(page.getByTestId('move-4')).toHaveAttribute('aria-current', 'step')
  await expect(page.getByTestId('move-5')).toHaveCount(0)
})

test('a delayed bot reply of the discarded line never appears', async ({ page }) => {
  // The old line waits for the 3rd entry (Nf6); after the branch the bot plays its 2nd (Nc6).
  await page.goto('/?testBot=e5,Nc6,Nf6&testBotDelayMs=1500#/explorer')
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5', { timeout: 5000 })
  await mv(page, 'b1', 'c3')
  await expect(page.getByTestId('move-4')).toHaveText('Nc6', { timeout: 5000 })
  await mv(page, 'f1', 'c4')
  await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'thinking')

  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByTestId('move-2')).toHaveAttribute('aria-current', 'step')
  await mv(page, 'g1', 'f3') // branch while the reply to 3.Bc4 is pending
  await expect(page.getByTestId('move-3')).toHaveText('Nf3')
  await expect(page.getByTestId('move-4')).toHaveCount(0)
  await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'thinking')

  await expect(page.getByTestId('move-4')).toHaveText('Nc6', { timeout: 5000 })
  await page.waitForTimeout(2000) // longer than any reply delay
  await expect(page.getByTestId('move-list')).not.toContainText('Nf6')
  await expect(page.getByTestId('move-list')).not.toContainText('Bc4')
  await expect(page.getByTestId('move-5')).toHaveCount(0)
  await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'your-move')
})

test('branch at the very start replaces the whole game', async ({ page }) => {
  await page.goto('/?testBot=e5,Nc6#/explorer')
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await page.keyboard.press('Home')
  await expect(page.getByTestId('nav-next')).toBeEnabled()
  await mv(page, 'd2', 'd4')
  await expect(page.getByTestId('move-1')).toHaveText('d4')
  await expect(page.getByTestId('move-2')).toHaveText('e5') // the script starts again
  await expect(page.getByTestId('move-3')).toHaveCount(0)
  await expect(piece(page, 'e4')).toHaveCount(0)
  await expect(piece(page, 'e2')).toHaveAttribute('data-piece', 'wp')
  await expect(page.getByTestId('feedback-move')).toHaveText('1. d4')
  await expect(page.getByTestId('feedback-label')).toHaveText(ENGINE_LABELS, { timeout: 10000 })
})

test('Undo while viewing an earlier position acts on the live end and shows the new end', async ({ page }) => {
  await page.goto('/?testBot=e5,Nc6#/explorer')
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await mv(page, 'b1', 'c3')
  await expect(page.getByTestId('move-4')).toHaveText('Nc6')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByTestId('move-1')).toHaveAttribute('aria-current', 'step')
  await clickMenu(page, 'undo') // one full move back: 2.Nc3 Nc6
  await expect(page.getByTestId('move-3')).toHaveCount(0)
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await expect(page.getByTestId('move-2')).toHaveAttribute('aria-current', 'step')
  await expect(page.getByTestId('nav-next')).toBeDisabled()
  await expect(piece(page, 'e5')).toHaveAttribute('data-piece', 'bp')
  await expect(piece(page, 'b1')).toHaveAttribute('data-piece', 'wn')
})
