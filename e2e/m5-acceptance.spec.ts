import { expect, test } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

/*
 * T-510: M5 acceptance. One walk through the whole "games and gaps" flow with Chess.com
 * mocked from synthetic fixtures (fake names only). A catch-all fails the test on any
 * other chess.com request, so the loop never touches real games.
 */
test.setTimeout(180000)

const USER = 'test_user_white'
const OPP = 'test_user_black'
const NOW = '2025-02-15'
const SHOTS = 'docs/screenshots'

const tag = (key: string, value: string) => ['[', key, ' "', value, '"]'].join('')

function game(id: number, white: string, black: string, whiteResult: string, blackResult: string, moves: string) {
  const header = [tag('Event', 'Live Chess'), tag('Date', '2025.01.05'), tag('White', white), tag('Black', black), tag('Result', '*')].join('\n')
  return {
    url: `https://www.chess.com/game/live/${id}`,
    pgn: `${header}\n\n${moves} *\n`,
    time_control: '180',
    end_time: 1736100000 + id,
    rated: true,
    time_class: 'blitz',
    rules: 'chess',
    white: { rating: 1500, result: whiteResult, username: white },
    black: { rating: 1600, result: blackResult, username: black },
  }
}

const GAMES = [
  game(9001, USER, OPP, 'win', 'resigned', '1. e4 e5 2. Nf3 Nc6'),
  game(9002, USER, OPP, 'resigned', 'win', '1. e4 e5 2. Nf3 Nf6'),
  game(9003, USER, OPP, 'win', 'resigned', '1. e4 e5 2. Nc3 Nf6 3. Bc4 Nxe4'),
  game(9004, OPP, USER, 'agreed', 'agreed', '1. e4 c6 2. d4 d5'),
  game(9005, USER, OPP, 'win', 'resigned', '1. e4 e5 2. Nc3 a6 3. f4 Nf6'),
  game(9006, USER, OPP, 'resigned', 'win', '1. e4 e5 2. Nc3 a6 3. Nf3 Nc6'),
]

async function mockChessCom(page: Page, opts: { user?: string; rateLimitFirst?: boolean; missing?: boolean } = {}) {
  const unexpected: string[] = []
  const user = opts.user ?? USER
  let limited = opts.rateLimitFirst === true
  await page.route(/^https?:\/\/[^/]*chess\.com\//, async (route: Route) => {
    const url = route.request().url()
    if (url === `https://api.chess.com/pub/player/${user}/games/archives`) {
      if (opts.missing) return route.fulfill({ status: 404, json: { message: 'not found' } })
      if (limited) {
        limited = false
        return route.fulfill({ status: 429, body: 'slow down' })
      }
      return route.fulfill({ json: { archives: [`https://api.chess.com/pub/player/${user}/games/2025/01`] } })
    }
    if (url === `https://api.chess.com/pub/player/${user}/games/2025/01`) return route.fulfill({ json: { games: GAMES } })
    unexpected.push(url)
    return route.abort()
  })
  return unexpected
}

const importAs = async (page: Page, name: string) => {
  await page.getByTestId('gaps-username').fill(name)
  await page.getByTestId('gaps-import').click()
}

test('M5 flow: import, summary, left line opens the Explorer, gap view with engine ideas, clear, reload, screenshots at both sizes', async ({ page }) => {
  const unexpected = await mockChessCom(page)
  await page.goto(`/?testBot=off&testDate=${NOW}#/gaps`)
  await expect(page.getByTestId('gaps-empty')).toBeVisible()
  await importAs(page, USER)
  await expect(page.getByTestId('gaps-summary-games')).toContainText('6 games imported')
  await expect(page.getByTestId('left-row-0')).toContainText('You played Nf3')
  await expect(page.getByTestId('gap-list')).toBeVisible()

  const sizes = [
    { width: 1280, height: 720, suffix: '' },
    { width: 390, height: 844, suffix: '-mobile' },
  ]
  for (const vp of sizes) {
    await page.setViewportSize({ width: vp.width, height: vp.height })
    await page.getByTestId('gaps-summary-games').scrollIntoViewIfNeeded()
    await page.getByTestId('gaps-summary-games').evaluate((el) => el.scrollIntoView({ block: 'start' }))
    await page.screenshot({ path: `${SHOTS}/m5-games-and-gaps${vp.suffix}.png` })
    await page.getByTestId('left-row-0').evaluate((el) => el.scrollIntoView({ block: 'start' }))
    await page.screenshot({ path: `${SHOTS}/m5-left-lines${vp.suffix}.png` })
    await page.getByTestId('gap-list').evaluate((el) => el.scrollIntoView({ block: 'start' }))
    await page.screenshot({ path: `${SHOTS}/m5-gaps${vp.suffix}.png` })
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(0)
  }
  await page.setViewportSize({ width: 1280, height: 720 })

  // gap view with engine ideas (its own screenshots live in gap-view.spec.ts: m5-gap-view*.png)
  const seen = page.locator('[data-testid^="gap-row-"]').filter({ hasNotText: 'Not yet seen in your games' }).first()
  await seen.getByRole('button', { name: 'View gap' }).click()
  await expect(page.getByTestId('gap-view')).toBeVisible()
  await expect(page.getByTestId('gap-view-lines').locator('li')).toHaveCount(3, { timeout: 90000 })
  await page.getByTestId('gap-view-close').click()
  await expect(page.getByTestId('gap-view')).toHaveCount(0)

  // a left line opens the Explorer at the position
  await page.getByTestId('left-open-0').click()
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await expect(page.getByTestId('move-2')).toHaveAttribute('aria-current', 'step')

  // reload keeps data, then clear with confirmation
  await page.goto(`/?testBot=off&testDate=${NOW}#/gaps`)
  await page.reload()
  await expect(page.getByTestId('gaps-summary-games')).toContainText('6 games imported')
  await page.getByTestId('gaps-clear').click()
  await page.getByTestId('gaps-clear-confirm').click()
  await expect(page.getByTestId('gaps-empty')).toBeVisible()
  expect(unexpected).toEqual([])
})

test('M5 errors: unknown user gives a plain message; 429 then Retry succeeds', async ({ page }) => {
  const missing = await mockChessCom(page, { user: 'test_user_missing', missing: true })
  await page.goto(`/?testDate=${NOW}#/gaps`)
  await importAs(page, 'test_user_missing')
  await expect(page.getByTestId('gaps-error')).toContainText('no player called')
  expect(missing).toEqual([])

  const limited = await mockChessCom(page, { rateLimitFirst: true })
  await page.goto(`/?testDate=${NOW}#/gaps`)
  await importAs(page, USER)
  await expect(page.getByTestId('gaps-error')).toContainText('slow down')
  await page.getByTestId('gaps-retry').click()
  await expect(page.getByTestId('gaps-summary-games')).toContainText('6 games imported')
  expect(limited).toEqual([])
})
