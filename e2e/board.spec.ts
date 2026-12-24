import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
const piece = (page: Page, s: string) => page.getByTestId(`piece-${s}`)

async function clickMove(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

async function dragMove(page: Page, from: string, to: string) {
  const a = await sq(page, from).boundingBox()
  const b = await sq(page, to).boundingBox()
  if (!a || !b) throw new Error('square not visible')
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 })
  await page.mouse.up()
}

// Board mechanics are tested in two-player mode (`?testBot=off`: no bot, one
// person moves both sides, as before T-107), so the bot never moves pieces
// under the test. The game loop (bot, feedback) is covered in game-loop.spec.ts.
test.beforeEach(async ({ page }) => {
  await page.goto('/?testBot=off')
})

test('start position shows all 32 pieces and coordinates', async ({ page }) => {
  await expect(page.locator('[data-testid^="piece-"]')).toHaveCount(32)
  await expect(piece(page, 'e1')).toHaveAttribute('data-piece', 'wk')
  await expect(piece(page, 'd8')).toHaveAttribute('data-piece', 'bq')
  for (const f of 'abcdefgh') await expect(page.getByTestId(`coord-file-${f}`)).toBeVisible()
  for (const r of '12345678') await expect(page.getByTestId(`coord-rank-${r}`)).toBeVisible()
  await expect(page.getByTestId('board')).toHaveAttribute('data-orientation', 'white')
  await expect(page.getByTestId('turn-indicator')).toHaveText('White to move')
})

test('click-click move updates board, move list and last-move highlight', async ({ page }) => {
  await clickMove(page, 'e2', 'e4')
  await expect(piece(page, 'e4')).toHaveAttribute('data-piece', 'wp')
  await expect(piece(page, 'e2')).toHaveCount(0)
  await expect(page.getByTestId('move-1')).toHaveText('e4')
  await expect(sq(page, 'e2')).toHaveAttribute('data-last-move', 'true')
  await expect(sq(page, 'e4')).toHaveAttribute('data-last-move', 'true')
  await expect(page.getByTestId('turn-indicator')).toHaveText('Black to move')
})

test('drag-and-drop move works and an illegal drop snaps back', async ({ page }) => {
  await dragMove(page, 'e2', 'e4')
  await expect(piece(page, 'e4')).toHaveAttribute('data-piece', 'wp')
  await expect(piece(page, 'e2')).toHaveCount(0)
  await expect(page.getByTestId('move-1')).toHaveText('e4')

  // Black pawn e7 cannot reach e3: illegal, the piece snaps back.
  await dragMove(page, 'e7', 'e3')
  await expect(piece(page, 'e7')).toHaveAttribute('data-piece', 'bp')
  await expect(piece(page, 'e3')).toHaveCount(0)
  await expect(page.getByTestId('turn-indicator')).toHaveText('Black to move')
  await expect(page.getByTestId('move-2')).toHaveCount(0)
})

test('selecting a piece shows legal-move dots, captures are marked distinctly', async ({ page }) => {
  await sq(page, 'e2').click()
  await expect(page.getByTestId('legal-dot-e3')).toBeVisible()
  await expect(page.getByTestId('legal-dot-e4')).toBeVisible()
  await expect(page.locator('[data-testid^="legal-"]')).toHaveCount(2)

  await clickMove(page, 'e2', 'e4')
  await clickMove(page, 'd7', 'd5')
  await sq(page, 'e4').click()
  await expect(page.getByTestId('legal-capture-d5')).toBeVisible()
  await expect(page.getByTestId('legal-dot-e5')).toBeVisible()
  await expect(page.getByTestId('legal-dot-d5')).toHaveCount(0)

  await clickMove(page, 'e4', 'd5')
  await expect(page.locator('[data-testid^="legal-"]')).toHaveCount(0)
  await expect(
    page.getByTestId('captured-by-w').locator('[data-piece="bp"]'),
  ).toHaveCount(1)
})

test('flip reverses the board orientation', async ({ page }) => {
  const a1 = async () => (await sq(page, 'a1').boundingBox())!
  const a8 = async () => (await sq(page, 'a8').boundingBox())!
  expect((await a1()).y).toBeGreaterThan((await a8()).y)
  await page.getByTestId('flip').click()
  await expect(page.getByTestId('board')).toHaveAttribute('data-orientation', 'black')
  expect((await a1()).y).toBeLessThan((await a8()).y)
  await page.getByTestId('flip').click()
  await expect(page.getByTestId('board')).toHaveAttribute('data-orientation', 'white')
})

