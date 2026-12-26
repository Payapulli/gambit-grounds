import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

/*
 * T-409: Daily Lines home, navigation (click and keyboard, desktop and
 * mobile), hash persistence, streak display, and Settings (export, import,
 * clear). The day is fixed with the dev-only ?testDate; localStorage starts
 * empty in every test (a fresh browser context).
 */
const DATE = '2026-12-25'
const KEY = 'gambit-grounds.progress'
const HOME = `/?testDate=${DATE}`

const SEED = {
  schemaVersion: 3,
  attempts: [],
  importedGames: { username: '', lastImport: '', games: [] },
  items: {},
  ratings: { overall: { rating: 1100, attempted: 5 }, openings: { vienna: { rating: 1234.6, attempted: 12 } } },
  session: null,
  streak: { current: 3, longest: 5, lastCompletedDate: '2026-12-24' },
}

const stored = (page: Page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), KEY)

async function seed(page: Page, url: string) {
  await page.addInitScript(
    ([k, doc]) => {
      if (!localStorage.getItem(k as string)) localStorage.setItem(k as string, JSON.stringify(doc))
    },
    [KEY, SEED] as const,
  )
  await page.goto(url)
}

const noHorizontalScroll = async (page: Page) => {
  const d = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
  expect(d.sw).toBeLessThanOrEqual(d.cw)
}

