import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

/*
 * Feedback card v2 (T-208). Feedback comes from the real Stockfish worker;
 * bot replies are scripted with ?testBot=... . Positions (after 1.e4 e5):
 *   2.Nf3 -> Good (engine top move); 2.Qh5 -> Inaccuracy (engine prefers Nf3 with a
 *   line longer than 3 moves, so the long line sits in "Engine details"). Labels near a
 *   threshold can flip, so the Inaccuracy test accepts "Inaccuracy or worse".
 */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
const SHOTS = 'docs/screenshots'

async function mv(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

test.setTimeout(60000)

async function afterE4E5(page: Page) {
  await page.goto('/?testBot=e5')
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
}

/** feedback-reason holds exactly one sentence: one terminal full stop, none before it. */
const ONE_SENTENCE = /^[^.!?]+[.!?]$/

async function expectOneReasonSentence(page: Page) {
  const reason = page.getByTestId('feedback-reason')
  await expect(reason).toHaveCount(1)
  await expect(reason).toBeVisible()
  const text = ((await reason.textContent()) ?? '').trim()
  expect(text).toMatch(ONE_SENTENCE)
}

test('Good move card: badge + move, one reason, no alternative, no idea line, no long engine line', async ({ page }) => {
  await afterE4E5(page)
  await mv(page, 'g1', 'f3')
  await expect(page.getByTestId('feedback-label')).toHaveText('Good', { timeout: 5000 })
  await expect(page.getByTestId('feedback-move')).toHaveText('2. Nf3')
  await expectOneReasonSentence(page)
  // The engine verdict is kept, in the collapsed "More about this move" region.
  await expect(page.getByTestId('feedback-reason')).not.toContainText("engine's best move")
  const moreToggle = page.getByTestId('feedback-more-toggle')
  await expect(moreToggle).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByTestId('feedback-more-body')).toBeHidden()
  await moreToggle.click()
  await expect(moreToggle).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByTestId('feedback-more-body')).toBeVisible()
  await expect(page.getByTestId('feedback-more-body')).toContainText("engine's best move")
  await expect(page.getByTestId('feedback-idea')).toHaveCount(0)
  await expect(page.getByTestId('feedback-alternative')).toHaveCount(0)
  await expect(page.getByTestId('engine-details')).toHaveCount(0)
})

test('Inaccuracy card: one alternative with at most 3 moves; long line only in collapsed Engine details', async ({ page }) => {
  await afterE4E5(page)
  await mv(page, 'd1', 'h5')
  await expect(page.getByTestId('feedback-label')).toHaveText(/^(Inaccuracy|Mistake|Blunder)$/, { timeout: 5000 })
  await expect(page.getByTestId('feedback-move')).toHaveText('2. Qh5')
  // T-313: an inaccuracy or worse shows a reason only when a detector confirms one (then
  // exactly one sentence); otherwise only the eval swing and the engine's better move.
  const reason = page.getByTestId('feedback-reason')
  expect(await reason.count()).toBeLessThanOrEqual(1)
  if ((await reason.count()) === 1) await expectOneReasonSentence(page)
  await expect(page.getByTestId('feedback-swing')).toContainText('Engine eval:')
  await expect(page.getByTestId('feedback-text')).not.toContainText('Engine prefers')
  await expect(page.getByTestId('feedback-idea')).toHaveCount(0)

  const alt = page.getByTestId('feedback-alternative')
  await expect(alt).toHaveCount(1)
  await expect(alt).toContainText("The engine's move here is Nf3")
  const line = /with the line ([^.]*)\./.exec((await alt.textContent()) ?? '')?.[1] ?? ''
  const moves = line.split(' ').filter(Boolean)
  expect(moves.length).toBeGreaterThan(0)
  expect(moves.length).toBeLessThanOrEqual(3)

  const toggle = page.getByTestId('engine-details-toggle')
  const body = page.getByTestId('engine-details-body')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(body).toBeHidden()
  await expect(page.getByTestId('feedback-text')).not.toContainText('Engine line:')
  await page.screenshot({ path: `${SHOTS}/m2-feedback-card.png`, fullPage: true })
})

test('Engine details toggle works from the keyboard and exposes aria-expanded', async ({ page }) => {
  await afterE4E5(page)
  await mv(page, 'd1', 'h5')
  const toggle = page.getByTestId('engine-details-toggle')
  await expect(toggle).toBeVisible({ timeout: 5000 })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  // aria-controls points at the (unique, useId-generated) region it toggles.
  const controls = await toggle.getAttribute('aria-controls')
  expect(controls).toBeTruthy()
  await expect(page.getByTestId('engine-details-body')).toHaveAttribute('id', controls!)
  await toggle.focus()
  await page.keyboard.press('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  const body = page.getByTestId('engine-details-body')
  await expect(body).toBeVisible()
  await expect(body).toContainText('Engine line: Nf3')
  await page.keyboard.press('Space')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(body).toBeHidden()
})

test('Glossary term in an explanation shows an accessible definition tooltip', async ({ page }) => {
  await page.goto('/?testBot=d5')
  await mv(page, 'd2', 'd4')
  await expect(page.getByTestId('move-2')).toHaveText('d5')
  await mv(page, 'c2', 'c4') // attacks the defended d5 pawn with a pawn: "(a pawn break)"
  const term = page.getByTestId('glossary-term').first()
  await expect(term).toHaveAttribute('data-term', 'pawn break', { timeout: 5000 })
  const tip = page.getByTestId('glossary-tooltip').first()
  const id = await term.getAttribute('aria-describedby')
  expect(id).toBeTruthy()
  await expect(tip).toHaveAttribute('id', id!)
  await expect(tip).toBeHidden()

  // keyboard focus opens it, Escape closes it
  await term.focus()
  await expect(tip).toBeVisible()
  await expect(tip).toContainText('A pawn move that attacks an enemy pawn')
  await page.keyboard.press('Escape')
  await expect(tip).toBeHidden()
  await term.blur()

  // hover also opens it
  await term.hover()
  await expect(tip).toBeVisible()
})
