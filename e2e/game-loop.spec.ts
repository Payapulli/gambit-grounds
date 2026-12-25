import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { clickMenu, openGear } from './menu'

/*
 * Game loop (T-107). Bot replies are scripted with the documented test mode
 * (`?testBot=e5,Nf6`, optional `&testBotDelayMs=N`) unless a test says it
 * uses the real engine bot. Feedback always comes from the real Stockfish
 * worker (non-book moves) or the book data (book moves).
 */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
const piece = (page: Page, s: string) => page.getByTestId(`piece-${s}`)

async function clickMove(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

const ENGINE_LABELS = /^(Good|Inaccuracy|Mistake|Blunder|Not evaluated)$/

test('Vienna as White: Book labels with opening names, scripted bot replies, annotated move list', async ({ page }) => {
  await page.goto('/?testBot=e5,Nf6#/explorer')
  await expect(page.getByTestId('book-status')).toHaveText('Opening: starting position')
  await clickMove(page, 'e2', 'e4')
  await expect(page.getByTestId('feedback-label')).toHaveText('Book')
  // Book data has no name for 1.e4: shown as "book, unnamed".
  await expect(page.getByTestId('feedback-opening')).toHaveText('Opening: book, unnamed')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await clickMove(page, 'b1', 'c3')
  await expect(page.getByTestId('feedback-label')).toHaveText('Book')
  await expect(page.getByTestId('feedback-opening')).toHaveText('Opening: Vienna Game')
  await expect(page.getByTestId('feedback-text')).toHaveText(/^Book move: Vienna Game\./)
  await expect(page.getByTestId('move-4')).toHaveText('Nf6')
  await clickMove(page, 'f2', 'f4')
  await expect(page.getByTestId('feedback-label')).toHaveText('Book')
  await expect(page.getByTestId('move-label-1')).toHaveAttribute('data-label', 'book')
  await expect(page.getByTestId('move-label-3')).toHaveAttribute('data-label', 'book')
  await expect(page.getByTestId('move-label-5')).toHaveAttribute('data-label', 'book')
  await expect(page.getByTestId('move-label-2')).toHaveCount(0) // bot moves are not labelled
  await expect(page.getByTestId('move-1')).toHaveAttribute('aria-label', 'Go to move 1. e4, Book')

  // Clicking an earlier move shows that move's feedback.
  await page.getByTestId('move-3').click()
  await expect(page.getByTestId('feedback-move')).toHaveText('2. Nc3')
  await expect(page.getByTestId('feedback-opening')).toHaveText('Opening: Vienna Game')
  await page.getByTestId('move-1').click()
  await expect(page.getByTestId('feedback-move')).toHaveText('1. e4')
  await expect(page.getByTestId('feedback-opening')).toHaveText('Opening: book, unnamed')
})

test('owner feedback: 1.d4 is allowed, shows "No book data for this line" and engine-only feedback', async ({ page }) => {
  await page.goto('/?testBot=d5#/explorer')
  await expect(page.locator('[data-testid^="piece-"]')).toHaveCount(32) // standard start position
  await clickMove(page, 'd2', 'd4')
  await expect(page.getByTestId('feedback-label')).toHaveText(ENGINE_LABELS, { timeout: 5000 })
  await expect(page.getByTestId('feedback-label')).not.toHaveText('Not evaluated')
  await expect(page.getByTestId('feedback-text')).toContainText('No book data for this line')
  await expect(page.getByTestId('feedback-text')).toContainText('book moves here: e4') // what the book move was
  await expect(page.getByTestId('move-2')).toHaveText('d5')
  await expect(page.getByTestId('book-status')).toHaveText('No book data for this line')
  await clickMove(page, 'c2', 'c4')
  await expect(page.getByTestId('feedback-move')).toHaveText('2. c4')
  await expect(page.getByTestId('feedback-label')).toHaveText(ENGINE_LABELS, { timeout: 5000 })
  await expect(page.getByTestId('feedback-text')).toHaveText(/^No book data for this line\./)
  await expect(page.getByTestId('feedback-text')).not.toContainText('judged by engine evaluation only')
  await expect(page.getByTestId('move-label-3')).toHaveAttribute('data-label', /^(good|inaccuracy|mistake|blunder)$/)
  await expect(page.getByTestId('bot-status')).not.toHaveAttribute('data-status', 'error')
})

test('non-Vienna position shows the Lichess dataset opening name (T-204): 1.d4 Nf6 2.c4 g6', async ({ page }) => {
  await page.goto('/?testBot=Nf6,g6#/explorer')
  await expect(page.getByTestId('dataset-opening')).toHaveCount(0) // start position: nothing to name
  await clickMove(page, 'd2', 'd4')
  await expect(page.getByTestId('move-2')).toHaveText('Nf6')
  await clickMove(page, 'c2', 'c4')
  await expect(page.getByTestId('move-4')).toHaveText('g6')
  // data/raw/lichess-chess-openings/e.tsv line 248: E60, "Indian Defense: West Indian Defense", 1. d4 Nf6 2. c4 g6
  await expect(page.getByTestId('dataset-opening')).toHaveText(
    'Opening (Lichess dataset): Indian Defense: West Indian Defense (E60)',
  )
  // The Vienna book status is unchanged for lines it does not cover.
  await expect(page.getByTestId('book-status')).toHaveText('No book data for this line')
})

test('Vienna positions keep the book name and show no dataset line', async ({ page }) => {
  await page.goto('/?testBot=e5,Nf6#/explorer')
  await expect(page.getByTestId('book-status')).toHaveText('Opening: starting position')
  await clickMove(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await clickMove(page, 'b1', 'c3')
  await expect(page.getByTestId('move-4')).toHaveText('Nf6')
  await expect(page.getByTestId('book-status')).toHaveText(/^Opening: /)
  await expect(page.getByTestId('book-status')).not.toHaveText('No book data for this line')
  // Wait until the lazily loaded dataset has loaded, so the absence below is meaningful.
  await expect(page.getByTestId('feedback')).toHaveAttribute('data-eco', 'ready')
  await expect(page.getByTestId('dataset-opening')).toHaveCount(0)
})

test('leaving book shows the book move', async ({ page }) => {
  await page.goto('/?testBot=e5#/explorer')
  await clickMove(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await clickMove(page, 'g1', 'f3')
  await expect(page.getByTestId('feedback-label')).toHaveText(ENGINE_LABELS, { timeout: 5000 })
  await expect(page.getByTestId('feedback-text')).toContainText('Out of book (book moves here: Nc3)')
})

test('stale bot move: undo while the scripted reply is pending never applies it', async ({ page }) => {
  await page.goto('/?testBot=e5&testBotDelayMs=1500#/explorer')
  await clickMove(page, 'e2', 'e4')
  await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'thinking')
  await clickMenu(page, 'undo')
  await page.waitForTimeout(2500)
  await expect(page.getByTestId('move-1')).toHaveCount(0)
  await expect(piece(page, 'e7')).toHaveAttribute('data-piece', 'bp')
  await expect(piece(page, 'e2')).toHaveAttribute('data-piece', 'wp')
  await expect(page.getByTestId('turn-indicator')).toHaveText('White to move')
})

test('stale bot move: new game while the scripted reply is pending never applies it', async ({ page }) => {
  await page.goto('/?testBot=e5&testBotDelayMs=1500#/explorer')
  await clickMove(page, 'e2', 'e4')
  await clickMenu(page, 'new-game-white')
  await page.waitForTimeout(2500)
  await expect(page.getByTestId('move-1')).toHaveCount(0)
  await expect(page.locator('[data-testid^="piece-"]')).toHaveCount(32)
})

test('stale bot move with the real engine: undo right after 1.d4 leaves the start position', async ({ page }) => {
  await page.goto('/#/explorer')
  await clickMove(page, 'd2', 'd4')
  await clickMenu(page, 'undo')
  await page.waitForTimeout(3500)
  await expect(page.getByTestId('move-1')).toHaveCount(0)
  await expect(page.locator('[data-testid^="piece-"]')).toHaveCount(32)
  await expect(piece(page, 'd2')).toHaveAttribute('data-piece', 'wp')
})

test('undo takes back the user move and the bot reply', async ({ page }) => {
  await page.goto('/?testBot=e5#/explorer')
  await clickMove(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await clickMenu(page, 'undo')
  await expect(page.getByTestId('move-1')).toHaveCount(0)
  await expect(piece(page, 'e2')).toHaveAttribute('data-piece', 'wp')
  await expect(piece(page, 'e7')).toHaveAttribute('data-piece', 'bp')
  await expect(page.getByTestId('undo')).toBeDisabled()
})

test('real engine bot replies automatically as White and as Black', async ({ page }) => {
  await page.goto('/#/explorer')
  await clickMove(page, 'd2', 'd4')
  await expect(page.getByTestId('move-2')).toBeVisible({ timeout: 5000 })
  await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'your-move')
  await clickMenu(page, 'new-game-black')
  await expect(page.getByTestId('move-1')).toBeVisible({ timeout: 5000 }) // bot (White) moves first
  await expect(page.getByTestId('turn-indicator')).toHaveText('Black to move')
})

test('resign as Black: White wins', async ({ page }) => {
  await page.goto('/?testBot=e4#/explorer')
  await clickMenu(page, 'new-game-black')
  await expect(page.getByTestId('move-1')).toHaveText('e4')
  await clickMenu(page, 'resign')
  await expect(page.getByTestId('game-over-headline')).toHaveText('White wins by resignation')
})

test('ELO slider is limited to 1320..3190 and labelled approximate', async ({ page }) => {
  await page.goto('/#/explorer')
  await openGear(page)
  const slider = page.getByTestId('elo-slider')
  await expect(slider).toHaveAttribute('min', '1320')
  await expect(slider).toHaveAttribute('max', '3190')
  await expect(page.getByText('Bot strength (approx. Elo)')).toBeVisible()
  await expect(page.getByTestId('elo-note')).toContainText('Approximate')
  await slider.fill('2500')
  await expect(page.getByTestId('elo-value')).toHaveText('2500')
})

test('engine load failure shows an engine error instead of thinking forever', async ({ page }) => {
  await page.route('**/engine/stockfish-19-lite-single.js', (route) => route.abort())
  await page.goto('/#/explorer')
  await clickMove(page, 'd2', 'd4')
  await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'error', { timeout: 5000 })
  await expect(page.getByTestId('bot-status')).toContainText('Engine error')
  await expect(page.getByTestId('feedback-error')).toBeVisible()
})

// T-202: injected engine failures (test-only hook ?testEngineFault=..., see
// src/coach/testMode.ts). The session restarts the worker by itself; New game
// is never clicked, and the error message goes away once a retry succeeds.
test('injected worker crash: the engine error clears after an automatic restart, without New game', async ({ page }) => {
  await page.goto('/?testBot=d5&testEngineFault=crash&testEngineFaultCount=2#/explorer')
  // The advance analysis of the start position crashes (twice): an error is shown ...
  await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'error', { timeout: 10000 })
  await expect(page.getByTestId('bot-status')).toContainText('test fault: injected worker crash')
  // ... and goes away once a fresh worker answers.
  await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'your-move', { timeout: 15000 })
  await clickMove(page, 'd2', 'd4')
  await expect(page.getByTestId('feedback-label')).toHaveText(/^(Good|Inaccuracy|Mistake|Blunder)$/, { timeout: 5000 })
  await expect(page.getByTestId('move-2')).toHaveText('d5')
  await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'your-move')
  await expect(page.getByTestId('feedback-error')).toHaveCount(0)
})

test('injected watchdog timeout: the engine error clears after an automatic restart, without New game', async ({ page }) => {
  await page.goto('/?testBot=d5&testEngineFault=hang#/explorer')
  await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'error', { timeout: 15000 })
  await expect(page.getByTestId('bot-status')).toContainText('no bestmove within')
  await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'your-move', { timeout: 15000 })
  await clickMove(page, 'd2', 'd4')
  await expect(page.getByTestId('feedback-label')).toHaveText(/^(Good|Inaccuracy|Mistake|Blunder)$/, { timeout: 5000 })
  await expect(page.getByTestId('feedback-error')).toHaveCount(0)
})

test('test mode is off by default: no script, the real bot plays', async ({ page }) => {
  await page.goto('/#/explorer')
  await openGear(page)
  await expect(page.getByTestId('elo-slider')).toBeVisible() // only shown for the engine bot
  await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'your-move')
})
