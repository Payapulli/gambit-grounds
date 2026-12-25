import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { openGear } from './menu'

/* Arrow-key navigation and read-only review (T-201). Scripted bot via ?testBot. */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
const piece = (page: Page, s: string) => page.getByTestId(`piece-${s}`)
async function clickMove(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

test('Left/Right/Home/End navigate; edges are no-ops; review is read-only', async ({ page }) => {
  await page.goto('/?testBot=e5,Nf6#/explorer')
  await clickMove(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await clickMove(page, 'b1', 'c3')
  await expect(page.getByTestId('move-4')).toHaveText('Nf6')

  await page.keyboard.press('ArrowRight') // at latest: no-op
  await expect(piece(page, 'f6')).toBeVisible()
  await expect(page.getByTestId('nav-next')).toBeDisabled()

  await page.keyboard.press('ArrowLeft')
  await expect(page.getByTestId('nav-next')).toBeEnabled()
  await expect(page.getByTestId('move-3')).toHaveAttribute('aria-current', 'step')
  await expect(page.getByTestId('feedback-move')).toHaveText('2. Nc3')
  await expect(piece(page, 'f6')).toHaveCount(0)

  // read-only (bot to move here): a click move is rejected and the game is unchanged.
  // Both an illegal White move and a LEGAL Black move (only the read-only rule rejects it).
  await clickMove(page, 'd2', 'd4')
  await expect(piece(page, 'd2')).toBeVisible()
  await expect(piece(page, 'd4')).toHaveCount(0)
  await clickMove(page, 'g8', 'f6')
  await expect(piece(page, 'g8')).toBeVisible()
  await expect(piece(page, 'f6')).toHaveCount(0)
  await expect(page.getByTestId('move-4')).toHaveText('Nf6')
  await expect(page.getByTestId('move-5')).toHaveCount(0)

  await page.keyboard.press('Home')
  await expect(page.getByTestId('jump-start')).toHaveAttribute('aria-current', 'step')
  await expect(page.getByTestId('feedback')).toContainText('Make a move to get feedback.')
  await page.keyboard.press('ArrowLeft') // at start: no-op
  await expect(page.getByTestId('jump-start')).toHaveAttribute('aria-current', 'step')

  await page.keyboard.press('ArrowRight')
  await expect(page.getByTestId('move-1')).toHaveAttribute('aria-current', 'step')
  await page.keyboard.press('End')
  await expect(page.getByTestId('nav-next')).toBeDisabled()
  await expect(piece(page, 'f6')).toBeVisible()
})

test('bot reply arriving while viewing an earlier position leaves the view alone', async ({ page }) => {
  await page.goto('/?testBot=e5,Nf6&testBotDelayMs=1500#/explorer')
  await clickMove(page, 'e2', 'e4')
  await page.keyboard.press('ArrowLeft') // view the start while the bot is thinking
  await expect(page.getByTestId('jump-start')).toHaveAttribute('aria-current', 'step')
  await expect(page.getByTestId('move-2')).toHaveText('e5', { timeout: 5000 })
  await expect(page.getByTestId('jump-start')).toHaveAttribute('aria-current', 'step')
  await expect(piece(page, 'e2')).toBeVisible() // still the start position
  await expect(page.getByTestId('nav-next')).toBeEnabled()
  await page.screenshot({ path: 'docs/screenshots/m2-arrow-navigation.png' })
  await page.getByTestId('nav-last').click()
  await expect(piece(page, 'e5')).toBeVisible()
  await clickMove(page, 'b1', 'c3') // the user can continue
  await expect(piece(page, 'c3')).toBeVisible()
})

async function drag(page: Page, from: string, to: string) {
  const a = await sq(page, from).boundingBox()
  const b = await sq(page, to).boundingBox()
  if (!a || !b) throw new Error('no board boxes')
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 5 })
  await page.mouse.up()
}

/* T-217 (D42) changed the rule this test pinned: at an earlier position where it is the
 * USER's turn a move now branches. Review stays read-only where the BOT is to move, so the
 * drag-rejection check now runs at such a position (while the bot is thinking), and a
 * drag at a user-to-move earlier position is checked to branch. */
test('drag moves are rejected at a bot-to-move earlier position; state unchanged; game continues after End', async ({
  page,
}) => {
  await page.goto('/?testBot=e5,Nf6&testBotDelayMs=1000#/explorer')
  await clickMove(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5', { timeout: 5000 })
  await clickMove(page, 'b1', 'c3')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft') // view after 1.e4 (Black = bot to move) while the bot is thinking
  await expect(page.getByTestId('move-1')).toHaveAttribute('aria-current', 'step')
  // a LEGAL move for the side to move (Black), so only the read-only rule can reject it
  await drag(page, 'g8', 'f6')
  await expect(piece(page, 'g8')).toBeVisible()
  await expect(piece(page, 'f6')).toHaveCount(0)
  await page.waitForTimeout(1500) // bot reply lands meanwhile
  await expect(page.getByTestId('move-1')).toHaveAttribute('aria-current', 'step')
  await expect(page.getByTestId('move-3')).toHaveText('Nc3') // the rejected drag changed nothing
  await expect(page.getByTestId('move-4')).toHaveText('Nf6')
  await expect(page.getByTestId('move-5')).toHaveCount(0)
  await page.keyboard.press('End')
  await expect(piece(page, 'f6')).toBeVisible()
  await expect(piece(page, 'c3')).toBeVisible()
  await clickMove(page, 'g1', 'f3')
  await expect(piece(page, 'f3')).toBeVisible()
})

test('a drag at a user-to-move earlier position branches (T-217)', async ({ page }) => {
  await page.goto('/?testBot=e5,Nf6#/explorer')
  await clickMove(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await clickMove(page, 'b1', 'c3')
  await expect(page.getByTestId('move-4')).toHaveText('Nf6')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft') // after 1...e5: White (user) to move
  await expect(page.getByTestId('move-2')).toHaveAttribute('aria-current', 'step')
  await drag(page, 'd2', 'd4')
  await expect(page.getByTestId('move-3')).toHaveText('d4')
  await expect(page.getByTestId('nav-next')).toBeDisabled()
  await expect(piece(page, 'c3')).toHaveCount(0)
  await expect(piece(page, 'b1')).toBeVisible()
})

test('an analysis result arriving while an earlier position is viewed is applied without moving the view', async ({
  page,
}) => {
  await page.goto('/?testBot=d5&testBotDelayMs=1500#/explorer')
  await clickMove(page, 'd2', 'd4') // not in the Vienna book: needs engine analysis
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByTestId('jump-start')).toHaveAttribute('aria-current', 'step')
  await expect(page.getByTestId('move-label-1')).toBeVisible({ timeout: 8000 })
  await expect(page.getByTestId('jump-start')).toHaveAttribute('aria-current', 'step')
  await expect(piece(page, 'd2')).toBeVisible()
})

test('arrow keys do not navigate from the ELO slider', async ({ page }) => {
  await page.goto('/#/explorer')
  await clickMove(page, 'e2', 'e4')
  await expect(page.getByTestId('move-1')).toBeVisible()
  await openGear(page)
  const slider = page.getByTestId('elo-slider')
  const before = await slider.inputValue()
  await slider.focus()
  await page.keyboard.press('ArrowLeft')
  expect(await slider.inputValue()).not.toBe(before)
  await expect(page.getByTestId('nav-next')).toBeDisabled()
})
