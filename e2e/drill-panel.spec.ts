import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { datesWithFirst } from './dailyDates'

/*
 * T-706: the Daily Lines side panel holds ONLY the moves table, the top-3 rows (marker on
 * your move, tags) and one comment, at 1280x720 and at 390x844 (under the board). The real
 * engine judges 3.f4 (a repertoire move outside the engine's top 3 -> a fourth row tagged
 * "Your repertoire"). The removed lines must not appear anywhere on the page.
 */
const DATES = datesWithFirst('vienna', 10)

async function openAtThirdMove(page: Page): Promise<void> {
  for (const date of DATES) {
    await page.goto(`/?daily&testDate=${date}`)
    await page.evaluate(() => localStorage.clear())
    await page.goto(`/?daily&testDate=${date}`)
    await page.getByTestId('daily-start').click()
    await expect(page.getByTestId('drill')).toHaveAttribute('data-opening', 'vienna')
    await expect(page.getByTestId('drill-status')).toHaveAttribute('data-phase', 'your-turn', { timeout: 15_000 })
    const reply = await page.getByTestId('drill-ply-4').getAttribute('data-san')
    if (reply === 'Nf6' || reply === 'Nc6') return
  }
  throw new Error('no date whose first reply is 2...Nf6 or 2...Nc6')
}

for (const vp of [
  { name: 'desktop', width: 1280, height: 720 },
  { name: 'mobile', width: 390, height: 844 },
]) {
  test(`the side panel shows only the moves table, the top-3 rows and one comment (${vp.width}x${vp.height})`, async ({ page }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: vp.width, height: vp.height })
    await openAtThirdMove(page)
    const panel = page.locator('aside.side-panel')

    // Before your first move: the moves table (numbers, White, Black) and nothing else.
    await expect(panel.getByTestId('drill-moves')).toBeVisible()
    await expect(panel.getByTestId('drill-lines')).toHaveCount(0)
    await expect(panel.getByTestId('drill-comment')).toHaveCount(0)

    await page.getByTestId('square-f2').click()
    await page.getByTestId('square-f4').click()
    await expect(page.getByTestId('drill-progress')).toContainText('Your moves: 1 of', { timeout: 15_000 })

    // (3) one comment of one or two sentences.
    const comment = panel.getByTestId('drill-comment')
    await expect(comment).toHaveCount(1)
    const text = (await comment.innerText()).trim()
    expect(text.length).toBeGreaterThan(0)
    expect((text.match(/[.!?](\s|$)/g) ?? []).length).toBeLessThanOrEqual(2)
    expect(text).not.toMatch(/\d+\.\d|%|pawns/)

    // (2) the rows: the marker on 3.f4, tagged, with White-view pawns; at most 3 + 2 rows.
    const rows = panel.getByTestId('drill-line')
    await expect(rows.first()).toBeVisible({ timeout: 15_000 })
    await expect(panel.getByTestId('drill-line-eval').first()).toBeVisible({ timeout: 15_000 })
    const played = panel.locator('[data-testid="drill-line"][data-played="true"]')
    await expect(played).toHaveAttribute('data-san', 'f4')
    await expect(played).toContainText(/Your repertoire|Correct/)
    expect(await rows.count()).toBeGreaterThanOrEqual(2)
    expect(await rows.count()).toBeLessThanOrEqual(5)
    for (const t of await panel.getByTestId('drill-line-eval').allTextContents()) expect(t).toMatch(/^(?:[+-]\d+\.\d|0\.0|-?M\d+)$/)

    // (1) the moves so far, the latest highlighted.
    await expect(panel.locator('td[aria-current="step"]').first()).toBeVisible()

    // The verdict is only a coloured tag: no heading or label restates it, and the removed lines are gone.
    await expect(panel.getByTestId('drill-result-label')).toHaveText('Correct')
    const all = await page.locator('main').innerText()
    for (const gone of ['pawns below the best move', 'Evaluations in pawns', 'Stockfish in your browser', 'masters games', 'Idea:', 'Engine verdict', 'Move feedback']) {
      expect(all, gone).not.toContain(gone)
    }
    if (vp.width < 1024) {
      // the panel sits under the board
      const board = await page.getByTestId('square-e4').boundingBox()
      const box = await panel.boundingBox()
      expect(box!.y).toBeGreaterThan(board!.y)
    }
    await page.screenshot({ path: `docs/screenshots/t706-panel-${vp.name}.png`, fullPage: true })
  })
}
