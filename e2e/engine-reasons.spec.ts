import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

/*
 * T-313: a mistake in a position WITHOUT a coach note shows ONE engine-and-
 * detector-grounded reason. Feedback comes from the real Stockfish worker;
 * the bot's reply is scripted (?testBot=e5).
 *
 * Position: 1.e4 e5 2.Ba6?? leaves the bishop on a6 undefended; every Black
 * capture of it (bxa6 or Nxa6) takes it for free, so the engine's reply
 * takes it and the card names that reply. There is no coach note for this
 * position and move (data/coach/vienna.json covers the Vienna lines only),
 * so no Coach section is shown.
 */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)

async function mv(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

test.setTimeout(60000)

test('a mistake without a coach note shows the engine-based reason, the eval swing and the better move', async ({ page }) => {
  await page.goto('/?testBot=e5')
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await mv(page, 'f1', 'a6')
  await expect(page.getByTestId('feedback-move')).toHaveText('2. Ba6')
  await expect(page.getByTestId('feedback-label')).toHaveText(/^(Mistake|Blunder)$/, { timeout: 8000 })

  const reason = page.getByTestId('feedback-reason')
  await expect(reason).toHaveCount(1)
  await expect(reason).toHaveText(/^Your bishop on a6 is undefended, and your opponent takes it with (bxa6|Nxa6)\.$/)
  await expect(page.getByTestId('feedback-swing')).toContainText('Engine eval:')
  await expect(page.getByTestId('feedback-alternative')).toContainText("The engine's move here is")
  await expect(page.getByTestId('coach-card')).toHaveCount(0)
})
