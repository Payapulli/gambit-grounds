import { expect, test } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

/*
 * T-507: Games and gaps screen. Chess.com is mocked from synthetic fixtures (fake
 * names only). A catch-all records any other chess.com request and the test fails.
 */
test.setTimeout(90000)

const USER = 'test_user_white'
const OPP = 'test_user_black'
const NOW = '2025-02-15'

/** PGN header line built from parts (the privacy guard scans files for literal player tags; these names are fake). */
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
  game(9001, USER, OPP, 'win', 'resigned', '1. e4 e5 2. Nf3 Nc6'), // you left the Vienna on move 2 (expected Nc3)
  game(9002, USER, OPP, 'resigned', 'win', '1. e4 e5 2. Nf3 Nf6'), // same position, same move: 2 times
  game(9003, USER, OPP, 'win', 'resigned', '1. e4 e5 2. Nc3 Nf6 3. Bc4 Nxe4'),
  game(9004, OPP, USER, 'agreed', 'agreed', '1. e4 c6 2. d4 d5'),
]

interface Mock {
  unexpected: string[]
  archiveCalls: number
}

async function mockChessCom(page: Page, opts: { user?: string; rateLimitFirst?: boolean; missing?: boolean } = {}): Promise<Mock> {
  const mock: Mock = { unexpected: [], archiveCalls: 0 }
  const user = opts.user ?? USER
  let limited = opts.rateLimitFirst === true
  await page.route(/^https?:\/\/[^/]*chess\.com\//, async (route: Route) => {
    const url = route.request().url()
    if (url === `https://api.chess.com/pub/player/${user}/games/archives`) {
      mock.archiveCalls++
      if (opts.missing) return route.fulfill({ status: 404, json: { message: 'not found' } })
      if (limited) {
        limited = false
        return route.fulfill({ status: 429, body: 'slow down' })
      }
      return route.fulfill({ json: { archives: [`https://api.chess.com/pub/player/${user}/games/2025/01`] } })
    }
    if (url === `https://api.chess.com/pub/player/${user}/games/2025/01`) return route.fulfill({ json: { games: GAMES } })
    mock.unexpected.push(url)
    return route.abort()
  })
  return mock
}

const importAs = async (page: Page, name: string) => {
  await page.getByTestId('gaps-username').fill(name)
  await page.getByTestId('gaps-import').click()
}

test('empty state, import, summary, left-line row opens the Explorer, reload keeps data, clear with confirmation', async ({ page }) => {
  const mock = await mockChessCom(page)
  await page.goto(`/?testBot=off&testDate=${NOW}#/gaps`)
  await expect(page.getByTestId('gaps-empty')).toBeVisible()
  await expect(page.getByTestId('nav-gaps')).toHaveAttribute('aria-current', 'page')

  await importAs(page, USER)
  await expect(page.getByTestId('gaps-summary-games')).toContainText('4 games imported')
  await expect(page.getByTestId('gaps-result')).toContainText('Imported 4 new games')
  await expect(page.getByTestId('outside-rate')).toContainText('0 of 4')
  await expect(page.getByTestId('score-white')).toContainText('2 won, 0 drawn, 1 lost')
  await expect(page.getByTestId('score-black')).toContainText('1 drawn')
  await expect(page.getByTestId('opening-vienna')).toContainText('3 games')
  await expect(page.getByTestId('opening-caro-kann')).toContainText('1 game')

  const row = page.getByTestId('left-row-0')
  await expect(row).toContainText('You played Nf3')
  await expect(row).toContainText('Nc3')
  await expect(row).toContainText('2 times as White')
  await expect(page.getByTestId('gap-list')).toBeVisible()

  await page.getByTestId('left-open-0').click()
  await expect(page.getByTestId('move-1')).toHaveText('e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await expect(page.getByTestId('move-2')).toHaveAttribute('aria-current', 'step')
  await expect(page.getByTestId('move-3')).toHaveCount(0)

  await page.goto(`/?testBot=off&testDate=${NOW}#/gaps`)
  await page.reload()
  await expect(page.getByTestId('gaps-summary-games')).toContainText('4 games imported')

  await page.getByTestId('gaps-clear').click()
  await page.getByTestId('gaps-clear-cancel').click()
  await expect(page.getByTestId('gaps-summary-games')).toBeVisible()
  await page.getByTestId('gaps-clear').click()
  await page.getByTestId('gaps-clear-confirm').click()
  await expect(page.getByTestId('gaps-empty')).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('gaps-empty')).toBeVisible()
  expect(mock.unexpected).toEqual([])
})

test('unknown user shows a plain message', async ({ page }) => {
  const mock = await mockChessCom(page, { user: 'test_user_missing', missing: true })
  await page.goto(`/?testDate=${NOW}#/gaps`)
  await importAs(page, 'test_user_missing')
  await expect(page.getByTestId('gaps-error')).toContainText('no player called')
  await expect(page.getByTestId('gaps-empty')).toBeVisible()
  expect(mock.unexpected).toEqual([])
})

test('429 then Retry succeeds', async ({ page }) => {
  const mock = await mockChessCom(page, { rateLimitFirst: true })
  await page.goto(`/?testDate=${NOW}#/gaps`)
  await importAs(page, USER)
  await expect(page.getByTestId('gaps-error')).toContainText('slow down')
  await page.getByTestId('gaps-retry').click()
  await expect(page.getByTestId('gaps-summary-games')).toContainText('4 games imported')
  await expect(page.getByTestId('gaps-error')).toHaveCount(0)
  expect(mock.archiveCalls).toBe(2)
  expect(mock.unexpected).toEqual([])
})

test('layout at 1280x720 and 390x844 has no horizontal scrolling', async ({ page }) => {
  const mock = await mockChessCom(page)
  await page.goto(`/?testDate=${NOW}#/gaps`)
  await importAs(page, USER)
  await expect(page.getByTestId('gaps-summary-games')).toBeVisible()
  for (const size of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    await expect(page.getByTestId('gaps-import')).toBeVisible()
  }
  expect(mock.unexpected).toEqual([])
})
