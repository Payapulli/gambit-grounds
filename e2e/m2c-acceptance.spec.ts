import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { openGear } from './menu'

/*
 * T-225: M2c acceptance, against the real engine. Screenshots
 * m2c-layout-1280/mobile come from layout.spec.ts; the engine-lines and
 * gear-menu ones are produced here.
 */
const SHOTS = 'docs/screenshots'
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
const toggle = (page: Page) => page.getByRole('switch', { name: 'Bot replies' })
const evals = (page: Page) => page.locator('[data-testid^="line-eval-"]')
const mv = async (page: Page, from: string, to: string) => {
  await sq(page, from).click()
  await sq(page, to).click()
}

test.setTimeout(150000)
test.use({ viewport: { width: 1280, height: 720 } })

test('M2c acceptance: engine lines, switch, eval bar, nav row, move list, flip, screenshots', async ({ page }) => {
  await page.goto('/?testBot=e5,Nf6#/explorer')

  // Bot replies is a real switch and works.
  const sw = toggle(page)
  await expect(sw).toHaveAttribute('role', 'switch')
  await expect(sw).toBeChecked()

  // Eval bar always visible; no hide control; no "Back to latest" anywhere.
  await expect(page.getByTestId('eval-bar')).toBeVisible()
  await expect(page.getByRole('button', { name: /hide.*eval|eval.*hide/i })).toHaveCount(0)
  await expect(page.getByText(/back to latest/i)).toHaveCount(0)

  // Manual mode: engine lines for the start position.
  await sw.uncheck()
  await expect(sw).not.toBeChecked()
  await expect(evals(page)).toHaveCount(3, { timeout: 30000 })
  await page.screenshot({ path: `${SHOTS}/m2c-engine-lines.png` })

  // Clicking a line plays its move, lines refresh for the new position.
  const uci = await page.getByTestId('line-row-0').getAttribute('data-uci')
  await page.getByTestId('line-play-0').click()
  await expect(page.getByTestId(`piece-${uci!.slice(2, 4)}`)).toBeVisible()
  await expect(page.getByTestId('move-1')).toBeVisible()
  await expect(evals(page)).toHaveCount(3, { timeout: 30000 })

  // Play more moves manually, then use the navigation row.
  await mv(page, 'e7', 'e5')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await expect(evals(page)).toHaveCount(3, { timeout: 30000 })
  const first = page.getByTestId('nav-first')
  const prev = page.getByTestId('nav-prev')
  const next = page.getByTestId('nav-next')
  const last = page.getByTestId('nav-last')
  await expect(next).toBeDisabled()
  await expect(last).toBeDisabled()
  await expect(page.getByTestId('move-2')).toHaveAttribute('aria-current', 'step')
  await prev.click()
  await expect(page.getByTestId('move-1')).toHaveAttribute('aria-current', 'step')
  await first.click()
  await expect(page.getByTestId('jump-start')).toHaveAttribute('aria-current', 'step')
  await expect(first).toBeDisabled()
  await expect(prev).toBeDisabled()
  await next.click()
  await expect(page.getByTestId('move-1')).toHaveAttribute('aria-current', 'step')
  await last.click()
  await expect(page.getByTestId('move-2')).toHaveAttribute('aria-current', 'step')
  await expect(page.getByText(/back to latest/i)).toHaveCount(0)

  // Move list click jumps; lines update for that position, and branching replaces the old line.
  await page.getByTestId('move-1').click()
  await expect(page.getByTestId('move-1')).toHaveAttribute('aria-current', 'step')
  await expect(evals(page)).toHaveCount(3, { timeout: 30000 })
  const probe = page.getByTestId('top-lines-probe')
  expect(await probe.getAttribute('data-fen')).toContain(' b ')
  await page.getByTestId('line-play-1').click() // branch from move 1
  await expect(page.getByTestId('move-list')).toBeVisible()
  await expect(evals(page)).toHaveCount(3, { timeout: 30000 })
  expect(await probe.getAttribute('data-fen')).toContain(' w ')

  // Flip board.
  const before = (await sq(page, 'a1').boundingBox())!
  await page.getByTestId('flip').click()
  const after = (await sq(page, 'a1').boundingBox())!
  expect(after.y).toBeLessThan(before.y)

  // Gear menu screenshot.
  await openGear(page)
  await expect(page.getByTestId('gear-menu')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/m2c-gear-menu.png` })
})
