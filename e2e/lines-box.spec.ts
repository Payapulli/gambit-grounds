import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { openGear } from './menu'

/*
 * T-224: engine suggestions box and board arrows, with the real Stockfish
 * worker. Manual mode (Bot replies off) shows lines for both sides.
 */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
const toggle = (page: Page) => page.getByRole('switch', { name: 'Bot replies' })
const evals = (page: Page) => page.locator('[data-testid^="line-eval-"]')

async function mv(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

test.setTimeout(120000)

test('lines box: 3 rows with evals, dimming attribute, click plays, arrows toggle persists', async ({ page }) => {
  await page.goto('/#/explorer')
  await toggle(page).uncheck()
  await expect(page.getByTestId('lines-box')).toContainText('Engine suggestions')
  await expect(evals(page)).toHaveCount(3, { timeout: 30000 })
  for (const t of await evals(page).allTextContents()) expect(t).toMatch(/^(-?M\d+|[+-]?\d+\.\d)$/)
  for (let i = 0; i < 3; i++) {
    await expect(page.getByTestId(`line-row-${i}`)).toHaveAttribute('data-dimmed', /^(true|false)$/)
  }
  await expect(page.getByTestId('line-row-0')).toHaveAttribute('data-dimmed', 'false')

  // Arrows: one prominent, two subtle; toggle hides and persists across reload.
  await expect(page.getByTestId('arrow-best')).toHaveCount(1)
  await expect(page.getByTestId('arrow-alt')).toHaveCount(2)
  await openGear(page)
  await page.getByTestId('arrows-toggle').uncheck()
  await expect(page.getByTestId('line-arrows')).toHaveCount(0)
  await page.reload()
  await toggle(page).uncheck()
  await expect(evals(page)).toHaveCount(3, { timeout: 30000 })
  await expect(page.getByTestId('line-arrows')).toHaveCount(0)
  await openGear(page)
  await page.getByTestId('arrows-toggle').check()
  await expect(page.getByTestId('arrow-best')).toHaveCount(1)
  await page.keyboard.press('Escape') // the open menu overlaps the lines box
  await expect(page.getByTestId('gear-menu')).toBeHidden()

  // Clicking a row plays its first move; the lines update for the new position.
  const uci = await page.getByTestId('line-row-0').getAttribute('data-uci')
  const probe = page.getByTestId('top-lines-probe')
  const fenBefore = await probe.getAttribute('data-fen')
  await page.getByTestId('line-play-0').click()
  await expect(page.getByTestId(`piece-${uci!.slice(2, 4)}`)).toBeVisible()
  await expect.poll(() => probe.getAttribute('data-fen')).not.toBe(fenBefore)
  await expect(evals(page)).toHaveCount(3, { timeout: 30000 })
  const fenAfter = await probe.getAttribute('data-fen')
  expect(fenAfter).toContain(' b ')
})

test('earlier position shows its own lines and a row click branches', async ({ page }) => {
  await page.goto('/#/explorer')
  await toggle(page).uncheck()
  await mv(page, 'e2', 'e4')
  await mv(page, 'e7', 'e5')
  await expect(evals(page)).toHaveCount(3, { timeout: 30000 })
  await page.getByTestId('jump-start').click()
  const probe = page.getByTestId('top-lines-probe')
  await expect(evals(page)).toHaveCount(3, { timeout: 30000 })
  // The probe's fen is the shown (start) position and the rows belong to it.
  expect(await probe.getAttribute('data-fen')).toContain('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w')
  const uci = await page.getByTestId('line-row-1').getAttribute('data-uci')
  await page.getByTestId('line-play-1').click()
  await expect(page.getByTestId('move-list')).not.toContainText('e5')
  await expect(page.getByTestId(`piece-${uci!.slice(2, 4)}`)).toBeVisible()
  await expect(evals(page)).toHaveCount(3, { timeout: 30000 })
})

test('bot mode: nothing in the box and no arrows during the bot turn', async ({ page }) => {
  await page.goto('/#/explorer')
  await mv(page, 'e2', 'e4')
  // Sample the box repeatedly until it is the player's turn again: during the bot's turn it is empty.
  const deadline = Date.now() + 25000
  let sawBotTurn = false
  while (Date.now() < deadline) {
    const turn = (await page.getByTestId('turn-indicator').textContent()) ?? ''
    const shown = await evals(page).count()
    const arrows = await page.getByTestId('line-arrows').count()
    if (turn.startsWith('Black')) {
      sawBotTurn = true
      expect(shown).toBe(0)
      expect(arrows).toBe(0)
    } else if (sawBotTurn) break
    await page.waitForTimeout(40)
  }
  await expect(evals(page)).toHaveCount(3, { timeout: 30000 })
})

test('gear button announces a dialog; a press outside closes the menu', async ({ page }) => {
  await page.goto('/#/explorer')
  await expect(page.getByTestId('gear')).toHaveAttribute('aria-haspopup', 'dialog')
  await openGear(page)
  await expect(page.getByTestId('gear-menu')).toBeVisible()
  await page.mouse.click(3, 3) // the menu overlaps the lines box, so click the page corner
  await expect(page.getByTestId('gear-menu')).toBeHidden()
})
