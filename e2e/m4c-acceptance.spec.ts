import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { Chess } from 'chess.js'
import { ordinaryLinesOnly } from './ordinaryLines'

test.beforeEach(async ({ page }) => ordinaryLinesOnly(page)) // ordinary lines only; unusual replies: unusual-replies.spec.ts (T-662)

/*
 * T-605: M4c acceptance. One session per viewport with the REAL engine (as
 * daily-redesign.spec.ts); the day is fixed with ?testDate, localStorage starts
 * empty, data is synthetic:
 *   fresh start -> start screen -> a full correct line (no mistake, no card) ->
 *   reload mid-drill keeps line and replies -> a wrong move (stays, correct
 *   moves shown, Continue) -> last opening -> finish screen -> reload after the
 *   end keeps ratings -> next day (fixed clock) gives new lines, same ratings.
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
const DAY1 = '2026-12-25'
const DAY2 = '2026-12-26'
const DELIBERATE = ['g2g4', 'b2b4', 'h2h4', 'a2a3', 'h2h3', 'g7g5', 'b7b5', 'h7h5', 'a7a6', 'h7h6']
const SHOTS = 'docs/screenshots'
const KEY = 'gambit-grounds.progress'

async function boardFen(page: Page): Promise<string> {
  const sans = await page.locator('[data-testid^="drill-ply-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-san') ?? ''))
  const c = new Chess()
  for (const s of sans) c.move(s)
  return c.fen()
}

const plies = (page: Page) => page.locator('[data-testid^="drill-ply-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-san')))

/** Plays the open drill to its result card; a deliberate move at your `mistakeAt`-th move (0-based) if given. Returns the number of mistake cards seen. */
async function playDrill(page: Page, mistakeAt: number | null, onMiss?: () => Promise<void>): Promise<number> {
  const status = page.getByTestId('drill-status')
  const ready = page.locator('[data-testid="drill-status"][data-phase="your-turn"], [data-testid="drill-status"][data-phase="correcting"], [data-testid="drill-summary"]').first()
  let k = 0
  let missed = false
  let cards = 0
  for (;;) {
    await ready.waitFor({ timeout: 20_000 })
    if (await page.getByTestId('drill-summary').count()) break
    if ((await status.getAttribute('data-phase')) === 'correcting') {
      cards++
      await onMiss?.()
      await page.getByTestId('drill-continue').click()
      continue
    }
    const fen = await boardFen(page)
    const item = ITEMS.get(key(fen))
    expect(item, `position ${fen} is a line item`).toBeDefined()
    const chess = new Chess(fen)
    let uci: string
    if (k === mistakeAt && !missed) {
      missed = true
      const legal = chess.moves({ verbose: true })
      const pick = DELIBERATE.map((u) => legal.find((m) => `${m.from}${m.to}` === u)).find((m) => m && !item!.accepted.includes(m.san) && m.san !== item!.main)
      expect(pick, 'a deliberate non-accepted move').toBeDefined()
      uci = `${pick!.from}${pick!.to}`
    } else {
      const m = chess.move(item!.main)
      uci = `${m.from}${m.to}`
      k++
    }
    const before = await page.locator('[data-testid^="drill-ply-"]').count()
    await page.getByTestId(`square-${uci.slice(0, 2)}`).click()
    await page.getByTestId(`square-${uci.slice(2, 4)}`).click()
    await expect
      .poll(async () => (await page.locator('[data-testid^="drill-ply-"]').count()) !== before || (await page.getByTestId('drill-summary').count()) > 0 || (await status.getAttribute('data-phase')) === 'correcting', { timeout: 20_000 })
      .toBe(true)
    if (k === mistakeAt && missed) k++
  }
  return cards
}

const readDoc = (page: Page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), KEY)

