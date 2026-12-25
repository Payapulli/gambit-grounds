import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { clickMenu, openGear } from './menu'

/*
 * T-218: "Bot replies" ON/OFF switch. OFF = manual mode: the owner moves both
 * sides and every move gets coach feedback (real Stockfish worker or book
 * data). Scripted bot replies (?testBot=...) where the bot is switched back on.
 */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
const piece = (page: Page, s: string) => page.getByTestId(`piece-${s}`)
const toggle = (page: Page) => page.getByRole('switch', { name: 'Bot replies' })
const SHOTS = 'docs/screenshots'
const ANY_LABEL = /^(Book|Good|Inaccuracy|Mistake|Blunder|Not evaluated)$/

async function mv(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

test.setTimeout(120000)

test('bot off: 1.e4 e5 2.Nc3 Nc6 entirely by hand, feedback for both sides, Elo slider hidden, setting persists', async ({
  page,
}) => {
  await page.goto('/#/explorer') // the real engine bot
  await expect(toggle(page)).toBeVisible()
  await expect(toggle(page)).toBeChecked()
  await expect(page.getByTestId('bot-replies-state')).toHaveText('On')
  await openGear(page)
  await expect(page.getByTestId('elo-slider')).toBeVisible()

  // Elo slider hidden while the bot is off, back when it is on.
  await toggle(page).uncheck()
  await expect(page.getByTestId('elo-slider')).toHaveCount(0)
  await toggle(page).check()
  await openGear(page)
  await expect(page.getByTestId('elo-slider')).toBeVisible()
  await toggle(page).uncheck()
  await expect(toggle(page)).not.toBeChecked()
  await expect(page.getByTestId('bot-replies-state')).toHaveText('Off')
  await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'manual')
  // T-223: manual mode names the strips by colour.
  await expect(page.getByTestId('player-w')).toContainText('White')
  await expect(page.getByTestId('player-b')).toContainText('Black')

  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-1')).toHaveText('e4')
  await expect(page.getByTestId('feedback-move')).toHaveText('White: 1. e4')
  await expect(page.getByTestId('feedback-label')).toHaveText('Book')
  await expect(page.getByTestId('turn-indicator')).toHaveText('Black to move')

  await mv(page, 'e7', 'e5') // Black, by hand
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await expect(page.getByTestId('feedback-move')).toHaveText('Black: 1... e5')
  await expect(page.getByTestId('feedback-label')).toHaveText('Book')
  await expect(page.getByTestId('move-label-2')).toHaveAttribute('data-label', 'book')
  await expect(page.getByTestId('line-note')).toBeVisible() // the Vienna note after 1.e4 e5
  await expect(page.getByTestId('line-note-text')).toContainText('2.Nc3')

  await mv(page, 'b1', 'c3')
  await expect(page.getByTestId('move-3')).toHaveText('Nc3')
  await expect(page.getByTestId('feedback-move')).toHaveText('White: 2. Nc3')
  // T-312: the position after 2.Nc3 now has coach notes, so the strip shows the coach's line idea (not the 2.Nc3 text).
  await expect(page.getByTestId('line-note')).toHaveAttribute('data-note-id', 'coach')
  await expect(page.getByTestId('line-note-text')).not.toContainText('2.Nc3')

  await mv(page, 'b8', 'c6')
  await expect(page.getByTestId('move-4')).toHaveText('Nc6')
  await expect(page.getByTestId('feedback-move')).toHaveText('Black: 2... Nc6')
  await expect(page.getByTestId('feedback-label')).toHaveText('Book')
  await expect(page.getByTestId('book-status')).toHaveText(/^Opening: /)
  await expect(page.locator('[data-testid="idea"][data-idea-id="vienna-gambit-nc6-f4"]')).toBeVisible()
  await expect(page.getByTestId('eval-bar')).toHaveAttribute('data-state', 'ready', { timeout: 30000 })
  await expect(piece(page, 'c6')).toHaveAttribute('data-piece', 'bn')
  await page.screenshot({ path: `${SHOTS}/m2b-manual-mode.png`, fullPage: true })

  // The bot never moves.
  await page.waitForTimeout(2000)
  await expect(page.getByTestId('move-5')).toHaveCount(0)
  await expect(page.getByTestId('turn-indicator')).toHaveText('White to move')

  // An out-of-book move by Black gets feedback too, labelled with the side.
  await mv(page, 'f1', 'c4')
  await mv(page, 'a7', 'a6')
  await expect(page.getByTestId('feedback-move')).toHaveText('Black: 3... a6')
  await expect(page.getByTestId('feedback-label')).toHaveText(ANY_LABEL, { timeout: 15000 })
  await expect(page.getByTestId('move-label-6')).toBeVisible()

  // Persisted across reload.
  await page.reload()
  await expect(toggle(page)).not.toBeChecked()
  await expect(page.getByTestId('elo-slider')).toHaveCount(0)
  await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'manual')
  await toggle(page).check()
  await page.reload()
  await expect(toggle(page)).toBeChecked()
  await openGear(page)
  await expect(page.getByTestId('elo-slider')).toBeVisible()
})

