import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

/*
 * MVP acceptance suite (T-108). Feedback always comes from the real Stockfish
 * worker (or the book data); bot replies are scripted with ?testBot=... unless
 * a test says "real engine bot".
 *
 * Engine data below was MEASURED with the real engine on 2026-12-24 by playing
 * each move in the app (the UI shows label + engine best move/line, not raw cp).
 * Position = after 1.e4 e5 unless noted. Classification thresholds are in
 * src/coach/classify.ts.
 *   2.Nf3  -> Good       ("This is the engine's top move.")
 *   2.Qh5  -> Inaccuracy (engine prefers Nf3, line Nf3 Nc6 d4 exd4 Nxd4 Nf6 ...)
 *   1.d4 d5 2.c4 Nf6 3.f3 -> Mistake (3/3 runs; "Engine prefers ..." text). Labels near a
 *       threshold can flip run to run (time-limited search): 1.e4 e5 2.Na3 and 2.f3 flipped
 *       between Mistake and Inaccuracy, so they are not used. See e2e/probe.spec.ts.
 *   1.e4 e5 2.Qh5 Nc6 3.Qxe5+ -> Blunder: queen on e5 can be captured (Nxe5);
 *       engine prefers Bc4. FEN before 3.Qxe5+:
 *       r1bqkbnr/pppp1ppp/2n5/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR w KQkq - 2 3
 *   1.f3 e5 2.g4?? -> Blunder: "Allows mate in 1 (Qh4#)"; engine prefers Nc3.
 *       FEN before 2.g4: rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2
 *   1.d4 d5 2.Nf3 -> Good; 2.h4 -> Inaccuracy (engine prefers c4), no book data.
 */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
const piece = (page: Page, s: string) => page.getByTestId(`piece-${s}`)
const label = (page: Page) => page.getByTestId('feedback-label')
const SHOTS = 'docs/screenshots'

