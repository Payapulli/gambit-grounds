import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { Chess } from 'chess.js'
import { ordinaryLinesOnly } from './ordinaryLines'

test.beforeEach(async ({ page }) => ordinaryLinesOnly(page))

/*
 * T-708: the Daily Lines panel is one tall column: top 3 lines and the comment on top, the moves table fills the
 * rest and scrolls inside the panel, first / previous / next / last are pinned at the bottom and are view only.
 * Real engine, fixed test date, empty storage, synthetic data (no usernames).
 */
interface Item {
  key: string
  main: string
}
const ITEMS = new Map<string, Item>()
for (const id of ['vienna', 'kings-indian', 'caro-kann']) {
  const t = JSON.parse(readFileSync(`data/repertoire/${id}.tree.json`, 'utf8')) as { items: Item[] }
  for (const i of t.items) ITEMS.set(i.key, i)
}
const key = (fen: string) => fen.split(' ').slice(0, 4).join(' ')
const SHOTS = 'docs/screenshots'

async function boardFen(page: Page): Promise<string> {
  const sans = await page.locator('[data-testid^="drill-ply-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-san') ?? ''))
  const c = new Chess()
  for (const s of sans) c.move(s)
  return c.fen()
}
const plies = (page: Page) => page.locator('[data-testid^="drill-ply-"]').count()

/** Plays `n` correct repertoire moves (the main move at each position). */
async function playMain(page: Page, n: number) {
  for (let i = 0; i < n; i++) {
    await expect(page.getByTestId('drill-status')).toHaveAttribute('data-phase', 'your-turn', { timeout: 20_000 })
    const fen = await boardFen(page)
    const item = ITEMS.get(key(fen))
    expect(item, `position ${fen} is a line item`).toBeDefined()
    const m = new Chess(fen).move(item!.main)
    const before = await plies(page)
    await page.getByTestId(`square-${m.from}`).click()
    await page.getByTestId(`square-${m.to}`).click()
    await expect.poll(() => plies(page), { timeout: 20_000 }).toBeGreaterThan(before)
  }
  await expect(page.getByTestId('drill-status')).toHaveAttribute('data-phase', 'your-turn', { timeout: 20_000 })
}

for (const vp of [
  { width: 1280, height: 720, suffix: '1280' },
  { width: 390, height: 844, suffix: '390' },
]) {
  test(`drill panel layout and view-only stepping at ${vp.width}x${vp.height} (T-708)`, async ({ page }) => {
    test.setTimeout(240_000)
    await page.setViewportSize({ width: vp.width, height: vp.height })
    await page.goto('/?daily&testDate=2026-12-25')
    await page.getByTestId('daily-start').click()
    await playMain(page, 3)

    // Order: top 3 lines, then the comment, then the moves table, then the nav buttons.
    await expect(page.getByTestId('drill-line').first()).toBeVisible({ timeout: 15_000 })
    const y = async (id: string) => (await page.getByTestId(id).first().boundingBox())!.y
    const yLines = await y('drill-lines')
    const yComment = await y('drill-comment')
    const yTable = await y('drill-moves-scroll')
    const yNav = await y('drill-nav-first')
    expect(yLines).toBeLessThan(yComment)
    expect(yComment).toBeLessThan(yTable)
    expect(yTable).toBeLessThan(yNav)
    if (vp.width < 1024) {
      expect((await page.getByTestId('drill-moves-scroll').boundingBox())!.height).toBeGreaterThanOrEqual(6 * 28)
    } else {
      // The table takes the remaining height: it is taller than the top section is.
      const table = (await page.getByTestId('drill-moves-scroll').boundingBox())!.height
      expect(table).toBeGreaterThan(150)
    }
    expect(await page.getByTestId('drill-moves-scroll').evaluate((e) => getComputedStyle(e).overflowY)).toBe('auto')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'no horizontal overflow').toBe(true)
    for (const id of ['first', 'prev', 'next', 'last']) await expect(page.getByTestId(`drill-nav-${id}`)).toHaveAccessibleName(/move/i)

    // The current (latest) move is highlighted and inside the scroll box.
    const total = await plies(page)
    const inView = async (ply: number) => {
      const box = (await page.getByTestId('drill-moves-scroll').boundingBox())!
      const cell = (await page.getByTestId(`drill-ply-${ply}`).boundingBox())!
      return cell.y >= box.y - 1 && cell.y + cell.height <= box.y + box.height + 1
    }
    await expect(page.getByTestId(`drill-ply-${total}`)).toHaveAttribute('aria-current', 'step')
    expect(await inView(total)).toBe(true)
    await page.screenshot({ path: `${SHOTS}/m5b-panel-${vp.suffix}.png`, fullPage: true })

    // Stepping back changes only the view: no score, no drill state, the board shows the earlier position.
    const progressBefore = await page.getByTestId('drill-progress').innerText()
    const storageBefore = await page.evaluate(() => localStorage.getItem('gambit-grounds.progress'))
    await expect(page.getByTestId('drill-nav-next')).toBeDisabled()
    await page.getByTestId('drill-nav-prev').click()
    await expect(page.getByTestId(`drill-ply-${total - 1}`)).toHaveAttribute('aria-current', 'step')
    expect(await inView(total - 1)).toBe(true)
    await page.getByTestId('drill-nav-first').click()
    await expect(page.locator('[data-testid^="drill-ply-"][aria-current="step"]')).toHaveCount(0)
    await expect(page.getByTestId('drill-nav-prev')).toBeDisabled()
    // Viewing the start: no piece can be picked up.
    await page.getByTestId('square-e2').click()
    await expect(page.getByTestId('drill-status')).toHaveAttribute('data-phase', 'your-turn')
    expect(await plies(page)).toBe(total)
    await page.getByTestId('drill-nav-next').click()
    await expect(page.getByTestId('drill-ply-1')).toHaveAttribute('aria-current', 'step')
    await page.getByTestId('drill-nav-last').click()
    await expect(page.getByTestId(`drill-ply-${total}`)).toHaveAttribute('aria-current', 'step')
    // Arrow keys on the focused board do the same.
    await page.getByTestId('square-e4').focus().catch(() => undefined)
    await page.getByTestId('board').locator('button').first().focus()
    await page.keyboard.press('ArrowLeft')
    await expect(page.getByTestId(`drill-ply-${total - 1}`)).toHaveAttribute('aria-current', 'step')
    await page.keyboard.press('ArrowRight')
    await expect(page.getByTestId(`drill-ply-${total}`)).toHaveAttribute('aria-current', 'step')

    expect(await page.getByTestId('drill-progress').innerText()).toBe(progressBefore)
    expect(await page.evaluate(() => localStorage.getItem('gambit-grounds.progress'))).toBe(storageBefore)
    // The drill resumes at the live position: the next move is still accepted.
    await playMain(page, 1)
    expect(await plies(page)).toBeGreaterThan(total)
  })
}