test('switching off while the bot is thinking: its reply never appears; Black is then moved by hand', async ({ page }) => {
  await page.goto('/?testBot=e5,Nc6&testBotDelayMs=1500#/explorer')
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'thinking')
  await toggle(page).uncheck()
  await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'manual')
  await page.waitForTimeout(2500) // longer than the reply delay
  await expect(page.getByTestId('move-2')).toHaveCount(0)
  await mv(page, 'e7', 'e5')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await expect(page.getByTestId('feedback-move')).toHaveText('Black: 1... e5')
  await expect(page.getByTestId('feedback-label')).toHaveText('Book')
  await page.waitForTimeout(2000)
  await expect(page.getByTestId('move-3')).toHaveCount(0)
})

test("switching on on the bot's turn makes it move; on the user's turn it waits", async ({ page }) => {
  await page.goto('/?testBot=e5,Nc6,exf4&testBotDelayMs=300#/explorer')
  await toggle(page).uncheck()
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-1')).toHaveText('e4')
  await page.waitForTimeout(1000)
  await expect(page.getByTestId('move-2')).toHaveCount(0)
  await toggle(page).check() // Black (the bot) to move: it answers
  await expect(page.getByTestId('move-2')).toHaveText('e5', { timeout: 5000 })
  await expect(page.getByTestId('feedback-move')).toHaveText('1. e4') // no side prefix with the bot on
  await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'your-move')

  await toggle(page).uncheck()
  await mv(page, 'b1', 'c3')
  await mv(page, 'b8', 'c6')
  await expect(page.getByTestId('move-4')).toHaveText('Nc6')
  await toggle(page).check() // White (the user) to move: the bot waits
  await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'your-move')
  await page.waitForTimeout(1500)
  await expect(page.getByTestId('move-5')).toHaveCount(0)
  await mv(page, 'f2', 'f4')
  await expect(page.getByTestId('move-6')).toHaveText('exf4', { timeout: 5000 })
})

test('branching from an earlier position in manual mode, Black to move and White to move', async ({ page }) => {
  await page.goto('/?testBot=e5,Nc6#/explorer')
  await toggle(page).uncheck()
  for (const [from, to] of [
    ['e2', 'e4'],
    ['e7', 'e5'],
    ['b1', 'c3'],
    ['b8', 'c6'],
  ]) {
    await mv(page, from, to)
  }
  await expect(page.getByTestId('move-4')).toHaveText('Nc6')

  // After 1.e4 (Black to move): branch with 1...c5.
  await page.getByTestId('move-1').click()
  await expect(page.getByTestId('nav-next')).toBeEnabled()
  await mv(page, 'c7', 'c5')
  await expect(page.getByTestId('move-2')).toHaveText('c5')
  await expect(page.getByTestId('move-3')).toHaveCount(0)
  await expect(page.getByTestId('nav-next')).toBeDisabled()
  await expect(page.getByTestId('feedback-move')).toHaveText('Black: 1... c5')
  await expect(page.getByTestId('feedback-label')).toHaveText(ANY_LABEL, { timeout: 15000 })

  // At the start (White to move): branch with 1.d4.
  await page.keyboard.press('Home')
  await expect(page.getByTestId('nav-next')).toBeEnabled()
  await mv(page, 'd2', 'd4')
  await expect(page.getByTestId('move-1')).toHaveText('d4')
  await expect(page.getByTestId('move-2')).toHaveCount(0)
  await expect(page.getByTestId('feedback-move')).toHaveText('White: 1. d4')
  await expect(page.getByTestId('feedback-label')).toHaveText(ANY_LABEL, { timeout: 15000 })
  await page.waitForTimeout(1500)
  await expect(page.getByTestId('move-2')).toHaveCount(0) // the bot stays off
})

test("with the bot on, 'Play as Black' still flips the board and the bot opens", async ({ page }) => {
  await page.goto('/?testBot=e4#/explorer')
  await expect(toggle(page)).toBeChecked()
  await clickMenu(page, 'new-game-black')
  await expect(page.getByTestId('eval-bar')).toHaveAttribute('data-bottom', 'b')
  await expect(page.getByTestId('move-1')).toHaveText('e4')
  const top = await page.getByTestId('player-w').boundingBox()
  const bottom = await page.getByTestId('player-b').boundingBox()
  if (!top || !bottom) throw new Error('no boxes')
  expect(top.y).toBeLessThan(bottom.y) // White at the top, Black (the user) at the bottom
})

test('T-220: Bot replies is a keyboard-operable switch (Space and Enter) with aria-checked', async ({ page }) => {
  await page.goto('/#/explorer')
  const sw = toggle(page)
  await expect(sw).toHaveAttribute('role', 'switch')
  await expect(sw).toHaveAttribute('aria-checked', 'true')
  await sw.focus()
  await page.keyboard.press('Space')
  await expect(sw).toHaveAttribute('aria-checked', 'false')
  await page.keyboard.press('Enter')
  await expect(sw).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Space')
  await page.reload()
  await expect(sw).toHaveAttribute('aria-checked', 'false')
})