test('opening the app at / shows the Daily Lines home: openings with colour, Start, streak', async ({ page }) => {
  await seed(page, HOME)
  await expect(page.getByTestId('daily-lines')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Daily Lines' })).toBeVisible()
  await expect(page.getByTestId('nav-daily')).toHaveAttribute('aria-current', 'page')
  // today's openings: name + the colour you play
  const first = page.locator('.daily-list li').first()
  await expect(first).toContainText(/(Vienna Game|King's Indian Defence|Caro-Kann Defence)/) // Caro-Kann since T-410
  await expect(page.locator('.daily-list li')).toHaveCount(3) // min(3, openings) with Vienna, KID and Caro-Kann
  await expect(page.locator('.daily-list')).toContainText(/you play (White|Black)/)
  await expect(page.getByTestId('daily-start')).toBeVisible()
  await expect(page.getByTestId('daily-start')).toContainText('Start')
  // last completed yesterday: the streak still counts
  await expect(page.getByTestId('daily-streak')).toHaveAttribute('data-value', '3')
  await expect(page.getByTestId('daily-done-today')).toHaveCount(0)
  // no analysis board on the home screen
  await expect(page.getByTestId('board')).toHaveCount(0)
})

test('a completed session shows the done-today state with Practise again, and counts the streak', async ({ page }) => {
  await seed(page, HOME)
  await expect(page.getByTestId('daily-start')).toBeVisible()
  // mark today's (planned) session as completed, as finishing every drill would
  await page.evaluate((k) => {
    const doc = JSON.parse(localStorage.getItem(k) as string)
    doc.session.completedOpenings = [...doc.session.openings]
    doc.session.completed = true
    for (const id of doc.session.openings) doc.session.attemptCounters[id] = 1 // each drill was started once
    doc.streak = { current: 4, longest: 5, lastCompletedDate: '2026-12-25' }
    localStorage.setItem(k, JSON.stringify(doc))
  }, KEY)
  await page.reload()
  await expect(page.getByTestId('daily-done-today')).toContainText('Done for today')
  await expect(page.getByTestId('daily-start')).toHaveCount(0)
  await expect(page.getByTestId('daily-streak')).toHaveAttribute('data-value', '4')
  await page.getByTestId('daily-practise-again').click()
  await expect(page.getByTestId('drill')).toBeVisible()
  await expect(page.getByTestId('drill')).toHaveAttribute('data-attempt', '1')
})

test('the streak is 0 after a missed day', async ({ page }) => {
  await page.addInitScript(
    ([k, doc]) => localStorage.setItem(k as string, JSON.stringify(doc)),
    [KEY, { ...SEED, streak: { current: 3, longest: 5, lastCompletedDate: '2026-12-23' } }] as const,
  )
  await page.goto(HOME)
  await expect(page.getByTestId('daily-streak')).toHaveAttribute('data-value', '0')
})

test('legacy ?daily and ?repertoire URLs still open their screens', async ({ page }) => {
  await page.goto(`/?daily&testDate=${DATE}`)
  await expect(page.getByTestId('daily-lines')).toBeVisible()
  await page.goto(`/?repertoire&testDate=${DATE}`)
  await expect(page.getByTestId('repertoire')).toBeVisible()
  await expect(page.getByTestId('nav-repertoire')).toHaveAttribute('aria-current', 'page')
})

test('Explorer keeps its query parameters and behaviour behind the hash', async ({ page }) => {
  await page.goto('/?testBot=e5#/explorer')
  await expect(page.getByTestId('board')).toBeVisible()
  await expect(page.getByTestId('nav-explorer')).toHaveAttribute('aria-current', 'page')
  await page.getByTestId('square-e2').click()
  await page.getByTestId('square-e4').click()
  await expect(page.getByTestId('move-2')).toHaveText('e5') // ?testBot still scripts the bot
})

for (const vp of [
  { name: 'desktop 1280x720', width: 1280, height: 720 },
  { name: 'mobile 390x844', width: 390, height: 844 },
]) {
  test.describe(`navigation at ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } })

    test('click moves between Daily Lines, Repertoire, Explorer and Settings; the hash survives a reload', async ({ page }) => {
      await seed(page, HOME)
      await expect(page.getByTestId('daily-lines')).toBeVisible()
      await noHorizontalScroll(page)

      await page.getByTestId('nav-repertoire').click()
      await expect(page.getByTestId('repertoire')).toBeVisible()
      await expect(page).toHaveURL(/#\/repertoire$/)
      await expect(page.getByTestId('nav-repertoire')).toHaveAttribute('aria-current', 'page')
      await expect(page.getByTestId('nav-daily')).not.toHaveAttribute('aria-current', 'page')
      await page.reload()
      await expect(page.getByTestId('repertoire')).toBeVisible() // same screen after reload
      await expect(page).toHaveURL(/testDate=2026-12-25#\/repertoire$/)

      await page.getByTestId('nav-explorer').click()
      await expect(page.getByTestId('board')).toBeVisible()
      await expect(page.getByTestId('bot-status')).toBeVisible()
      await noHorizontalScroll(page)
      await page.reload()
      await expect(page.getByTestId('board')).toBeVisible()

      await page.getByTestId('nav-settings').click()
      await expect(page.getByTestId('settings')).toBeVisible()
      await noHorizontalScroll(page)

      await page.getByTestId('nav-daily').click()
      await expect(page.getByTestId('daily-lines')).toBeVisible()
      await page.goBack() // browser history follows the hash
      await expect(page.getByTestId('settings')).toBeVisible()
    })

    test('keyboard: Tab to a nav link and press Enter', async ({ page }) => {
      await seed(page, HOME)
      await expect(page.getByTestId('daily-lines')).toBeVisible()
      // the nav links are the first focusable elements after the page start
      await page.keyboard.press('Tab')
      await expect(page.getByTestId('nav-daily')).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(page.getByTestId('nav-repertoire')).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(page.getByTestId('repertoire')).toBeVisible()
      await page.getByTestId('nav-explorer').focus()
      await page.keyboard.press('Enter')
      await expect(page.getByTestId('board')).toBeVisible()
      await page.getByTestId('nav-settings').focus()
      await page.keyboard.press('Enter')
      await expect(page.getByTestId('settings')).toBeVisible()
      await page.getByTestId('nav-daily').focus()
      await page.keyboard.press('Enter')
      await expect(page.getByTestId('daily-lines')).toBeVisible()
    })

    test('the home and Settings screens have no axe violations and nav targets are large enough', async ({ page }) => {
      await seed(page, HOME)
      await expect(page.getByTestId('daily-lines')).toBeVisible()
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
      if (vp.width < 1024) {
        // touch targets on mobile (desktop keeps a compact one-row header)
        for (const id of ['daily', 'repertoire', 'explorer', 'settings']) {
          const box = (await page.getByTestId(`nav-${id}`).boundingBox())!
          expect(box.height).toBeGreaterThanOrEqual(40)
        }
      }
      await page.getByTestId('nav-settings').click()
      await expect(page.getByTestId('settings')).toBeVisible()
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    })
  })
}

test.describe('Settings: export, import, clear', () => {
  test('export downloads the JSON file; clear asks first; import restores the progress after a confirmation', async ({ page }, testInfo) => {
    await seed(page, `/?testDate=${DATE}#/settings`)
    await expect(page.getByTestId('settings')).toBeVisible()
    const before = await stored(page)
    expect(before.ratings.overall.rating).toBe(1100)

    // export
    const download = page.waitForEvent('download')
    await page.getByTestId('export-progress').click()
    const file = await download
    expect(file.suggestedFilename()).toBe(`gambit-grounds-progress-${DATE}.json`)
    const path = testInfo.outputPath('backup.json')
    await file.saveAs(path)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(before)

    // clear: cancelling changes nothing, confirming deletes
    await page.getByTestId('clear-progress').click()
    await expect(page.getByTestId('settings-confirm')).toContainText('Delete all your progress')
    await page.getByTestId('confirm-cancel').click()
    await expect(page.getByTestId('settings-confirm')).toHaveCount(0)
    expect(await stored(page)).toEqual(before)
    await page.getByTestId('clear-progress').click()
    await page.getByTestId('confirm-yes').click()
    await expect(page.getByTestId('settings-message')).toContainText('cleared')
    expect(await stored(page)).toBeNull()

    // import: nothing is replaced until the confirmation
    await page.getByTestId('import-file').setInputFiles(path)
    await expect(page.getByTestId('settings-confirm')).toContainText('Replace all your current progress')
    expect(await stored(page)).toBeNull()
    await page.getByTestId('confirm-yes').click()
    await expect(page.getByTestId('settings-message')).toContainText('imported')
    expect(await stored(page)).toEqual(before)

    // the restored progress is what the home shows
    await page.getByTestId('nav-daily').click()
    await expect(page.getByTestId('daily-streak')).toHaveAttribute('data-value', '3')
    await page.getByTestId('nav-repertoire').click()
    await expect(page.getByTestId('repertoire-opening-vienna').getByTestId('repertoire-rating')).toHaveAttribute('data-value', '1235')
  })

  test('an invalid file shows an error and changes nothing; cancelling an import changes nothing', async ({ page }) => {
    await seed(page, `/?testDate=${DATE}#/settings`)
    const before = await stored(page)
    await page.getByTestId('import-file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"schemaVersion": 2, "attempts": "nope"}') })
    await expect(page.getByTestId('settings-error')).toContainText('bad.json')
    await expect(page.getByTestId('settings-confirm')).toHaveCount(0)
    await page.getByTestId('import-file').setInputFiles({ name: 'notjson.json', mimeType: 'application/json', buffer: Buffer.from('this is not json') })
    await expect(page.getByTestId('settings-error')).toContainText('Not valid JSON')
    expect(await stored(page)).toEqual(before)

    // a valid file, then Cancel
    await page.getByTestId('import-file').setInputFiles({ name: 'empty.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...SEED, ratings: { overall: { rating: 1500, attempted: 1 }, openings: {} } })) })
    await expect(page.getByTestId('settings-confirm')).toBeVisible()
    await page.getByTestId('confirm-cancel').click()
    await expect(page.getByTestId('settings-message')).toContainText('Nothing was changed')
    expect(await stored(page)).toEqual(before)
  })
})
