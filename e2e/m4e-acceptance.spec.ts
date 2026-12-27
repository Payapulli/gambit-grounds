import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { Chess } from 'chess.js'
import { planUnusual } from '../src/repertoire/unusualDrill'
import type { LineTree } from '../src/repertoire/types'
import { addDays, freshSessionOrder } from './dailyDates'

/*
 * T-663: M4e acceptance. A full drill in each of the three openings with the
 * unusual-replies setting at Often; the "Unusual reply" tag must show at least
 * once. Real engine, fixed day via ?testDate (first date on which the opening
 * is first in a fresh session AND planUnusual(tree, date, 'often') is non-null),
 * localStorage starts empty, data is synthetic.
 */
const SHOTS = 'docs/screenshots'
const OPENINGS = ['vienna', 'caro-kann', 'kings-indian']

function loadTree(id: string): LineTree {
  return JSON.parse(readFileSync(`data/repertoire/${id}.tree.json`, 'utf8')) as LineTree
}

function oftenDate(id: string, tree: LineTree): string {
  for (let i = 0; i < 400; i++) {
    const d = addDays('2026-12-25', i)
    if (freshSessionOrder(d)[0] === id && planUnusual(tree, d, 'often') !== null) return d
  }
  throw new Error(`no often-unusual date for ${id}`)
}

async function plySans(page: Page): Promise<string[]> {
  return page.locator('[data-testid^="drill-ply-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-san') ?? ''))
}

for (const id of OPENINGS) {
  test(`M4e acceptance at 1280x720: ${id} drill at Often shows the Unusual reply tag (T-663)`, async ({ page }) => {
    test.setTimeout(240_000)
    const tree = loadTree(id)
    const date = oftenDate(id, tree)
    const planned = planUnusual(tree, date, 'often')!
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.goto('/#/settings')
    await page.getByTestId('unusual-often').check()
    await page.reload()
    await expect(page.getByTestId('unusual-often')).toBeChecked()
    await page.goto(`/?daily&testDate=${date}`)
    await page.getByTestId('daily-start').click()
    await expect(page.getByTestId('drill')).toHaveAttribute('data-opening', id)
    const status = page.getByTestId('drill-status')
    const startLen = tree.opening.start.length
    let tagSeen = false
    for (let guard = 0; guard < 14; guard++) {
      await expect(status).toHaveAttribute('data-phase', /your-turn|done/, { timeout: 20_000 })
      if ((await status.getAttribute('data-phase')) === 'done') break
      const sans = await plySans(page)
      if (!tagSeen && (await page.getByTestId('drill-unusual-tag').count()) > 0) {
        await expect(page.getByTestId('drill-unusual-tag')).toHaveText('Unusual reply')
        tagSeen = true
        await page.screenshot({ path: `${SHOTS}/m4e-${id}-unusual.png` })
      }
      const next = planned.plan.moves[sans.length - startLen]
      const c = new Chess()
      for (const s of sans) c.move(s)
      const m = c.move(next)
      await page.getByTestId(`square-${m.from}`).click()
      await page.getByTestId(`square-${m.to}`).click()
      await expect(page.getByTestId('drill-progress')).toContainText(`Your moves: ${guard + 1} of`, { timeout: 20_000 })
    }
    if (!tagSeen && (await page.getByTestId('drill-unusual-tag').count()) > 0) {
      tagSeen = true
      await page.screenshot({ path: `${SHOTS}/m4e-${id}-unusual.png` })
    }
    expect(tagSeen, `${id}: Unusual reply tag seen`).toBe(true)
    await expect(page.getByTestId('drill-summary')).toBeVisible({ timeout: 20_000 })
  })
}
