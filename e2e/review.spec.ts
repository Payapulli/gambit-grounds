import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { Chess } from 'chess.js'

/*
 * T-407: the Review screen with the REAL engine (no test bot, no fake judge).
 * The day is fixed with the dev-only ?testDate; localStorage starts empty.
 *
 * The session has every opening of the repertoire (Vienna and King's Indian).
 * The first opening is drilled with one deliberate mistake at its second
 * move, the other cleanly; the drill that completes the session opens the
 * Review. It must show the mistake, the expected move in SAN, a non-empty
 * explanation, signed rating changes; "Practise again" starts attempt 1 of the
 * opening, whose attempts are saved, and the Review returns updated.
 */
interface Item {
  key: string
  main: string
  accepted: string[]
}
const TREE_IDS = ['vienna', 'kings-indian', 'caro-kann'] // every opening of data/repertoire/openings.json (Caro-Kann since T-410)
const ITEMS = new Map<string, Item>()
for (const id of TREE_IDS) {
  const t = JSON.parse(readFileSync(`data/repertoire/${id}.tree.json`, 'utf8')) as { items: Item[] }
  for (const i of t.items) ITEMS.set(i.key, i)
}
const key = (fen: string) => fen.split(' ').slice(0, 4).join(' ')
const DATE = '2026-12-25'
const DELIBERATE = ['g2g4', 'b2b4', 'h2h4', 'a2a3', 'h2h3', 'g7g5', 'b7b5', 'h7h5', 'a7a6', 'h7h6']

async function boardFen(page: Page): Promise<string> {
  const sans = await page.locator('[data-testid^="drill-ply-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-san') ?? ''))
  const c = new Chess()
  for (const s of sans) c.move(s)
  return c.fen()
}

/** Plays the open drill to its end with the main move at every position, except a deliberate move at your `mistakeAt`-th move (0-based). Returns the number of your moves. */
async function playDrill(page: Page, mistakeAt: number | null): Promise<{ moves: number; mistake?: { san: string; main: string; expected: string[] } }> {
  let mistake: { san: string; main: string; expected: string[] } | undefined
  const next = page.locator('[data-testid="drill-status"][data-phase="your-turn"], [data-testid="drill-summary"], [data-testid="review"]').first()
  let k = 0
  for (; ; k++) {
    await next.waitFor({ timeout: 20_000 })
    if (!(await page.getByTestId('drill-status').count())) break
    if ((await page.getByTestId('drill-status').getAttribute('data-phase')) !== 'your-turn') break
    const fen = await boardFen(page)
    const item = ITEMS.get(key(fen))
    expect(item, `position ${fen} is a line item`).toBeDefined()
    const chess = new Chess(fen)
    let uci: string
    if (k === mistakeAt) {
      const legal = chess.moves({ verbose: true })
      const pick = DELIBERATE.map((u) => legal.find((m) => `${m.from}${m.to}` === u)).find((m) => m && !item!.accepted.includes(m.san) && m.san !== item!.main)
      expect(pick, 'a deliberate non-accepted move').toBeDefined()
      uci = `${pick!.from}${pick!.to}`
      mistake = { san: pick!.san, main: item!.main, expected: item!.accepted.length ? item!.accepted : [item!.main] }
    } else {
      const m = chess.move(item!.main)
      uci = `${m.from}${m.to}`
    }
    const before = await page.locator('[data-testid^="drill-ply-"]').count()
    await page.getByTestId(`square-${uci.slice(0, 2)}`).click()
    await page.getByTestId(`square-${uci.slice(2, 4)}`).click()
    // the move is judged: the board moved on (more plies) or the drill ended into the summary/review
    await expect
      .poll(async () => (await page.locator('[data-testid^="drill-ply-"]').count()) !== before || (await page.getByTestId('drill-summary').count()) + (await page.getByTestId('review').count()) > 0, { timeout: 20_000 })
      .toBe(true)
  }
  return { moves: k, mistake }
}

