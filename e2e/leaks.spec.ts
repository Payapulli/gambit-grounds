import { expect, test } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

/*
 * T-703: leak finder at the top of #/gaps. Chess.com is mocked from synthetic
 * fixtures (fake names only); any other chess.com request fails the test.
 */
test.setTimeout(90000)

const USER = 'test_user_black'
const OPP = 'test_user_white'
const NOW = '2025-02-15'

const tag = (key: string, value: string) => ['[', key, ' "', value, '"]'].join('')

function game(id: number, moves: string) {
  const header = [tag('Event', 'Live Chess'), tag('Date', '2025.01.05'), tag('White', OPP), tag('Black', USER), tag('Result', '*')].join('\n')
  return {
    url: `https://www.chess.com/game/live/${id}`,
    pgn: `${header}\n\n${moves} *\n`,
    time_control: '180',
    end_time: 1736100000 + id,
    rated: true,
    time_class: 'blitz',
    rules: 'chess',
    white: { rating: 1600, result: 'win', username: OPP },
    black: { rating: 1500, result: 'resigned', username: USER },
  }
}

// An off-book second move for White against the Caro-Kann, met twice.
const GAMES = [game(9101, '1. e4 c6 2. a3 d5'), game(9102, '1. e4 c6 2. a3 d5 3. e5')]

async function mockChessCom(page: Page): Promise<string[]> {
  const unexpected: string[] = []
  await page.route(/^https?:\/\/[^/]*chess\.com\//, async (route: Route) => {
    const url = route.request().url()
    if (url === `https://api.chess.com/pub/player/${USER}/games/archives`) {
      return route.fulfill({ json: { archives: [`https://api.chess.com/pub/player/${USER}/games/2025/01`] } })
    }
    if (url === `https://api.chess.com/pub/player/${USER}/games/2025/01`) return route.fulfill({ json: { games: GAMES } })
    unexpected.push(url)
    return route.abort()
  })
  return unexpected
}

for (const size of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
  test(`biggest holes, pin and undo at ${size.width}x${size.height}`, async ({ page }) => {
    await page.setViewportSize(size)
    const unexpected = await mockChessCom(page)
    await page.goto(`/?testBot=off&testDate=${NOW}#/gaps`)
    await page.getByTestId('gaps-username').fill(USER)
    await page.getByTestId('gaps-import').click()

    await expect(page.getByTestId('leak-score')).toContainText('Preparation score')
    const card = page.getByTestId('leak-0')
    await expect(card).toBeVisible()
    await expect(page.getByTestId('leak-count-0')).toContainText('2 times')

    const pin = page.getByTestId('leak-pin-0')
    await expect(pin).toHaveText('Add to Daily Lines')
    await pin.click()
    await expect(pin).toHaveText('Pinned for tomorrow (undo)')
    await page.reload()
    await expect(page.getByTestId('leak-pin-0')).toHaveText('Pinned for tomorrow (undo)')
    await page.getByTestId('leak-pin-0').click()
    await expect(page.getByTestId('leak-pin-0')).toHaveText('Add to Daily Lines')

    await expect(page.getByTestId('leak-lines-0')).toBeVisible({ timeout: 45000 })
    expect(unexpected).toEqual([])
  })
}