for (const vp of [
  { name: '1280x720', width: 1280, height: 720, suffix: '1280' },
  { name: '390x844', width: 390, height: 844, suffix: '390' },
]) {
  test(`M4c acceptance at ${vp.name}: correct line, wrong move, reload, finish, next day (T-605)`, async ({ page }) => {
    test.setTimeout(480_000)
    await page.setViewportSize({ width: vp.width, height: vp.height })
    const shot = (n: string) => page.screenshot({ path: `${SHOTS}/m4c-${n}-${vp.suffix}.png`, fullPage: true })
    const status = page.getByTestId('drill-status')
    const day1 = `/?daily&testDate=${DAY1}`

    // Fresh start: the start screen, rating 1000, nothing started.
    await page.goto(day1)
    await expect(page.getByRole('heading', { name: 'Daily Lines', exact: true })).toBeVisible()
    await expect(page.getByTestId('daily-rating')).toHaveText('1000')
    await expect(page.getByTestId('daily-start')).toContainText('Start')
    for (const id of TREE_IDS) await expect(page.getByTestId(`daily-status-${id}`)).toHaveText('Not started')
    await shot('accept-start')

    // A full correct line: no mistake card, every dot done.
    await page.getByTestId('daily-start').click()
    await expect(status).toHaveAttribute('data-phase', 'your-turn', { timeout: 20_000 })
    const firstId = (await page.getByTestId('drill').getAttribute('data-opening'))!
    expect(await playDrill(page, null), 'no mistake card on a correct line').toBe(0)
    await expect(page.getByTestId('drill-summary')).toBeVisible()
    await expect(page.locator('.drill-dot[data-result="mistake"], .drill-dot[data-result="playable"]')).toHaveCount(0)
    await shot('accept-correct-line')

    // Second opening: reload mid-drill keeps the line, the replies and the progress.
    await page.getByTestId('drill-next').click()
    await expect(page.getByTestId('drill')).not.toHaveAttribute('data-opening', firstId)
    await expect(status).toHaveAttribute('data-phase', 'your-turn', { timeout: 20_000 })
    const secondId = (await page.getByTestId('drill').getAttribute('data-opening'))!
    const fen0 = await boardFen(page)
    const m0 = new Chess(fen0).move(ITEMS.get(key(fen0))!.main)
    await page.getByTestId(`square-${m0.from}`).click()
    await page.getByTestId(`square-${m0.to}`).click()
    await expect(page.locator('.drill-dot[data-state="done"]')).toHaveCount(1, { timeout: 20_000 })
    await expect(status).toHaveAttribute('data-phase', 'your-turn', { timeout: 20_000 })
    const before = await plies(page)
    await page.reload()
    await expect(status).toHaveAttribute('data-phase', 'your-turn', { timeout: 20_000 })
    await expect(page.getByTestId('drill')).toHaveAttribute('data-opening', secondId)
    expect(await plies(page), 'same line and same opponent replies after reload').toEqual(before)
    await expect(page.locator('.drill-dot[data-state="done"]')).toHaveCount(1)

    // A wrong move: the mistake card with the correct move, then Continue.
    let cardSeen = false
    const miss = async () => {
      cardSeen = true
      await expect(page.getByTestId('drill-feedback')).toHaveAttribute('data-state', /playable|mistake/)
      await expect(page.getByTestId('drill-line').filter({ hasText: 'Your repertoire' }).first()).toBeVisible({ timeout: 15_000 })
      await expect(page.getByTestId('drill-continue')).toBeVisible()
      await shot('accept-wrong-move')
    }
    expect(await playDrill(page, 1, miss)).toBeGreaterThanOrEqual(1)
    expect(cardSeen).toBe(true)
    await expect(page.getByTestId('drill-summary')).toBeVisible()

    // Third opening and the finish screen.
    await page.getByTestId('drill-next').click()
    await expect(status).toHaveAttribute('data-phase', 'your-turn', { timeout: 20_000 })
    await playDrill(page, null)
    await expect(page.getByTestId('drill-next')).toHaveText('Finish')
    await page.getByTestId('drill-next').click()
    const finish = async () => {
      await expect(page.getByTestId('daily-done-today')).toContainText('Come back tomorrow for new lines')
      await expect(page.getByTestId('daily-rating-change')).toContainText(/Rating change today: [+-]?\d+/)
      await expect(page.getByTestId('daily-start')).toHaveCount(0)
    }
    await finish()
    await shot('accept-finish')
    const doc1 = await readDoc(page)
    expect(doc1.session.completed).toBe(true)
    const ratings1 = JSON.stringify(doc1.ratings)
    const attempts1 = doc1.attempts.length
    expect(attempts1).toBeGreaterThan(0)

    // Reload after the end: the finish screen and exactly the same ratings.
    await page.reload()
    await finish()
    const doc1b = await readDoc(page)
    expect(JSON.stringify(doc1b.ratings), 'ratings unchanged by a reload after the end').toBe(ratings1)
    expect(doc1b.attempts).toHaveLength(attempts1)

    // Next day (fixed clock): a new session with new lines, ratings carried over.
    await page.goto(`/?daily&testDate=${DAY2}`)
    await expect(page.getByTestId('daily-start')).toContainText('Start')
    await expect(page.getByTestId('daily-done-today')).toHaveCount(0)
    await shot('accept-next-day')
    await page.getByTestId('daily-start').click()
    await expect(status).toHaveAttribute('data-phase', 'your-turn', { timeout: 20_000 })
    const doc2 = await readDoc(page)
    expect(doc2.session.date).toBe(DAY2)
    expect(doc2.session.completed).toBe(false)
    expect(JSON.stringify(doc2.session.plans), 'the second day plans different lines').not.toBe(JSON.stringify(doc1.session.plans))
    expect(JSON.stringify(doc2.ratings), 'starting a new day does not move ratings').toBe(ratings1)
    expect(doc2.attempts).toHaveLength(attempts1)
  })
}