test('Review after the session: the deliberate mistake, the expected move, its explanation, signed changes, practise again', async ({ page }) => {
  test.setTimeout(300_000)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(`/?daily&testDate=${DATE}`)
  await expect(page.getByTestId('daily-date')).toContainText(DATE)
  const ids = (await page.locator('[data-testid^="daily-opening-"]').evaluateAll((els) => els.map((e) => (e.getAttribute('data-testid') ?? '').replace('daily-opening-', ''))))
  expect(ids.length).toBeGreaterThanOrEqual(1)
  await expect(page.getByTestId('review')).toHaveCount(0)
  await expect(page.getByTestId('open-review')).toHaveCount(0) // not before the session is done

  // First opening: one deliberate mistake at your second move.
  const [first, ...rest] = ids
  await page.getByTestId(`start-${first}`).click()
  const d1 = await playDrill(page, 1)
  expect(d1.mistake).toBeDefined()
  const mistake = d1.mistake!
  let total = d1.moves
  // The remaining openings, clean; the last drill completes the session and opens the Review.
  for (const id of rest) {
    await page.getByTestId('drill-back').click()
    await page.getByTestId(`start-${id}`).click()
    total += (await playDrill(page, null)).moves
  }
  if (rest.length === 0) {
    // a one-opening session ends into the review straight away
    await expect(page.getByTestId('review')).toBeVisible()
  }

  // The Review opens by itself.
  const review = page.getByTestId('review')
  await expect(review).toBeVisible({ timeout: 20_000 })
  for (const id of ids) await expect(page.getByTestId(`review-opening-${id}`)).toBeVisible()
  const op = page.getByTestId(`review-opening-${first}`)
  const bad = op.getByTestId('review-move-2')
  await expect(bad).toHaveAttribute('data-result', 'mistake')
  await expect(bad).toContainText('Mistake')
  await expect(bad).toContainText('?')
  await expect(bad.locator('.label-badge.drill-mistake')).toHaveCount(1)
  await expect(op.getByTestId('review-move-1')).toHaveAttribute('data-result', 'correct')
  await expect(op.getByTestId('review-move-1')).toContainText('Correct')
  await expect(op.getByTestId('review-move-2')).toContainText(mistake.san)
  const expectedEl = op.getByTestId('review-expected')
  await expect(expectedEl).toHaveCount(1)
  await expect(expectedEl).toHaveAttribute('data-expected', mistake.expected.join(' '))
  await expect(expectedEl).toContainText(mistake.main)
  // the explanation of the expected move arrives from the existing pipeline
  await expect(op.getByTestId('review-explanation')).toHaveAttribute('data-state', 'ready', { timeout: 30_000 })
  await expect(op.getByTestId('review-explanation').getByTestId('feedback-text').first()).not.toBeEmpty()
  expect((await op.getByTestId('review-explanation').innerText()).trim().length).toBeGreaterThan(20)
  // signed changes
  await expect(op.getByTestId('review-opening-change').locator('strong')).toHaveText(/^(?:[+-]\d+|0)$/)
  const overall = page.getByTestId('review-overall-change')
  await expect(overall.locator('strong')).toHaveText(/^(?:[+-]\d+|0)$/)
  await page.screenshot({ path: 'docs/screenshots/m4-review.png', fullPage: true })
  const axe = await new AxeBuilder({ page }).include('[data-testid="review"]').analyze()
  expect(axe.violations.map((v) => `${v.id}: ${v.help} ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}`)).toEqual([])

  const before = await page.evaluate(() => JSON.parse(localStorage.getItem('gambit-grounds.progress') ?? 'null'))
  expect(before.session.completed).toBe(true)
  expect(before.attempts).toHaveLength(total)
  expect(before.session.drills).toHaveLength(ids.length)

  // Practise again: attempt 1 of the missed opening only (the other had no missed move).
  await expect(page.getByTestId(`review-practise-${first}`)).toBeVisible()
  await page.getByTestId('review-practise-again').click()
  await expect(page.getByTestId('drill')).toHaveAttribute('data-opening', first)
  await expect(page.getByTestId('drill')).toHaveAttribute('data-attempt', '1')
  const again = await playDrill(page, null)
  expect(again.moves).toBeGreaterThanOrEqual(3)

  // Back on the Review, updated: two attempts of the opening, every move of it now right.
  await expect(review).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId(`review-opening-${first}`)).toHaveAttribute('data-attempts', '2')
  await expect(page.getByTestId(`review-opening-${first}`).getByTestId('review-move-1')).toHaveAttribute('data-result', 'correct')
  await expect(page.getByTestId('review-practise-again')).toHaveCount(0)
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem('gambit-grounds.progress') ?? 'null'))
  expect(after.attempts).toHaveLength(total + again.moves)
  expect(after.session.attemptCounters[first]).toBe(2)
  expect(after.session.drills).toHaveLength(ids.length + 1)
  expect(after.session.drills[ids.length]).toMatchObject({ openingId: first, attempt: 1 })
  // saved and scheduled like any drill: the practised items are in the schedule
  for (const m of after.session.drills[ids.length].moves as { itemKey: string }[]) expect(after.items[first][m.itemKey]).toBeDefined()
  // the overall rating changed once, at session completion; practising again leaves it
  expect(after.ratings.overall).toEqual(before.ratings.overall)

  // Reachable from the Daily list once the session is complete.
  await page.getByTestId('review-back').click()
  await page.getByTestId('open-review').click()
  await expect(page.getByTestId('review')).toBeVisible()
})

