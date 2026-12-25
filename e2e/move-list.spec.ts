import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

/* T-221: two-column move list, quality icons, first/prev/next/last row, no "Back to latest". */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
const piece = (page: Page, s: string) => page.getByTestId(`piece-${s}`)
const toggle = (page: Page) => page.getByRole('switch', { name: 'Bot replies' })

async function mv(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

test.setTimeout(120000)

test('navigation row: first/prev/next/last with labels, tooltips and disabled states', async ({ page }) => {
  await page.goto('/?testBot=e5,Nf6#/explorer')
  const first = page.getByTestId('nav-first')
  const prev = page.getByTestId('nav-prev')
  const next = page.getByTestId('nav-next')
  const last = page.getByTestId('nav-last')
  for (const [btn, name] of [
    [first, 'First move'],
    [prev, 'Previous move'],
    [next, 'Next move'],
    [last, 'Last move'],
  ] as const) {
    await expect(btn).toHaveAttribute('aria-label', name)
    await expect(btn).toHaveAttribute('title', name)
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible()
  }
  // empty game: nothing to navigate
  for (const b of [first, prev, next, last]) await expect(b).toBeDisabled()

  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await mv(page, 'b1', 'c3')
  await expect(page.getByTestId('move-4')).toHaveText('Nf6')

  // at the latest ply: first/prev enabled, next/last disabled
  await expect(first).toBeEnabled()
  await expect(prev).toBeEnabled()
  await expect(next).toBeDisabled()
  await expect(last).toBeDisabled()

  await prev.click()
  await expect(page.getByTestId('move-3')).toHaveAttribute('aria-current', 'step')
  await expect(next).toBeEnabled()
  await expect(last).toBeEnabled()

  await first.click()
  await expect(page.getByTestId('jump-start')).toHaveAttribute('aria-current', 'step')
  await expect(piece(page, 'e2')).toBeVisible()
  await expect(first).toBeDisabled()
  await expect(prev).toBeDisabled()
  await expect(next).toBeEnabled()
  await expect(last).toBeEnabled()

  await next.click()
  await expect(page.getByTestId('move-1')).toHaveAttribute('aria-current', 'step')

  await last.click()
  await expect(page.getByTestId('move-4')).toHaveAttribute('aria-current', 'step')
  await expect(next).toBeDisabled()
  await expect(last).toBeDisabled()

  // keyboard keeps working alongside the buttons
  await page.keyboard.press('Home')
  await expect(first).toBeDisabled()
  await page.keyboard.press('End')
  await expect(last).toBeDisabled()
})

test('no "Back to latest" or earlier-position banner while viewing an earlier position', async ({ page }) => {
  await page.goto('/?testBot=e5#/explorer')
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByTestId('move-1')).toHaveAttribute('aria-current', 'step')
  await expect(page.getByText('Back to latest')).toHaveCount(0)
  await expect(page.getByText(/earlier position/i)).toHaveCount(0)
  await expect(page.getByText(/later moves are then discarded/i)).toHaveCount(0)
  await expect(page.getByRole('button', { name: /back to latest/i })).toHaveCount(0)
  await expect(page.getByTestId('viewing-earlier')).toHaveCount(0)
  await expect(page.getByTestId('jump-latest')).toHaveCount(0)
  await expect(page.getByTestId('branch-hint')).toHaveCount(0)
})

test('manual mode: table layout, icons with text alternatives for both sides, auto-scroll in a short viewport', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 420 })
  await page.goto('/#/explorer')
  await toggle(page).uncheck()

  // 12 full moves (24 plies), no repetition, castling by moving the king.
  const line: Array<[string, string]> = [
    ['e2', 'e4'], ['e7', 'e5'], ['g1', 'f3'], ['b8', 'c6'], ['f1', 'b5'], ['a7', 'a6'],
    ['b5', 'a4'], ['g8', 'f6'], ['e1', 'g1'], ['f8', 'e7'], ['f1', 'e1'], ['b7', 'b5'],
    ['a4', 'b3'], ['d7', 'd6'], ['c2', 'c3'], ['e8', 'g8'], ['h2', 'h3'], ['c6', 'b8'],
    ['d2', 'd4'], ['b8', 'd7'], ['c3', 'c4'], ['c7', 'c6'], ['b1', 'd2'], ['c8', 'b7'],
  ]
  for (const [i, [from, to]] of line.entries()) {
    await mv(page, from, to)
    await expect(page.getByTestId(`move-${i + 1}`)).toBeVisible()
  }
  await expect(page.getByTestId('move-24')).toHaveAttribute('aria-current', 'step')

  // compact table: move number, White, Black
  const table = page.getByTestId('move-list')
  await expect(table.locator('tr')).toHaveCount(13) // header + 12 rows
  const row = page.getByTestId('move-row-1')
  await expect(row.locator('th')).toHaveText('1.')
  await expect(row.locator('td').nth(0)).toContainText('e4')
  await expect(row.locator('td').nth(1)).toContainText('e5')

  // icons for both sides: Book on plies 1 and 2, and an engine label further on
  await expect(page.getByTestId('move-label-1')).toHaveAttribute('data-label', 'book')
  await expect(page.getByTestId('move-label-2')).toHaveAttribute('data-label', 'book')
  const icon = page.getByTestId('move-label-1').getByRole('img', { name: 'Book' })
  await expect(icon).toBeVisible()
  await expect(page.getByTestId('move-label-1')).toHaveAttribute('title', 'Book')
  await expect(
    page.locator('[data-testid^="move-label-"][data-label="good"], [data-testid^="move-label-"][data-label="inaccuracy"], [data-testid^="move-label-"][data-label="mistake"], [data-testid^="move-label-"][data-label="blunder"]').first(),
  ).toBeVisible({ timeout: 60000 })

  // the list scrolls, and the current move is inside the visible part
  const scroller = page.locator('.move-scroll')
  const inView = async (testId: string) => {
    const box = await scroller.boundingBox()
    const cur = await page.getByTestId(testId).boundingBox()
    expect(box && cur).toBeTruthy()
    expect(cur!.y).toBeGreaterThanOrEqual(box!.y - 1)
    expect(cur!.y + cur!.height).toBeLessThanOrEqual(box!.y + box!.height + 1)
  }
  expect(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
  await inView('move-24')

  await page.keyboard.press('Home')
  await expect(page.getByTestId('jump-start')).toHaveAttribute('aria-current', 'step')
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(0)
  await inView('move-1')

  await page.getByTestId('nav-last').click()
  await expect(page.getByTestId('move-24')).toHaveAttribute('aria-current', 'step')
  await inView('move-24')

  await page.getByTestId('move-5').click()
  await expect(page.getByTestId('move-5')).toHaveAttribute('aria-current', 'step')
  await expect(piece(page, 'b5')).toBeVisible() // 3.Bb5 on the board
  await inView('move-5')
})
