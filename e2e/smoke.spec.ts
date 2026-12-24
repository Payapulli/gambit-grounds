import { expect, test } from '@playwright/test'

test('page title is Gambit Grounds', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveTitle('Gambit Grounds')
})
