import type { Page } from '@playwright/test'

/** Opens the gear (settings) menu if it is closed (T-223). */
export async function openGear(page: Page): Promise<void> {
  const gear = page.getByTestId('gear')
  if ((await gear.getAttribute('aria-expanded')) !== 'true') await gear.click()
}

/** Clicks an item inside the gear menu (opening it first); game actions close the menu again. */
export async function clickMenu(page: Page, testId: 'undo' | 'resign' | 'new-game-white' | 'new-game-black'): Promise<void> {
  await openGear(page)
  await page.getByTestId(testId).click()
}
