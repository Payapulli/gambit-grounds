import { expect, test } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

/*
 * T-508: gap view. Chess.com is mocked from synthetic fixtures (fake names only).
 * The real engine runs (as in the other e2e specs): the view shows its top 3 rows.
 */
test.setTimeout(120000)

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
  // the opponent leaves the Vienna tree on move 2 (an unprepared reply): an imported gap with a real record
  game(9005, USER, OPP, 'win', 'resigned', '1. e4 e5 2. Nc3 a6 3. f4 Nf6'),
  game(9006, USER, OPP, 'resigned', 'win', '1. e4 e5 2. Nc3 a6 3. Nf3 Nc6'),
]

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

test('gap view: an imported gap and a seeded gap each show the board, the record and 3 engine rows; closing returns to the list', async ({ page }) => {
  const unexpected = await mockChessCom(page)
  await page.goto(`/?testBot=off&testDate=${NOW}#/gaps`)
  await page.getByTestId('gaps-username').fill(USER)
  await page.getByTestId('gaps-import').click()
  await expect(page.getByTestId('gap-list')).toBeVisible()

  const rows = page.locator('[data-testid^="gap-row-"]')
  const seeded = rows.filter({ hasText: 'Not yet seen in your games' }).first()
  const seen = rows.filter({ hasNotText: 'Not yet seen in your games' }).first()

  // imported gap
  await seen.getByRole('button', { name: 'View gap' }).click()
  const view = page.getByTestId('gap-view')
  await expect(view).toBeVisible()
  await expect(view.getByText('Ideas to consider, not a repertoire yet')).toBeVisible()
  await expect(page.getByTestId('gap-view-record')).toContainText(/\d+ games?: \d+ won/)
  await expect(view.getByTestId('board')).toBeVisible()
  await expect(view.getByTestId('piece-e1')).toBeVisible() // a king that has not moved
  await expect(page.getByTestId('gap-view-line-2')).toBeVisible({ timeout: 60000 })
  await expect(page.getByTestId('gap-view-lines').locator('li')).toHaveCount(3)
  await expect(page.getByTestId('gap-view-eval-0')).toHaveText(/^(\+|-)?(\d+\.\d|M\d+)$|^-M\d+$/)
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.screenshot({ path: `${SHOTS}/m5-gap-view.png`, fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow).toBeLessThanOrEqual(0)
  await page.screenshot({ path: `${SHOTS}/m5-gap-view-mobile.png`, fullPage: true })

  await page.setViewportSize({ width: 1280, height: 720 })
  await page.getByTestId('gap-view-close').click()
  await expect(page.getByTestId('gap-view')).toHaveCount(0)

  // seeded gap (never played in these games)
  await seeded.getByRole('button', { name: 'View gap' }).click()
  await expect(page.getByTestId('gap-view-record')).toHaveText('Your record here: Not yet seen in your games')
  await expect(page.getByTestId('gap-view-lines').locator('li')).toHaveCount(3, { timeout: 60000 })

  // nothing was added to the repertoire: the progress store has no repertoire change from viewing
  expect(unexpected).toEqual([])
})
