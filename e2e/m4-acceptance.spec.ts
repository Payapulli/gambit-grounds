import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { Chess } from 'chess.js'
import { ordinaryLinesOnly } from './ordinaryLines'

test.beforeEach(async ({ page }) => ordinaryLinesOnly(page)) // ordinary lines only; unusual replies: unusual-replies.spec.ts (T-662)

/*
 * T-411: M4 acceptance with the REAL engine (no test bot in the drills).
 * One Daily session per viewport over every opening (Vienna, King's Indian,
 * Caro-Kann): a drill of accepted moves with one deliberate mistake at your
 * second move, where the line stops (T-601, D50); then the Review shows each mistake and its expected move;
 * the Repertoire screen shows the changed strength and rating; a reload keeps
 * the progress; export, clear and import restore it. Explorer mode still
 * works and its feedback labels are unchanged (also npm run test:stability).
 * The day is fixed with ?testDate; localStorage starts empty.
 */
interface Item {
  key: string
  main: string
  accepted: string[]
}
const TREE_IDS = ['vienna', 'kings-indian', 'caro-kann']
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

/** Plays the open drill to its end with the main move at every position, except a deliberate move at your `mistakeAt`-th move (0-based). */
async function playDrill(page: Page, mistakeAt: number | null): Promise<{ moves: number; mistake?: { san: string; main: string; expected: string[] } }> {
  let mistake: { san: string; main: string; expected: string[] } | undefined
  const next = page.locator('[data-testid="drill-status"][data-phase="your-turn"], [data-testid="drill-status"][data-phase="correcting"], [data-testid="drill-summary"], [data-testid="review"]').first()
  let k = 0
  for (; ; k++) {
    await next.waitFor({ timeout: 20_000 })
    if (!(await page.getByTestId('drill-status').count())) break
    // T-609: a missed move waits for Continue, which takes it back; the correct line then goes on.
    if ((await page.getByTestId('drill-status').getAttribute('data-phase')) === 'correcting') {
      await page.getByTestId('drill-continue').click()
      k--
      continue
    }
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
    await expect
      .poll(async () => (await page.locator('[data-testid^="drill-ply-"]').count()) !== before || (await page.getByTestId('drill-summary').count()) + (await page.getByTestId('review').count()) > 0, { timeout: 20_000 })
      .toBe(true)
  }
  return { moves: k, mistake }
}

const KEY = 'gambit-grounds.progress'
const SHOTS = 'docs/screenshots'
const stored = (page: Page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), KEY)

async function overview(page: Page, ids: string[]) {
  const out: Record<string, { strength: number; rating: number }> = {}
  for (const id of ids) {
    const o = page.getByTestId(`repertoire-opening-${id}`)
    out[id] = {
      strength: Number(await o.getByTestId('repertoire-strength').getAttribute('data-value')),
      rating: Number(await o.getByTestId('repertoire-rating').getAttribute('data-value')),
    }
  }
  return out
}

