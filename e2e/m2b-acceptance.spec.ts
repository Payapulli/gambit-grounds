import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { clickMenu } from './menu'

/*
 * M2b acceptance (T-219): one spec that walks the M2b features end to end with
 * the real Stockfish worker and scripted bot replies (?testBot=...): eval bar
 * (T-216), branching from an earlier position and Undo (T-217), and the
 * "Bot replies" switch / manual mode (T-218). Selectors and flows are taken from
 * e2e/eval-bar.spec.ts, e2e/branch.spec.ts and e2e/manual-mode.spec.ts, which
 * are left untouched. Writes docs/screenshots/m2b-{eval-bar,branch,manual-mode}.png.
 */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
const piece = (page: Page, s: string) => page.getByTestId(`piece-${s}`)
const bar = (page: Page) => page.getByTestId('eval-bar')
const barLabel = (page: Page) => page.getByTestId('eval-bar-label')
const toggle = (page: Page) => page.getByRole('switch', { name: 'Bot replies' })
const SHOTS = 'docs/screenshots'
const CP_LABEL = /^(\+|-)?\d+\.\d$/
const ENGINE_LABELS = /^(Good|Inaccuracy|Mistake|Blunder|Not evaluated)$/
const ANY_LABEL = /^(Book|Good|Inaccuracy|Mistake|Blunder|Not evaluated)$/

async function mv(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

test.setTimeout(120000)

test.describe('M2b acceptance: eval bar', () => {
  test('visible, updates after a move, flips with the board', async ({ page }) => {
    await page.goto('/?testBot=e5,Nf6#/explorer')
    await expect(bar(page)).toBeVisible()
    await expect(bar(page)).toHaveAttribute('data-state', 'ready', { timeout: 30000 })
    const startShare = await bar(page).getAttribute('data-white-share')
    const startLabel = (await barLabel(page).textContent()) ?? ''
    expect(startLabel).toMatch(CP_LABEL)

    await mv(page, 'e2', 'e4')
    await expect(page.getByTestId('move-2')).toHaveText('e5')
    // The bar now describes the new position (the evaluation of the start position is replaced).
    await expect(bar(page)).toHaveAttribute('data-state', 'ready', { timeout: 30000 })
    await expect
      .poll(async () => `${await barLabel(page).textContent()}|${await bar(page).getAttribute('data-white-share')}`, {
        timeout: 30000,
      })
      .not.toBe(`${startLabel}|${startShare}`)
    await expect(barLabel(page)).toHaveText(CP_LABEL)
    await page.screenshot({ path: `${SHOTS}/m2b-eval-bar.png`, fullPage: true })

    // Flip: White's segment moves from the bottom to the top, and back.
    await expect(page.getByTestId('eval-bar-white')).toHaveClass(/from-bottom/)
    await page.getByTestId('flip').click()
    await expect(bar(page)).toHaveAttribute('data-bottom', 'b')
    await expect(page.getByTestId('eval-bar-white')).toHaveClass(/from-top/)
    await page.getByTestId('flip').click()
    await expect(page.getByTestId('eval-bar-white')).toHaveClass(/from-bottom/)
  })

  test('shows a forced mate as M<n>', async ({ page }) => {
    // 1.e4 f6 2.d4 g5: White has Qh5#, mate in 1.
    await page.goto('/?testBot=f6,g5#/explorer')
    await mv(page, 'e2', 'e4')
    await expect(page.getByTestId('move-2')).toHaveText('f6')
    await mv(page, 'd2', 'd4')
    await expect(page.getByTestId('move-4')).toHaveText('g5')
    await expect(barLabel(page)).toHaveText('M1', { timeout: 30000 })
    await expect(bar(page)).toHaveAttribute('aria-label', 'Evaluation M1, White mates in 1')
    await expect(bar(page)).toHaveAttribute('data-white-share', '100.0')
  })
})

test.describe('M2b acceptance: branch from an earlier position', () => {
  test('Left then a different move branches; old-line delayed results are ignored; feedback is not stale', async ({
    page,
  }) => {
    // The bot's n-th entry is its n-th move in the current game, so after the branch the script follows the new line.
    await page.goto('/?testBot=e5,Nc6,Nf6&testBotDelayMs=1500#/explorer')
    await mv(page, 'e2', 'e4')
    await expect(page.getByTestId('move-2')).toHaveText('e5', { timeout: 5000 })
    await mv(page, 'b1', 'c3')
    await expect(page.getByTestId('move-4')).toHaveText('Nc6', { timeout: 5000 })
    await expect(page.getByTestId('feedback-move')).toHaveText('2. Nc3')
    await mv(page, 'f1', 'c4') // the reply (the old line's 3rd entry, Nf6) is now pending
    await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'thinking')
    await expect(page.getByTestId('feedback-move')).toHaveText('3. Bc4')

    // Left x3 lands after 1...e5 (user to move); a different move branches.
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await expect(page.getByTestId('move-2')).toHaveAttribute('aria-current', 'step')
    await expect(page.getByTestId('nav-next')).toBeEnabled()
    await mv(page, 'g1', 'f3')
    await expect(page.getByTestId('move-3')).toHaveText('Nf3')
    await expect(page.getByTestId('move-4')).toHaveCount(0)
    await expect(page.getByTestId('nav-next')).toBeDisabled()
    // Stale-feedback check: right away the feedback is for the new move, never the discarded 3.Bc4.
    await expect(page.getByTestId('feedback-move')).toHaveText('2. Nf3')

    // The new line's bot reply (its 2nd entry) arrives; the old line's pending reply never does.
    await expect(page.getByTestId('move-4')).toHaveText('Nc6', { timeout: 5000 })
    await page.waitForTimeout(2000) // longer than any reply delay
    const list = page.getByTestId('move-list')
    await expect(list).not.toContainText('Nf6')
    await expect(list).not.toContainText('Bc4')
    await expect(list).not.toContainText('Nc3')
    await expect(page.getByTestId('move-5')).toHaveCount(0)
    await expect(piece(page, 'f3')).toHaveAttribute('data-piece', 'wn')
    await expect(piece(page, 'c3')).toHaveCount(0)
    await expect(piece(page, 'c4')).toHaveCount(0)
    await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'your-move')

    // Feedback still describes the branch move after everything settled, with an engine label.
    await expect(page.getByTestId('feedback-move')).toHaveText('2. Nf3')
    await expect(page.getByTestId('feedback-label')).toHaveText(ENGINE_LABELS, { timeout: 15000 })
    await expect(page.getByTestId('feedback-text')).toContainText('Out of book (book moves here: Nc3)')
    await expect(page.getByTestId('feedback-text')).not.toContainText('Bc4')
    await expect(page.getByTestId('eval-bar')).toHaveAttribute('data-state', 'ready', { timeout: 30000 })
    await page.screenshot({ path: `${SHOTS}/m2b-branch.png`, fullPage: true })
  })

  test('Undo button takes back one full move (the bot reply and the user move)', async ({ page }) => {
    await page.goto('/?testBot=e5,Nc6#/explorer')
    await mv(page, 'e2', 'e4')
    await expect(page.getByTestId('move-2')).toHaveText('e5')
    await mv(page, 'b1', 'c3')
    await expect(page.getByTestId('move-4')).toHaveText('Nc6')
    await clickMenu(page, 'undo')
    await expect(page.getByTestId('move-3')).toHaveCount(0)
    await expect(page.getByTestId('move-4')).toHaveCount(0)
    await expect(page.getByTestId('move-2')).toHaveText('e5')
    await expect(page.getByTestId('move-2')).toHaveAttribute('aria-current', 'step')
    await expect(piece(page, 'b1')).toHaveAttribute('data-piece', 'wn')
    await expect(piece(page, 'c3')).toHaveCount(0)
    await expect(piece(page, 'c6')).toHaveCount(0)
  })
})

