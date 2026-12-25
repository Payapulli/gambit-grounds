import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { Chess } from 'chess.js'

/*
 * T-313: a mistake in a position without a coach note shows the engine-based,
 * board-confirmed reason sentence. Feedback comes from the real Stockfish
 * worker; Black's replies are scripted with ?testBot=... .
 *
 * Line: 1.e4 e5 2.Bc4 Nf6 3.Bxf7+?? (Bishop's Opening, outside the Vienna note
 * scope). The bishop on f7 gives check and no white piece guards f7, so the
 * king takes it: White simply loses a bishop for a pawn. That is a material
 * swing of about two pawns or more, far from the Inaccuracy/Mistake
 * thresholds, so the label is Mistake or Blunder on any search. The reason
 * sentence requires the engine's reply to be Kxf7 (the only capture of f7);
 * its board facts are checked with chess.js below.
 */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)

async function mv(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

test.setTimeout(90000)

test('mistake without a coach note: the card shows the engine-based reason (1.e4 e5 2.Bc4 Nf6 3.Bxf7+??)', async ({ page }) => {
  // Board facts behind the expected sentence.
  const c = new Chess()
  for (const m of ['e4', 'e5', 'Bc4', 'Nf6', 'Bxf7+']) c.move(m)
  expect(c.inCheck()).toBe(true)
  expect(c.attackers('f7', 'w')).toEqual([]) // no white guard of f7
  expect(c.attackers('f7', 'b')).toEqual(['e8']) // only the king can take

  await page.goto('/?testBot=e5,Nf6#/explorer')
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await mv(page, 'f1', 'c4')
  await expect(page.getByTestId('move-4')).toHaveText('Nf6')
  await mv(page, 'c4', 'f7')
  await expect(page.getByTestId('feedback-move')).toHaveText('3. Bxf7+', { timeout: 25000 })
  await expect(page.getByTestId('feedback-label')).toHaveText(/^(Mistake|Blunder)$/, { timeout: 25000 })
  await expect(page.getByTestId('coach-card')).toHaveCount(0) // no curated note for this position
  await expect(page.getByTestId('feedback-reason')).toHaveText('Your bishop on f7 is open to capture, and your opponent takes it with Kxf7.')
  await expect(page.getByTestId('feedback-alternative')).toContainText('Engine prefers')
  await page.screenshot({ path: 'docs/screenshots/m3-mistake-reason.png', fullPage: true })
})