test('new game as Black puts Black at the bottom and resets the game', async ({ page }) => {
  await clickMove(page, 'e2', 'e4')
  await page.getByTestId('new-game-black').click()
  await expect(page.getByTestId('board')).toHaveAttribute('data-orientation', 'black')
  const a1 = (await sq(page, 'a1').boundingBox())!
  const a8 = (await sq(page, 'a8').boundingBox())!
  expect(a8.y).toBeGreaterThan(a1.y)
  await expect(piece(page, 'e2')).toHaveAttribute('data-piece', 'wp')
  await expect(page.getByTestId('move-1')).toHaveCount(0)
  await expect(page.locator('[data-testid^="piece-"]')).toHaveCount(32)

  await page.getByTestId('new-game-white').click()
  await expect(page.getByTestId('board')).toHaveAttribute('data-orientation', 'white')
})

test('resign shows the result and reason and locks the board', async ({ page }) => {
  await clickMove(page, 'e2', 'e4')
  await page.getByTestId('resign').click()
  await expect(page.getByTestId('game-over')).toBeVisible()
  await expect(page.getByTestId('game-over-headline')).toHaveText('Black wins by resignation')
  await expect(page.getByTestId('game-over-result')).toHaveText('0-1')
  await expect(page.getByTestId('game-over-reason')).toHaveText('resignation')
  await sq(page, 'e7').click()
  await expect(page.locator('[data-testid^="legal-"]')).toHaveCount(0)
  await expect(page.getByTestId('resign')).toBeDisabled()
})

test('undo restores the previous position', async ({ page }) => {
  await expect(page.getByTestId('undo')).toBeDisabled()
  await clickMove(page, 'e2', 'e4')
  await clickMove(page, 'e7', 'e5')
  await page.getByTestId('undo').click()
  await expect(piece(page, 'e7')).toHaveAttribute('data-piece', 'bp')
  await expect(piece(page, 'e5')).toHaveCount(0)
  await expect(piece(page, 'e4')).toHaveAttribute('data-piece', 'wp')
  await expect(page.getByTestId('move-2')).toHaveCount(0)
  await expect(page.getByTestId('turn-indicator')).toHaveText('Black to move')
  await page.getByTestId('undo').click()
  await expect(piece(page, 'e2')).toHaveAttribute('data-piece', 'wp')
  await expect(page.getByTestId('undo')).toBeDisabled()
})

test('clicking a move in the list rewinds the board; moves are locked until back at latest', async ({
  page,
}) => {
  await clickMove(page, 'e2', 'e4')
  await clickMove(page, 'e7', 'e5')
  await clickMove(page, 'g1', 'f3')
  await page.getByTestId('move-1').click()
  await expect(piece(page, 'e4')).toHaveAttribute('data-piece', 'wp')
  await expect(piece(page, 'e5')).toHaveCount(0)
  await expect(piece(page, 'f3')).toHaveCount(0)
  await expect(page.getByTestId('move-1')).toHaveAttribute('aria-current', 'step')
  await sq(page, 'e7').click()
  await expect(page.locator('[data-testid^="legal-"]')).toHaveCount(0)
  await page.getByTestId('jump-latest').click()
  await expect(piece(page, 'f3')).toHaveAttribute('data-piece', 'wn')
})

test('checkmate is highlighted and reported (fool\u2019s mate)', async ({ page }) => {
  await clickMove(page, 'f2', 'f3')
  await clickMove(page, 'e7', 'e5')
  await clickMove(page, 'g2', 'g4')
  await clickMove(page, 'd8', 'h4')
  await expect(sq(page, 'e1')).toHaveAttribute('data-check', 'true')
  await expect(page.getByTestId('move-4')).toHaveText('Qh4#')
  await expect(page.getByTestId('game-over-headline')).toHaveText('Black wins by checkmate')
})

test('promotion shows a picker with queen, rook, bishop and knight', async ({ page }) => {
  await clickMove(page, 'h2', 'h4')
  await clickMove(page, 'g7', 'g5')
  await clickMove(page, 'h4', 'g5')
  await clickMove(page, 'b8', 'c6')
  await clickMove(page, 'g5', 'g6')
  await clickMove(page, 'c6', 'b8')
  await clickMove(page, 'g6', 'h7')
  await clickMove(page, 'b8', 'c6')
  await sq(page, 'h7').click()
  await sq(page, 'g8').click()
  const picker = page.getByTestId('promotion-picker')
  await expect(picker).toBeVisible()
  for (const p of ['q', 'r', 'b', 'n']) await expect(page.getByTestId(`promote-${p}`)).toBeVisible()
  await page.getByTestId('promote-n').click()
  await expect(picker).toHaveCount(0)
  await expect(piece(page, 'g8')).toHaveAttribute('data-piece', 'wn')
  await expect(page.getByTestId('move-9')).toHaveText('hxg8=N')
})
