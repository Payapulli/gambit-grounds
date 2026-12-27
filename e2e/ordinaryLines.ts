/**
 * Specs written for the ordinary (explorer-and-engine) lines pin the T-662
 * setting "Unusual replies" to Off, so their fixed test dates never draw an
 * unusual reply. The new unusual-reply behaviour has its own spec
 * (e2e/unusual-replies.spec.ts). The seeded document is the plain empty
 * progress plus `settings`; it is written only when nothing is stored yet, so
 * reloads and later navigations keep the real progress.
 */
import type { Page } from '@playwright/test'

export async function ordinaryLinesOnly(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const key = 'gambit-grounds.progress'
    if (localStorage.getItem(key) !== null) return
    localStorage.setItem(
      key,
      JSON.stringify({
        schemaVersion: 3,
        attempts: [],
        items: {},
        ratings: { overall: { rating: 1000, attempted: 0 }, openings: {} },
        session: null,
        streak: { current: 0, longest: 0, lastCompletedDate: null },
        importedGames: { username: '', lastImport: '', games: [] },
        settings: { unusualReplies: 'off' },
      }),
    )
  })
}
