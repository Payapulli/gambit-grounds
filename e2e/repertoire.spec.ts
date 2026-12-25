import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

/*
 * T-408: the Repertoire screen (/?repertoire) with a seeded progress document
 * (read-only screen, so the seed is simply placed in localStorage). The day is
 * fixed with the dev-only ?testDate.
 */
interface Item {
  key: string
  w: number
}
const vienna = JSON.parse(readFileSync('data/repertoire/vienna.tree.json', 'utf8')) as { items: Item[] }
const DATE = '2026-12-25'
const [i0, i1, i2] = vienna.items.map((i) => i.key)

const SEED = {
  schemaVersion: 2,
  attempts: [],
  items: {
    vienna: {
      // box 5, not due for 27 days: strength 100
      [i0]: { box: 5, lastSeen: '2026-12-22', nextDue: '2027-01-21' },
      // box 1, due today: strength 20
      [i1]: { box: 1, lastSeen: '2026-12-24', nextDue: '2026-12-25' },
      // box 3, 13 days overdue: 60 - 65 floored at 30
      [i2]: { box: 3, lastSeen: '2026-12-05', nextDue: '2026-12-12' },
    },
  },
  ratings: { overall: { rating: 1100, attempted: 5 }, openings: { vienna: { rating: 1234.6, attempted: 12 } } },
  session: null,
  streak: { current: 0, longest: 0, lastCompletedDate: null },
}

async function seed(page: Page) {
  await page.addInitScript((doc) => localStorage.setItem('gambit-grounds.progress', JSON.stringify(doc)), SEED)
  await page.goto(`/?repertoire&testDate=${DATE}`)
  await expect(page.getByTestId('repertoire')).toBeVisible()
}

for (const vp of [
  { name: '1280x720', width: 1280, height: 720 },
  { name: '390x844', width: 390, height: 844 },
]) {
  test.describe(`Repertoire screen at ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } })

    test('lists the openings, drills into lines weakest first, no horizontal scroll, axe clean', async ({ page }) => {
      await seed(page)
      const vi = page.getByTestId('repertoire-opening-vienna')
      const kid = page.getByTestId('repertoire-opening-kings-indian')
      await expect(vi).toContainText('Vienna Game')
      await expect(vi).toContainText('White')
      await expect(vi.getByTestId('repertoire-rating')).toHaveAttribute('data-value', '1235')
      await expect(kid).toContainText("King's Indian Defence")
      await expect(kid).toContainText('Black')
      await expect(kid.getByTestId('repertoire-strength')).toHaveAttribute('data-value', '0')
      await expect(kid.getByTestId('repertoire-rating')).toHaveAttribute('data-value', '1000')
      const strength = Number(await vi.getByTestId('repertoire-strength').getAttribute('data-value'))
      expect(strength).toBeGreaterThan(0)
      expect(strength).toBeLessThan(100)

      // collapsed by default; the toggle expands its lines
      const toggle = page.getByTestId('repertoire-toggle-vienna')
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await expect(vi.getByTestId('repertoire-line')).toHaveCount(0)
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      const rows = vi.getByTestId('repertoire-line')
      expect(await rows.count()).toBe(vienna.items.length)

      // weakest first: strengths never decrease down the list; new items (strength 0) lead
      const strengths = (await rows.evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-strength')))))
      expect(strengths).toEqual([...strengths].sort((a, b) => a - b))
      expect(strengths[0]).toBe(0)
      expect(strengths[strengths.length - 1]).toBe(100)
      // new items say so; seeded ones show their dates
      const first = rows.first()
      await expect(first).toHaveAttribute('data-new', 'true')
      await expect(first.getByTestId('line-last-seen')).toHaveText('Last seen: new')
      await expect(first.getByTestId('line-name')).not.toBeEmpty()
      const seeded20 = vi.locator('[data-testid="repertoire-line"][data-strength="20"]')
      await expect(seeded20).toHaveCount(1)
      await expect(seeded20.getByTestId('line-last-seen')).toHaveText('Last seen: 2026-12-24')
      await expect(seeded20.getByTestId('line-next-due')).toHaveText('Next due: 2026-12-25')
      const overdue = vi.locator('[data-testid="repertoire-line"][data-strength="30"]')
      await expect(overdue).toHaveCount(1)
      await expect(overdue.getByTestId('line-next-due')).toHaveText('Next due: 2026-12-12')
      // lines are named: an opening name or the SAN moves, never empty or a raw key
      for (const name of await rows.getByTestId('line-name').allInnerTexts()) expect(name).toMatch(/[A-Za-z]/)

      const noScroll = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
      expect(noScroll).toBe(true)
      await page.screenshot({ path: `docs/screenshots/m4-repertoire-${vp.width}.png`, fullPage: true })
      const axe = await new AxeBuilder({ page }).include('[data-testid="repertoire"]').analyze()
      expect(axe.violations.map((v) => `${v.id}: ${v.help} ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}`)).toEqual([])

      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    })

    test('opening rows are reachable and operable by keyboard', async ({ page }) => {
      await seed(page)
      const toggle = page.getByTestId('repertoire-toggle-vienna')
      let reached = false
      for (let i = 0; i < 10 && !reached; i++) {
        await page.keyboard.press('Tab')
        reached = await toggle.evaluate((el) => el === document.activeElement)
      }
      expect(reached).toBe(true)
      await page.keyboard.press('Enter')
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await expect(page.getByTestId('repertoire-opening-vienna').getByTestId('repertoire-line').first()).toBeVisible()
      await page.keyboard.press('Space')
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    })
  })
}

test('Explorer mode is unchanged without ?repertoire', async ({ page }) => {
  await page.goto('/#/explorer')
  await expect(page.getByTestId('repertoire')).toHaveCount(0)
})
