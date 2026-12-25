import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { Chess } from 'chess.js'
import { openGear } from './menu'

/*
 * T-314: M3 acceptance against the real Stockfish worker. One spec that walks
 * the M3 promises end to end: analysis panel structure, Explore tab, arrows,
 * layout at three sizes, the Coach section (line idea, deviation text) and the
 * engine-based mistake reason. Black's replies are scripted with ?testBot=.
 */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
const evals = (page: Page) => page.locator('[data-testid^="line-eval-"]')
const SHOTS = 'docs/screenshots'
async function mv(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}
test.setTimeout(120000)

test('panel structure: badge, figurines, chevron expand, Analysis switch, depth text', async ({ page }) => {
  await page.goto('/#/explorer')
  await page.getByRole('switch', { name: 'Bot replies' }).uncheck()
  await expect(evals(page)).toHaveCount(3, { timeout: 30000 })
  for (const t of await evals(page).allTextContents()) expect(t).toMatch(/^(-?M\d+|[+-]?\d+\.\d)$/)
  await expect(page.getByTestId('engine-meta')).toHaveText(/depth=\d+ \| \S+/)
  // figurine notation: a piece move in a line row is drawn with a piece glyph
  await mv(page, 'e2', 'e4')
  await mv(page, 'e7', 'e5')
  await expect(evals(page)).toHaveCount(3, { timeout: 30000 })
  await mv(page, 'g1', 'f3')
  const cell = page.getByTestId('move-3')
  await expect(cell.locator('.san')).toHaveAttribute('data-san', 'Nf3')
  expect(await cell.locator('.fig-glyph').evaluate((el) => getComputedStyle(el, '::before').content)).toContain('\u265E')
  const chevron = page.getByTestId('line-chevron-0')
  await expect(chevron).toHaveAttribute('aria-expanded', 'false')
  await chevron.click()
  await expect(chevron).toHaveAttribute('aria-expanded', 'true')
  const analysis = page.getByRole('switch', { name: 'Analysis' })
  await analysis.uncheck()
  await expect(evals(page)).toHaveCount(0)
  await analysis.check()
  await expect(evals(page)).toHaveCount(3, { timeout: 30000 })
})

test('Explore tab lists explorer moves and playing one advances the board', async ({ page }) => {
  await page.goto('/#/explorer')
  await page.getByRole('switch', { name: 'Bot replies' }).uncheck()
  await mv(page, 'e2', 'e4')
  await mv(page, 'e7', 'e5')
  await mv(page, 'b1', 'c3')
  await page.getByRole('tab', { name: 'Explore' }).click()
  const rows = page.getByTestId('explore-row')
  await expect(rows.nth(1)).toBeVisible()
  await expect(page.getByTestId('explore-source')).toContainText(/Lichess masters/)
  const san = (await rows.first().locator('.san').getAttribute('data-san'))!
  await rows.first().getByRole('button').click()
  await expect(page.getByTestId('move-4')).toBeVisible()
  await expect(page.getByTestId('move-4').locator('.san')).toHaveAttribute('data-san', san)
})

test('arrows: best arrow drawn, toggle removes and restores it', async ({ page }) => {
  await page.goto('/?testBot=e5#/explorer')
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await expect(page.getByTestId('arrow-best')).toBeVisible({ timeout: 60000 })
  await openGear(page)
  const toggle = page.getByTestId('arrows-toggle')
  await toggle.uncheck()
  await expect(page.getByTestId('line-arrows')).toHaveCount(0)
  await toggle.check()
  await expect(page.getByTestId('line-arrows')).toHaveCount(1)
})

for (const vp of [
  { w: 1280, h: 720 },
  { w: 1440, h: 900 },
]) {
  test(`layout ${vp.w}x${vp.h}: no page scroll, board and panel visible`, async ({ page }) => {
    await page.setViewportSize({ width: vp.w, height: vp.h })
    await page.goto('/?testBot=e5#/explorer')
    await expect(page.getByTestId('board')).toBeVisible()
    await expect(page.locator('.side-panel')).toBeVisible()
    const scrollH = await page.evaluate(() => document.documentElement.scrollHeight)
    expect(scrollH).toBeLessThanOrEqual(vp.h + 1)
  })
}

test('layout mobile 390x844: stacked, no horizontal scroll', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?testBot=e5#/explorer')
  await expect(page.getByTestId('board')).toBeVisible()
  const d = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
  expect(d.sw).toBeLessThanOrEqual(d.cw)
  const col = (await page.locator('.board-column').boundingBox())!
  const panel = (await page.locator('.side-panel').boundingBox())!
  expect(panel.y).toBeGreaterThanOrEqual(col.y + col.height - 1)
})

test('Vienna main line: Coach section shows the line idea; the deviation text is shown', async ({ page }) => {
  await page.goto('/?testBot=e5,Nf6#/explorer')
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await mv(page, 'b1', 'c3')
  await expect(page.getByTestId('move-4')).toHaveText('Nf6')
  await mv(page, 'f1', 'c4')
  const card = page.getByTestId('coach-card')
  await expect(card).toBeVisible({ timeout: 15000 })
  await expect(card).toHaveAttribute('data-kind', 'note')
  const idea = (await page.getByTestId('coach-line-idea').textContent()) ?? ''
  expect(idea.length).toBeGreaterThan(20) // plain-language sentence, not a bare move list
  expect(idea).toMatch(/[a-z]{3,} [a-z]{2,} [a-z]{2,}/)
  // The sibling notes (g3, f4, Nf3) say what 3.Bc4 means compared with their move. Every ifDeviates
  // move in this position has its own note, so a pure deviation has no real-data example.
  await expect(page.getByTestId('coach-deviates')).toBeVisible()
  await expect(page.getByTestId('coach-deviates')).toContainText('Bc4')
  await page.screenshot({ path: `${SHOTS}/m3-acceptance-coach.png`, fullPage: true })
})

test('mistake without a note shows the engine-based reason (3.Bxf7+??)', async ({ page }) => {
  const c = new Chess()
  for (const m of ['e4', 'e5', 'Bc4', 'Nf6', 'Bxf7+']) c.move(m)
  expect(c.attackers('f7', 'w')).toEqual([])
  await page.goto('/?testBot=e5,Nf6#/explorer')
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await mv(page, 'f1', 'c4')
  await expect(page.getByTestId('move-4')).toHaveText('Nf6')
  await mv(page, 'c4', 'f7')
  await expect(page.getByTestId('feedback-label')).toHaveText(/^(Mistake|Blunder)$/, { timeout: 25000 })
  await expect(page.getByTestId('coach-card')).toHaveCount(0)
  await expect(page.getByTestId('feedback-reason')).toHaveText('Your bishop on f7 is open to capture, and your opponent takes it with Kxf7.')
})
