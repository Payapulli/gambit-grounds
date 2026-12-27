import { expect, test, type Page } from '@playwright/test'
import { Chess } from 'chess.js'

/**
 * T-608: the Daily Lines drill shows an eval bar of the position on the board
 * (White's view, flipped with the board), updated after every ply. It never
 * shows a best move. Real engine, synthetic data (fixed test date).
 */
const DATE = '2026-03-10'
const DELIBERATE = ['g2g4', 'b2b4', 'h2h4', 'a2a3', 'h2h3', 'g7g5', 'b7b5', 'h7h5', 'a7a6', 'h7h6']

async function boardFen(page: Page): Promise<string> {
  const sans = await page.locator('[data-testid^="drill-ply-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-san') ?? ''))
  const c = new Chess()
  for (const s of sans) c.move(s)
  return c.fen()
}

for (const vp of [
  { name: 'desktop', width: 1280, height: 720 },
  { name: 'mobile', width: 390, height: 844 },
]) {
  test(`Daily eval bar is present, labelled and updates after a move (${vp.name})`, async ({ page }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: vp.width, height: vp.height })
    await page.goto(`/?daily&testDate=${DATE}`)
    await page.getByTestId('daily-start').click()
    const status = page.getByTestId('drill-status')
    await expect(status).toHaveAttribute('data-phase', 'your-turn', { timeout: 15_000 })
    const bar = page.getByTestId('eval-bar')
    await expect(bar).toBeVisible()
    await expect(bar).toHaveAttribute('data-state', 'ready', { timeout: 15_000 })
    await expect(bar).toHaveAttribute('aria-label', /^Evaluation [+-]?M?\d/)
    const before = await bar.getAttribute('data-white-share')
    // Never reveals an answer: no arrows or lines next to it.
    await expect(page.getByTestId('line-arrows')).toHaveCount(0)
    await expect(page.getByTestId('lines-list')).toHaveCount(0)
    await page.screenshot({ path: `docs/screenshots/m4c-eval-bar-${vp.name}.png` })

    // A deliberate off-line move: the bar then shows the position after it.
    const legal = new Chess(await boardFen(page)).moves({ verbose: true })
    const pick = DELIBERATE.map((u) => legal.find((m) => `${m.from}${m.to}` === u)).find(Boolean)!
    await page.getByTestId(`square-${pick.from}`).click()
    await page.getByTestId(`square-${pick.to}`).click()
    await expect(status).toHaveAttribute('data-phase', /correcting|your-turn|done/, { timeout: 15_000 })
    await expect(bar).toHaveAttribute('data-state', 'ready')
    await expect.poll(async () => bar.getAttribute('data-white-share'), { timeout: 15_000 }).not.toBe(before)
  })
}
