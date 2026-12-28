import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { Chess } from 'chess.js'
import { planUnusual } from '../src/repertoire/unusualDrill'
import type { LineTree } from '../src/repertoire/types'
import { datesWithFirst } from './dailyDates'

/*
 * T-662: Daily Lines plays an engine-found unusual reply sometimes (default),
 * tags it, explains after your answer how much worse Stockfish rates it for
 * them and how to punish it, and the setting (Off / Sometimes / Often) is kept
 * with the progress. Real engine; the fixed day comes from the committed tree
 * (e2e/dailyDates.ts) so the planned line is known in advance.
 */
const VIENNA = JSON.parse(readFileSync('data/repertoire/vienna.tree.json', 'utf8')) as LineTree
const DATE = datesWithFirst('vienna', 1, '2026-12-25', 400, true)[0]
const PLANNED = planUnusual(VIENNA, DATE, 'sometimes')!

async function plySans(page: Page): Promise<string[]> {
  return page.locator('[data-testid^="drill-ply-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-san') ?? ''))
}

async function storedDoc(page: Page): Promise<{ settings?: { unusualReplies: string }; session: { plans: Record<string, { unusual?: { san: string } }> } }> {
  return page.evaluate(() => JSON.parse(localStorage.getItem('gambit-grounds.progress') as string))
}

test('an unusual-reply line is tagged, explained after your answer and can be played to the end (T-662)', async ({ page }) => {
  test.setTimeout(180_000)
  expect(PLANNED).not.toBeNull()
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(`/?daily&testDate=${DATE}`)
  await page.getByTestId('daily-start').click()
  await expect(page.getByTestId('drill')).toHaveAttribute('data-opening', 'vienna')
  const status = page.getByTestId('drill-status')
  const startLen = VIENNA.opening.start.length
  let tagSeen = false
  for (let guard = 0; guard < 12; guard++) {
    await expect(status).toHaveAttribute('data-phase', /your-turn|done/, { timeout: 20_000 })
    if ((await status.getAttribute('data-phase')) === 'done') break
    const sans = await plySans(page)
    const tag = page.getByTestId('drill-unusual-tag')
    if (sans.includes(PLANNED.branch.san) && !tagSeen) {
      await expect(tag).toHaveText('Unusual reply')
      tagSeen = true
      await page.screenshot({ path: 'docs/screenshots/m4e-unusual-tag.png' })
    } else if (!tagSeen) {
      await expect(tag).toHaveCount(0)
    }
    const next = PLANNED.plan.moves[sans.length - startLen]
    const fen = (() => {
      const c = new Chess()
      for (const s of sans) c.move(s)
      return c.fen()
    })()
    const m = new Chess(fen).move(next)
    await page.getByTestId(`square-${m.from}`).click()
    await page.getByTestId(`square-${m.to}`).click()
    await expect(page.getByTestId('drill-progress')).toContainText(`Your moves: ${guard + 1} of`, { timeout: 20_000 })
    if (tagSeen) {
      // T-706: the side panel holds only the moves table, the top-3 rows and one comment; the long
      // "pawns worse for them" note is gone, the "Unusual reply" tag above the board stays.
      await expect(page.getByTestId('drill-unusual-note')).toHaveCount(0)
      await expect(page.getByTestId('drill-comment')).toHaveCount(1)
    }
  }
  expect(tagSeen).toBe(true)
  await expect(page.getByTestId('drill-summary')).toBeVisible({ timeout: 20_000 })
  await page.screenshot({ path: 'docs/screenshots/m4e-unusual-done.png' })
  // The unusual items are stored under their own keys like any other item.
  const doc = await page.evaluate(() => JSON.parse(localStorage.getItem('gambit-grounds.progress') as string))
  const stepKeys = PLANNED.branch.steps.map((s) => s.key)
  expect(stepKeys.some((k) => k in (doc.items.vienna ?? {}))).toBe(true)
  expect(PLANNED.plan.unusual).toEqual({ from: PLANNED.branch.from, san: PLANNED.branch.san })
})

test('the unusual-replies setting is kept with the progress and Off plans no unusual line (T-662)', async ({ page }) => {
  await page.goto('/#/settings')
  await expect(page.getByTestId('unusual-sometimes')).toBeChecked()
  await page.getByTestId('unusual-off').check()
  await page.reload()
  await expect(page.getByTestId('unusual-off')).toBeChecked()
  expect((await storedDoc(page)).settings?.unusualReplies).toBe('off')
  await page.goto(`/?daily&testDate=${DATE}`)
  await page.getByTestId('daily-start').click()
  await expect(page.getByTestId('drill')).toBeVisible()
  expect((await storedDoc(page)).session.plans.vienna.unusual).toBeUndefined()
  await expect(page.getByTestId('drill-unusual-tag')).toHaveCount(0)
  await page.goto('/#/settings')
  await page.getByTestId('unusual-often').check()
  await page.reload()
  await expect(page.getByTestId('unusual-often')).toBeChecked()
  expect((await storedDoc(page)).settings?.unusualReplies).toBe('often')
})
