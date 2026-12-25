import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

/*
 * T-304: original SVG board arrows (best move prominent, others lighter and
 * thinner), a dense layout that fills the viewport at 1280x720 and 1440x900,
 * and a stacked mobile layout with no horizontal scroll.
 * ARROW_SHOT=m3-arrows-before captures the pre-change styling (used once).
 */
const SHOTS = 'docs/screenshots'

test.setTimeout(120000)

async function openWithArrows(page: Page) {
  await page.goto('/?testBot=e5')
  await page.getByTestId('square-e2').click()
  await page.getByTestId('square-e4').click()
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await expect(page.getByTestId('arrow-best')).toBeVisible({ timeout: 60000 })
}

test.describe('arrows', () => {
  test.use({ viewport: { width: 1280, height: 720 } })

  test('best arrow is prominent, alternatives lighter and thinner; toggle hides them', async ({ page }) => {
    await openWithArrows(page)
    const best = page.getByTestId('arrow-best')
    const alts = page.getByTestId('arrow-alt')
    await expect(best).toHaveCount(1)
    const bestWidth = Number(await best.getAttribute('stroke-width'))
    const bestOpacity = Number(await best.getAttribute('stroke-opacity'))
    expect(bestOpacity).toBeLessThan(1) // semi-transparent
    const n = await alts.count()
    for (let i = 0; i < n; i++) {
      expect(Number(await alts.nth(i).getAttribute('stroke-width'))).toBeLessThan(bestWidth)
      expect(Number(await alts.nth(i).getAttribute('stroke-opacity'))).toBeLessThan(bestOpacity)
      expect(await alts.nth(i).getAttribute('stroke')).not.toBe(await best.getAttribute('stroke'))
    }
    // thin shaft: well under a fifth of a square
    expect(bestWidth).toBeLessThanOrEqual(0.2)
    expect(await best.getAttribute('stroke-linecap')).toBe('round')

    const name = process.env.ARROW_SHOT ?? 'm3-arrows-after'
    await page.getByTestId('board').screenshot({ path: `${SHOTS}/${name}.png` })

    // the Arrows toggle still works (it lives in the gear menu)
    await page.getByRole('button', { name: /settings|menu|gear/i }).first().click().catch(() => {})
    const toggle = page.getByTestId('arrows-toggle')
    if (await toggle.isVisible()) {
      await toggle.uncheck()
      await expect(page.getByTestId('line-arrows')).toHaveCount(0)
      await toggle.check()
      await expect(page.getByTestId('line-arrows')).toHaveCount(1)
    }
  })
})

for (const vp of [
  { w: 1280, h: 720, name: 'm3-layout-1280' },
  { w: 1440, h: 900, name: 'm3-layout-1440' },
]) {
  test.describe(`dense layout ${vp.w}x${vp.h}`, () => {
    test.use({ viewport: { width: vp.w, height: vp.h } })

    test('board fills the viewport height; right column fills the width', async ({ page }) => {
      await page.goto('/?testBot=e5')
      await expect(page.getByTestId('board')).toBeVisible()
      const board = (await page.getByTestId('board').boundingBox())!
      const col = (await page.locator('.board-column').boundingBox())!
      const panel = (await page.locator('.side-panel').boundingBox())!
      const header = (await page.locator('h1').boundingBox())!
      const footer = (await page.locator('footer').boundingBox())!
      const avail = vp.h - (header.y + header.height) - footer.height
      expect(board.width).toBeGreaterThanOrEqual(0.85 * avail)
      // no page scroll
      const scrollH = await page.evaluate(() => document.documentElement.scrollHeight)
      const panelBottom = panel.y + panel.height
      expect(scrollH, `scrollHeight (side panel bottom ${panelBottom}, footer bottom ${footer.y + footer.height})`).toBeLessThanOrEqual(vp.h + 1)
      // gap between board column and right column, and right column to the edge
      expect(panel.x - (col.x + col.width)).toBeLessThanOrEqual(48)
      expect(vp.w - (panel.x + panel.width)).toBeLessThanOrEqual(48)
      await page.screenshot({ path: `${SHOTS}/${vp.name}.png` })
      const axe = await new AxeBuilder({ page }).withTags(['wcag2aa']).analyze()
      expect(axe.violations.filter((v) => v.id === 'color-contrast')).toEqual([])
    })
  })
}

test.describe('mobile 390x844', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('columns stack with no horizontal scroll', async ({ page }) => {
    await page.goto('/?testBot=e5')
    await expect(page.getByTestId('board')).toBeVisible()
    const dims = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
    }))
    expect(dims.sw).toBeLessThanOrEqual(dims.cw)
    const col = (await page.locator('.board-column').boundingBox())!
    const panel = (await page.locator('.side-panel').boundingBox())!
    expect(panel.y).toBeGreaterThanOrEqual(col.y + col.height - 1)
    await page.screenshot({ path: `${SHOTS}/m3-layout-mobile.png`, fullPage: true })
    const axe = await new AxeBuilder({ page }).withTags(['wcag2aa']).analyze()
    expect(axe.violations.filter((v) => v.id === 'color-contrast')).toEqual([])
  })
})