async function mv(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

test.setTimeout(60000)

test('npm start serves the app: board is shown', async ({ page }) => {
  // Run against `npm start` (http://localhost:5173): the same server and port as `npm run dev`.
  await page.goto('/')
  await expect(page.getByTestId('board')).toBeVisible()
  await expect(page.locator('[data-testid^="piece-"]')).toHaveCount(32)
  await page.screenshot({ path: `${SHOTS}/main-screen.png`, fullPage: true })
})

test('Vienna Gambit line 1.e4 e5 2.Nc3 Nf6 3.f4 shows Book labels and the opening name', async ({ page }) => {
  await page.goto('/?testBot=e5,Nf6')
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await mv(page, 'b1', 'c3')
  await expect(page.getByTestId('move-4')).toHaveText('Nf6')
  await expect(page.getByTestId('feedback-opening')).toHaveText('Opening: Vienna Game')
  await mv(page, 'f2', 'f4')
  await expect(label(page)).toHaveText('Book')
  for (const n of [1, 3, 5]) await expect(page.getByTestId(`move-label-${n}`)).toHaveAttribute('data-label', 'book')
  await page.screenshot({ path: `${SHOTS}/feedback-book.png`, fullPage: true })
})

test('Good: 1.e4 e5 2.Nf3 is the engine top move', async ({ page }) => {
  await page.goto('/?testBot=e5')
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await mv(page, 'g1', 'f3')
  await expect(label(page)).toHaveText('Good', { timeout: 5000 })
  await expect(page.getByTestId('feedback-text')).toContainText("engine's top move")
  await page.screenshot({ path: `${SHOTS}/feedback-good.png`, fullPage: true })
})

test('Inaccuracy: 1.e4 e5 2.Qh5 (engine prefers Nf3)', async ({ page }) => {
  await page.goto('/?testBot=e5')
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await mv(page, 'd1', 'h5')
  await expect(label(page)).toHaveText('Inaccuracy', { timeout: 5000 })
  await expect(page.getByTestId('feedback-text')).toContainText('Engine prefers Nf3')
  await page.screenshot({ path: `${SHOTS}/feedback-inaccuracy.png`, fullPage: true })
})

test('Mistake: 1.d4 d5 2.c4 Nf6 3.f3', async ({ page }) => {
  await page.goto('/?testBot=d5,Nf6')
  await mv(page, 'd2', 'd4')
  await expect(page.getByTestId('move-2')).toHaveText('d5')
  await mv(page, 'c2', 'c4')
  await expect(page.getByTestId('move-4')).toHaveText('Nf6')
  await mv(page, 'f2', 'f3')
  await expect(label(page)).toHaveText('Mistake', { timeout: 5000 })
  await expect(page.getByTestId('feedback-text')).toContainText('Engine prefers')
  await page.screenshot({ path: `${SHOTS}/feedback-mistake.png`, fullPage: true })
})

test('Blunder: 1.e4 e5 2.Qh5 Nc6 3.Qxe5+?? hangs the queen', async ({ page }) => {
  await page.goto('/?testBot=e5,Nc6')
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await mv(page, 'd1', 'h5')
  await expect(page.getByTestId('move-4')).toHaveText('Nc6')
  await mv(page, 'h5', 'e5')
  await expect(label(page)).toHaveText('Blunder', { timeout: 5000 })
  await expect(page.getByTestId('feedback-text')).toContainText('queen on e5 undefended')
  await expect(page.getByTestId('feedback-text')).toContainText('Nxe5')
  await page.screenshot({ path: `${SHOTS}/feedback-blunder.png`, fullPage: true })
})

test('Blunder that allows mate, then play out to checkmate (fool\'s mate)', async ({ page }) => {
  await page.goto('/?testBot=e5,Qh4%23')
  await mv(page, 'f2', 'f3')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await mv(page, 'g2', 'g4')
  await expect(page.getByTestId('game-over')).toBeVisible({ timeout: 5000 })
  await expect(page.getByTestId('game-over-headline')).toContainText('Black wins')
  await expect(page.getByTestId('game-over-reason')).toContainText(/checkmate/i)
  await page.getByTestId('move-3').click()
  await expect(label(page)).toHaveText('Blunder', { timeout: 5000 })
  await expect(page.getByTestId('feedback-text')).toContainText('Allows mate in 1 (Qh4#)')
})

test('non-Vienna 1.d4: plays normally, no book data message, engine labels, no error', async ({ page }) => {
  await page.goto('/?testBot=d5')
  await mv(page, 'd2', 'd4')
  await expect(page.getByTestId('move-2')).toHaveText('d5')
  await mv(page, 'g1', 'f3')
  await expect(label(page)).toHaveText('Good', { timeout: 5000 })
  await expect(page.getByTestId('feedback-text')).toContainText('No book data for this line')
  await expect(page.getByTestId('bot-status')).not.toHaveAttribute('data-status', 'error')
  await expect(page.getByTestId('feedback-error')).toHaveCount(0)
})

test('undo restores the previous position and feedback', async ({ page }) => {
  await page.goto('/?testBot=e5,Nf6')
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await mv(page, 'b1', 'c3')
  await expect(page.getByTestId('move-4')).toHaveText('Nf6')
  await expect(page.getByTestId('feedback-opening')).toHaveText('Opening: Vienna Game')
  await page.getByTestId('undo').click()
  await expect(page.getByTestId('move-3')).toHaveCount(0)
  await expect(piece(page, 'b1')).toHaveAttribute('data-piece', 'wn')
  await expect(page.getByTestId('turn-indicator')).toHaveText('White to move')
  await expect(page.getByTestId('feedback-move')).toHaveText('1. e4')
  await expect(page.getByTestId('feedback-opening')).toHaveText('Opening: book, unnamed')
})

test('game as Black works end to end', async ({ page }) => {
  await page.goto('/?testBot=e4,Nc3')
  await page.getByTestId('new-game-black').click()
  await expect(page.getByTestId('move-1')).toHaveText('e4')
  await mv(page, 'e7', 'e5')
  await expect(label(page)).toHaveText('Book')
  await expect(page.getByTestId('move-3')).toHaveText('Nc3')
  await mv(page, 'g8', 'f6')
  await expect(label(page)).toHaveText('Book')
  await expect(page.getByTestId('feedback-opening')).toContainText('Vienna Game') // book names it "Vienna Game: Falkbeer Variation"
  await page.getByTestId('resign').click()
  await expect(page.getByTestId('game-over-headline')).toHaveText('White wins by resignation')
})

test('real engine: undo / new game while the bot search is in flight applies no stale bot move', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('elo-slider').fill('3190') // longest bot search, widens the in-flight window
  await mv(page, 'e2', 'e4')
  await expect(label(page)).toHaveText('Book') // feedback is out; the bot is still searching
  await expect(page.getByTestId('move-2')).toHaveCount(0)
  await page.getByTestId('undo').click()
  await page.waitForTimeout(4000)
  await expect(page.getByTestId('move-1')).toHaveCount(0)
  await expect(piece(page, 'e2')).toHaveAttribute('data-piece', 'wp')
  await expect(piece(page, 'e7')).toHaveAttribute('data-piece', 'bp')

  await mv(page, 'e2', 'e4')
  await expect(label(page)).toHaveText('Book')
  await page.getByTestId('new-game-white').click()
  await page.waitForTimeout(4000)
  await expect(page.getByTestId('move-1')).toHaveCount(0)
  await expect(page.locator('[data-testid^="piece-"]')).toHaveCount(32)
})

test('timing on the real engine bot: reply < 3 s and feedback < 2 s per move', async ({ page }) => {
  await page.goto('/')
  const plan: Array<[string, string]> = [['d2', 'd4'], ['g1', 'f3'], ['c1', 'f4']]
  for (const [i, [from, to]] of plan.entries()) {
    const moveNo = i * 2 + 1 // ply of the user's move; the bot replies on ply moveNo + 1
    const t0 = Date.now()
    await mv(page, from, to)
    await expect(label(page)).toHaveText(/^(Book|Good|Inaccuracy|Mistake|Blunder)$/, { timeout: 2000 })
    const feedbackMs = Date.now() - t0
    await expect(page.getByTestId(`move-${moveNo + 1}`)).toBeVisible({ timeout: 3000 })
    const replyMs = Date.now() - t0
    console.log(`TIMING ${from}${to}: feedback ${feedbackMs} ms, bot reply ${replyMs} ms`)
    expect(feedbackMs).toBeLessThan(2000)
    expect(replyMs).toBeLessThan(3000)
    await expect(page.getByTestId('bot-status')).toHaveAttribute('data-status', 'your-move')
  }
})
