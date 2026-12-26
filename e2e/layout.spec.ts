import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { clickMenu, openGear } from './menu'

/*
 * Layout (T-223): chess.com-style two-column layout, player strips, toolbar
 * (Bot replies switch, flip, gear menu), declutter, contrast, responsive.
 * Scripted bot replies (?testBot=...) keep the games deterministic.
 */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
const toggle = (page: Page) => page.getByRole('switch', { name: 'Bot replies' })
const SHOTS = 'docs/screenshots'

async function mv(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

/** 1.e4 e5 2.Nc3 (bot scripted: e5, Nf6), so the feedback card and the ideas panel have content. */
async function playSome(page: Page) {
  await page.goto('/?testBot=e5,Nf6#/explorer')
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await mv(page, 'b1', 'c3')
  await expect(page.getByTestId('move-4')).toHaveText('Nf6')
  await expect(page.getByTestId('feedback-label')).toBeVisible()
}

test.setTimeout(120000)

test.describe('desktop 1280x720', () => {
  test.use({ viewport: { width: 1280, height: 720 } })

  test('board and eval bar on the left, one right column in the specified vertical order', async ({ page }) => {
    await playSome(page)
    const bar = (await page.getByTestId('eval-bar').boundingBox())!
    const board = (await page.getByTestId('board').boundingBox())!
    const panel = (await page.locator('.side-panel').boundingBox())!
    expect(bar.x + bar.width).toBeLessThanOrEqual(board.x + 1)
    expect(board.x + board.width).toBeLessThanOrEqual(panel.x + 1)

    const order = ['lines-box', 'move-list', 'move-nav', 'feedback', 'ideas-panel']
    const tops: number[] = []
    for (const id of order) {
      const box = await page.getByTestId(id).boundingBox()
      expect(box, id).not.toBeNull()
      tops.push(box!.y)
      // one column: every section sits inside the right column
      expect(box!.x, id).toBeGreaterThanOrEqual(panel.x - 1)
    }
    for (let i = 1; i < tops.length; i++) expect(tops[i], `${order[i]} below ${order[i - 1]}`).toBeGreaterThan(tops[i - 1])
  })

  test('player strips: You / Bot (Elo) above and below the board, swapping when flipped', async ({ page }) => {
    await page.goto('/?testBot=e4#/explorer')
    const board = (await page.getByTestId('board').boundingBox())!
    const you = page.getByTestId('player-name-w')
    const bot = page.getByTestId('player-name-b')
    await expect(you).toHaveText('You')
    await expect(bot).toHaveText(/^Bot \(\d+\)$/)
    const youBox = (await you.boundingBox())!
    const botBox = (await bot.boundingBox())!
    expect(youBox.y).toBeGreaterThan(board.y + board.height - 1) // owner at the bottom
    expect(botBox.y + botBox.height).toBeLessThanOrEqual(board.y + 1)
    await page.getByTestId('flip').click()
    expect((await you.boundingBox())!.y + 1).toBeLessThan(board.y)
    expect((await bot.boundingBox())!.y).toBeGreaterThan(board.y + board.height - 1)
  })

  test('manual mode names the strips White and Black', async ({ page }) => {
    await page.goto('/?testBot=e4#/explorer')
    await toggle(page).uncheck()
    await expect(page.getByTestId('player-name-w')).toHaveText('White')
    await expect(page.getByTestId('player-name-b')).toHaveText('Black')
  })

  test('gear menu: keyboard accessible, Escape closes and returns focus, items work', async ({ page }) => {
    await page.goto('/#/explorer')
    const gear = page.getByTestId('gear')
    await expect(gear).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByTestId('gear-menu')).toBeHidden()
    await gear.focus()
    await page.keyboard.press('Enter')
    await expect(gear).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByTestId('gear-menu')).toBeVisible()
    await page.getByTestId('elo-slider').focus()
    await page.keyboard.press('Escape')
    await expect(gear).toHaveAttribute('aria-expanded', 'false')
    await expect(gear).toBeFocused()

    // Elo slider
    await openGear(page)
    await page.getByTestId('elo-slider').fill('2000')
    await expect(page.getByTestId('elo-value')).toHaveText('2000')
    await expect(page.getByTestId('player-name-b')).toHaveText('Bot (2000)')
  })

  test('gear menu: Undo and New game with colour choice', async ({ page }) => {
    await page.goto('/?testBot=e5#/explorer')
    const gear = page.getByTestId('gear')
    await mv(page, 'e2', 'e4')
    await expect(page.getByTestId('move-2')).toHaveText('e5')
    await clickMenu(page, 'undo')
    await expect(page.getByTestId('move-1')).toHaveCount(0)
    await expect(gear).toHaveAttribute('aria-expanded', 'false')
    // New game with colour choice
    await clickMenu(page, 'new-game-black')
    await expect(page.getByTestId('eval-bar')).toHaveAttribute('data-bottom', 'b')
    await expect(page.getByTestId('player-name-b')).toHaveText('You')
  })

  test('declutter: the only permanent controls are the allowed ones', async ({ page }) => {
    await playSome(page)
    await page.waitForTimeout(500)
    const found = await page.evaluate(() => {
      const visible = (el: Element) => {
        const r = (el as HTMLElement).getBoundingClientRect()
        const s = getComputedStyle(el)
        return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && !(el as HTMLElement).closest('[hidden]')
      }
      const nodes = Array.from(
        document.querySelectorAll('button, a[href], input, select, textarea, summary, [role="button"], [role="switch"], [tabindex]'),
      )
      return nodes
        .filter(visible)
        .filter((el) => !el.closest('[data-testid="gear-menu"]'))
        .filter((el) => (el as HTMLElement).tabIndex >= 0 || el.tagName === 'BUTTON' || el.tagName === 'A')
        .map((el) => ({
          tag: el.tagName.toLowerCase(),
          testid: el.getAttribute('data-testid') ?? '',
          cls: el.getAttribute('class') ?? '',
          inIdeas: !!el.closest('[data-testid="ideas-panel"], [data-testid="line-note"]'),
          inFeedback: !!el.closest('[data-testid="feedback"]'),
        }))
    })
    const allowed = (c: (typeof found)[number]): boolean => {
      if (/^square-[a-h][1-8]$/.test(c.testid)) return true
      if (['bot-replies-toggle', 'flip', 'gear', 'jump-start'].includes(c.testid)) return true // jump-start: the "Start position" entry of the move list
      if (/^engine-line-/.test(c.testid)) return true // T-224
      if (/^tab-(analysis|explore|games)$/.test(c.testid) || c.testid === 'analysis-toggle') return true // T-302 tab row and Analysis switch
      if (/^line-(play|chevron)-\d$/.test(c.testid)) return true // T-302 engine line rows
      if (/^footer-/.test(c.testid) && c.tag === 'a') return true // licence / source links (legal, not game controls)
      if (/^move-\d+$/.test(c.testid)) return true
      if (/^nav-(first|prev|next|last)$/.test(c.testid)) return true
      if (/^nav-(daily|repertoire|gaps|explorer|settings)$/.test(c.testid)) return true // T-409 main navigation (gaps: T-507)
      if (c.inFeedback && (/-toggle$/.test(c.testid) || c.cls.includes('glossary-term'))) return true // card expanders and glossary terms
      if (c.inIdeas && c.tag === 'a') return true
      if (c.inIdeas && /-toggle$/.test(c.testid)) return true // T-312: the collapsed "Sources" footnote expander
      return false
    }
    const unexpected = found.filter((c) => !allowed(c))
    expect(unexpected, JSON.stringify(unexpected)).toEqual([])
    // sanity: the allowed ones are actually found
    for (const id of ['gear', 'flip', 'bot-replies-toggle', 'nav-first', 'nav-last', 'move-1']) {
      expect(found.some((c) => c.testid === id), id).toBe(true)
    }
  })

  test('contrast (WCAG AA): no color-contrast violations on the main screen or with the gear menu open', async ({ page }) => {
    await playSome(page)
    await page.waitForTimeout(500)
    const main = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze()
    expect(main.violations.map((v) => v.nodes.map((n) => n.target))).toEqual([])
    await openGear(page)
    const menu = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze()
    expect(menu.violations.map((v) => v.nodes.map((n) => n.target))).toEqual([])
  })

  test('1280x720: board and right column visible without page horizontal scroll; screenshot', async ({ page }) => {
    await playSome(page)
    const noScroll = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
    expect(noScroll).toBe(true)
    await expect(page.getByTestId('board')).toBeInViewport()
    await expect(page.locator('.side-panel')).toBeInViewport()
    await page.screenshot({ path: `${SHOTS}/m2c-layout-1280.png` })
  })
})

test.describe('mobile 390x844', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the right column stacks under the board with no horizontal scroll; screenshot', async ({ page }) => {
    await playSome(page)
    const noScroll = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
    expect(noScroll).toBe(true)
    const board = (await page.getByTestId('board').boundingBox())!
    const panel = (await page.locator('.side-panel').boundingBox())!
    expect(panel.y).toBeGreaterThanOrEqual(board.y + board.height - 1)
    expect(board.width).toBeGreaterThan(250)
    await expect(page.getByTestId('gear')).toBeVisible()
    await page.screenshot({ path: `${SHOTS}/m2c-layout-mobile.png`, fullPage: true })
  })
})