test.describe('M2b acceptance: bot toggle / manual mode', () => {
  test('OFF: both colours moved by hand with feedback each time; the setting persists after reload', async ({
    page,
  }) => {
    await page.goto('/#/explorer') // the real engine bot
    await expect(toggle(page)).toBeChecked()
    await toggle(page).uncheck()
    await expect(toggle(page)).not.toBeChecked()
    await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'manual')

    await mv(page, 'e2', 'e4')
    await expect(page.getByTestId('move-1')).toHaveText('e4')
    await expect(page.getByTestId('feedback-move')).toHaveText('White: 1. e4')
    await expect(page.getByTestId('feedback-label')).toHaveText(ANY_LABEL, { timeout: 15000 })

    await mv(page, 'e7', 'e5')
    await expect(page.getByTestId('move-2')).toHaveText('e5')
    await expect(page.getByTestId('feedback-move')).toHaveText('Black: 1... e5')
    await expect(page.getByTestId('feedback-label')).toHaveText(ANY_LABEL, { timeout: 15000 })

    await mv(page, 'b1', 'c3')
    await expect(page.getByTestId('move-3')).toHaveText('Nc3')
    await expect(page.getByTestId('feedback-move')).toHaveText('White: 2. Nc3')
    await expect(page.getByTestId('feedback-label')).toHaveText(ANY_LABEL, { timeout: 15000 })

    await mv(page, 'b8', 'c6')
    await expect(page.getByTestId('move-4')).toHaveText('Nc6')
    await expect(page.getByTestId('feedback-move')).toHaveText('Black: 2... Nc6')
    await expect(page.getByTestId('feedback-label')).toHaveText(ANY_LABEL, { timeout: 15000 })
    await expect(page.getByTestId('eval-bar')).toHaveAttribute('data-state', 'ready', { timeout: 30000 })
    await page.screenshot({ path: `${SHOTS}/m2b-manual-mode.png`, fullPage: true })

    // The bot never moves.
    await page.waitForTimeout(2000)
    await expect(page.getByTestId('move-5')).toHaveCount(0)
    await expect(page.getByTestId('turn-indicator')).toHaveText('White to move')

    // Persisted across reload (OFF), and ON persists too.
    await page.reload()
    await expect(toggle(page)).not.toBeChecked()
    await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'manual')
    await toggle(page).check()
    await page.reload()
    await expect(toggle(page)).toBeChecked()
  })
})