test('Review shows a playable result (a move outside the repertoire judged playable) with its text', async ({ page }) => {
  test.setTimeout(300_000)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(`/?daily&testDate=${DATE}`)
  await expect(page.getByTestId('daily-date')).toContainText(DATE)
  const ids = await page.locator('[data-testid^="daily-opening-"]').evaluateAll((els) => els.map((e) => (e.getAttribute('data-testid') ?? '').replace('daily-opening-', '')))
  expect(ids.length).toBeGreaterThanOrEqual(1)
  for (const [i, id] of ids.entries()) {
    if (i > 0) await page.getByTestId('drill-back').click()
    await page.getByTestId(`start-${id}`).click()
    await playDrill(page, null)
  }
  await expect(page.getByTestId('review')).toBeVisible({ timeout: 20_000 })

  // Recorded results come from the engine judge; to test the playable UI deterministically,
  // turn the second judged move of the first opening into a playable move that is not the repertoire move.
  const first = ids[0]
  const patched = await page.evaluate((openingId) => {
    const raw = JSON.parse(localStorage.getItem('gambit-grounds.progress') ?? 'null')
    const rec = raw.session.drills.find((d: { openingId: string }) => d.openingId === openingId)
    const m = rec.moves[1] ?? rec.moves[0]
    rec.moves[rec.moves.indexOf(m)] = { ...m, result: 'playable', movePlayed: '__PLAYED__' }
    localStorage.setItem('gambit-grounds.progress', JSON.stringify(raw))
    return { itemKey: m.itemKey as string, expected: m.expected as string[] }
  }, first)
  // a legal move that is not the repertoire move, from the item's position
  const c = new Chess(`${patched.itemKey} 0 1`)
  const alt = c.moves().find((s) => !patched.expected.includes(s))!
  await page.evaluate(
    ([openingId, san]) => {
      const raw = JSON.parse(localStorage.getItem('gambit-grounds.progress') ?? 'null')
      const rec = raw.session.drills.find((d: { openingId: string }) => d.openingId === openingId)
      for (const m of rec.moves) if (m.result === 'playable') m.movePlayed = san
      localStorage.setItem('gambit-grounds.progress', JSON.stringify(raw))
    },
    [first, alt],
  )
  await page.reload()
  await page.getByTestId('open-review').click()
  const op = page.getByTestId(`review-opening-${first}`)
  const row = op.locator('[data-result="playable"]')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('Playable, not your line')
  await expect(row).toContainText(alt)
  await expect(row.locator('.label-badge.drill-playable')).toHaveCount(1)
  const expectedEl = op.getByTestId('review-expected')
  await expect(expectedEl).toHaveCount(1)
  await expect(expectedEl).toContainText(/^Playable, not your line: you played .+\. Expected: /)
  await expect(expectedEl).toHaveAttribute('data-expected', patched.expected.join(' '))
  await expect(op.getByTestId('review-explanation')).toHaveAttribute('data-state', 'ready', { timeout: 30_000 })
})
