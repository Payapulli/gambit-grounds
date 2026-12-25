import { expect, test } from '@playwright/test'

/*
 * T-415: visible messages for unreadable saved progress, a full storage, and
 * a repertoire with no openings. The day is fixed with the dev-only ?testDate.
 */
const KEY = 'gambit-grounds.progress'
const BACKUP = `${KEY}.corrupt-backup`
const HOME = '/?testDate=2026-12-25'

test('corrupt saved progress: a message with Export backup and Reset on Home, the raw value kept', async ({ page }) => {
  await page.addInitScript((k) => {
    if (!localStorage.getItem(k)) localStorage.setItem(k, '{this is not json')
  }, KEY)
  await page.goto(HOME)
  const notice = page.getByTestId('corrupt-notice')
  await expect(notice).toBeVisible()
  await expect(notice).toContainText('could not be read')
  await expect(page.getByTestId('corrupt-export')).toBeVisible()
  await expect(page.getByTestId('corrupt-reset')).toBeVisible()
  // the app still works on an empty in-memory document
  await expect(page.getByTestId('daily-lines')).toBeVisible()
  expect(await page.evaluate((k) => localStorage.getItem(k), BACKUP)).toBe('{this is not json')
  expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe('{this is not json')

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('corrupt-export').click()])
  expect(download.suggestedFilename()).toContain('unreadable-progress-backup')

  await page.getByTestId('corrupt-reset').click()
  await expect(page.getByTestId('corrupt-notice')).toHaveCount(0)
  await expect(page.getByTestId('daily-lines')).toBeVisible()
  const saved = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), KEY)
  expect(saved.schemaVersion).toBe(2)
  expect(saved.session).not.toBeNull()
  expect(await page.evaluate((k) => localStorage.getItem(k), BACKUP)).toBe('{this is not json')
})

test('storage full: a non-blocking message, and the session carries on', async ({ page }) => {
  await page.addInitScript((k) => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key === k) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
      return original.call(this, key, value)
    }
  }, KEY)
  await page.goto(HOME)
  await expect(page.getByTestId('storage-full-notice')).toBeVisible()
  await expect(page.getByTestId('storage-full-notice')).toContainText('could not be saved')
  // not blocking: today's lines are still there and can be started
  await expect(page.getByTestId('daily-lines')).toBeVisible()
  await expect(page.getByTestId('daily-start')).toBeEnabled()
  await page.getByTestId('daily-start').click()
  await expect(page.getByTestId('drill')).toBeVisible()
  await expect(page.getByTestId('storage-full-notice')).toBeVisible()
})

test('no repertoire: Home and Repertoire show an empty state instead of crashing', async ({ page }) => {
  await page.route('**/repertoire/openings.json*', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: 'export default { version: 1, openings: [] }' }),
  )
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(HOME)
  await expect(page.getByTestId('daily-empty')).toBeVisible()
  await page.goto('/#/repertoire')
  await page.reload()
  await expect(page.getByTestId('repertoire-empty')).toBeVisible()
  expect(errors).toEqual([])
})