for (const vp of [
  { name: 'desktop 1280x720', width: 1280, height: 720, suffix: '' },
  { name: 'mobile 390x844', width: 390, height: 844, suffix: '-mobile' },
]) {
  test(`M4 acceptance at ${vp.name}: drill with a mistake, Review, Repertoire, reload, export/import`, async ({ page }, testInfo) => {
    test.setTimeout(420_000)
    await page.setViewportSize({ width: vp.width, height: vp.height })
    const shot = (n: string) => page.screenshot({ path: `${SHOTS}/m4-${n}${vp.suffix}.png`, fullPage: true })

    await page.goto(`/?daily&testDate=${DATE}`)
    await expect(page.getByTestId('daily-date')).toContainText(DATE)
    await expect(page.locator('[data-testid^="daily-opening-"]')).toHaveCount(TREE_IDS.length)
    const ids = await page.locator('[data-testid^="daily-opening-"]').evaluateAll((els) => els.map((e) => (e.getAttribute('data-testid') ?? '').replace('daily-opening-', '')))
    expect([...ids].sort()).toEqual([...TREE_IDS].sort())
    await shot('home')

    await page.getByTestId('nav-repertoire').click()
    await expect(page.getByTestId('repertoire')).toBeVisible()
    const base = await overview(page, ids)
    for (const id of ids) expect(base[id].strength).toBe(0) // nothing drilled yet
    await page.getByTestId('nav-daily').click()

    // A full drill per opening: accepted (main) moves and one deliberate mistake at your 2nd move.
    const mistakes: Record<string, { san: string; main: string; expected: string[] }> = {}
    let total = 0
    for (const [n, id] of ids.entries()) {
      if (n === 0) await page.getByTestId('daily-start').click()
      else await page.getByTestId('drill-next').click()
      await expect(page.getByTestId('drill')).toHaveAttribute('data-opening', id)
      if (n === 0) {
        await expect(page.locator('[data-testid="drill-status"][data-phase="your-turn"]')).toBeVisible({ timeout: 20_000 })
        await shot('drill')
      }
      const d = await playDrill(page, 1)
      // T-609: the missed 2nd move was taken back and the correct line played to its end.
      expect(d.moves).toBeGreaterThanOrEqual(2)
      expect(d.mistake, `${id} mistake`).toBeDefined()
      mistakes[id] = d.mistake!
      total += d.moves
    }

    // Finish, then open the Review from the finish screen: each mistake with the expected move.
    await page.getByTestId('drill-next').click()
    await page.getByTestId('open-review').click()
    const review = page.getByTestId('review')
    await expect(review).toBeVisible({ timeout: 20_000 })
    for (const id of ids) {
      const op = page.getByTestId(`review-opening-${id}`)
      const bad = op.getByTestId('review-move-2')
      await expect(bad).toHaveAttribute('data-result', 'mistake')
      await expect(bad).toContainText(mistakes[id].san)
      await expect(op.getByTestId('review-move-1')).toHaveAttribute('data-result', 'correct')
      const exp = op.getByTestId('review-expected')
      await expect(exp).toHaveAttribute('data-expected', mistakes[id].expected.join(' '))
      await expect(exp).toContainText(mistakes[id].main)
    }
    await expect(page.getByTestId('review-overall-change').locator('strong')).toHaveText(/^(?:[+-]\d+|0)$/)
    // wait for every explanation to finish loading so the screenshot shows no loading text
    for (const id of ids) {
      await expect(page.getByTestId(`review-opening-${id}`).getByTestId('review-explanation')).toHaveAttribute('data-state', /^(ready|unavailable)$/, { timeout: 60_000 })
    }
    await expect(review).not.toContainText('Loading the explanation')
    await shot('review')

    const saved = await stored(page)
    expect(saved.attempts).toHaveLength(total)
    expect(saved.session.completed).toBe(true)

    // Repertoire: strength and rating changed for every opening.
    await page.getByTestId('review-back').click()
    await page.getByTestId('nav-repertoire').click()
    await expect(page.getByTestId('repertoire')).toBeVisible()
    const after = await overview(page, ids)
    for (const id of ids) {
      expect(after[id].strength, `${id} strength`).toBeGreaterThan(base[id].strength)
      expect(after[id].rating, `${id} rating`).not.toBe(base[id].rating)
    }
    await shot('repertoire')
    await page.getByTestId(`repertoire-toggle-${ids[0]}`).click()
    await expect(page.getByTestId(`repertoire-opening-${ids[0]}`).getByTestId('repertoire-line').first()).toBeVisible()
    await shot('drilldown')

    // Reload keeps the progress.
    await page.reload()
    await expect(page.getByTestId('repertoire')).toBeVisible()
    expect(await overview(page, ids)).toEqual(after)
    expect(await stored(page)).toEqual(saved)

    // Export, clear, import restores it.
    await page.getByTestId('nav-settings').click()
    const download = page.waitForEvent('download')
    await page.getByTestId('export-progress').click()
    const file = await download
    const path = testInfo.outputPath('backup.json')
    await file.saveAs(path)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(saved)
    await page.getByTestId('clear-progress').click()
    await page.getByTestId('confirm-yes').click()
    expect(await stored(page)).toBeNull()
    await page.getByTestId('import-file').setInputFiles(path)
    await page.getByTestId('confirm-yes').click()
    await expect(page.getByTestId('settings-message')).toContainText('imported')
    expect(await stored(page)).toEqual(saved)
    await page.getByTestId('nav-repertoire').click()
    expect(await overview(page, ids)).toEqual(after)
  })
}

test.describe('Explorer mode is unchanged', () => {
  const mv = async (page: Page, from: string, to: string) => {
    await page.getByTestId(`square-${from}`).click()
    await page.getByTestId(`square-${to}`).click()
  }
  const label = (page: Page) => page.getByTestId('feedback-label')

  test('Vienna line keeps Book labels and the opening name', async ({ page }) => {
    await page.goto('/?testBot=e5,Nf6#/explorer')
    await mv(page, 'e2', 'e4')
    await expect(page.getByTestId('move-2')).toHaveText('e5')
    await mv(page, 'b1', 'c3')
    await expect(page.getByTestId('move-4')).toHaveText('Nf6')
    await expect(page.getByTestId('feedback-opening')).toHaveText('Opening: Vienna Game')
    await mv(page, 'f2', 'f4')
    await expect(label(page)).toHaveText('Book')
  })

  test('engine labels: 2.Nf3 Good', async ({ page }) => {
    await page.goto('/?testBot=e5#/explorer')
    await mv(page, 'e2', 'e4')
    await expect(page.getByTestId('move-2')).toHaveText('e5')
    await mv(page, 'g1', 'f3')
    await expect(label(page)).toHaveText('Good', { timeout: 10_000 })
  })

  test('engine labels: 2.Qh5 Inaccuracy', async ({ page }) => {
    await page.goto('/?testBot=e5#/explorer')
    await mv(page, 'e2', 'e4')
    await expect(page.getByTestId('move-2')).toHaveText('e5')
    await mv(page, 'd1', 'h5')
    await expect(label(page)).toHaveText('Inaccuracy', { timeout: 10_000 })
  })
})
