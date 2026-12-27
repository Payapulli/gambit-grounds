import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { Chess } from 'chess.js'
import { ordinaryLinesOnly } from './ordinaryLines'

test.beforeEach(async ({ page }) => ordinaryLinesOnly(page)) // ordinary lines only; unusual replies: unusual-replies.spec.ts (T-662)

/*
 * T-652: M4d acceptance. A full correct Daily Lines drill in each of the three
 * openings (always the main move); the progress strip must show >= 5 of your
 * moves (MIN_PATH_YOUR_MOVES, D54). Real engine, fixed day via ?testDate,
 * localStorage starts empty, data is synthetic.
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
const SHOTS = 'docs/screenshots'
const KEY = 'gambit-grounds.progress'

async function boardFen(page: Page): Promise<string> {
  const sans = await page.locator('[data-testid^="drill-ply-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-san') ?? ''))
  const c = new Chess()
  for (const s of sans) c.move(s)
  return c.fen()
}

/** Plays the open drill with the main move every time, to its result card. Returns the number of mistake cards seen. */
async function playCorrect(page: Page): Promise<number> {
  const status = page.getByTestId('drill-status')
  const ready = page.locator('[data-testid="drill-status"][data-phase="your-turn"], [data-testid="drill-status"][data-phase="correcting"], [data-testid="drill-summary"]').first()
  let cards = 0
  for (;;) {
    await ready.waitFor({ timeout: 20_000 })
    if (await page.getByTestId('drill-summary').count()) break
    if ((await status.getAttribute('data-phase')) === 'correcting') {
      cards++
      await page.getByTestId('drill-continue').click()
      continue
    }
    const fen = await boardFen(page)
    const item = ITEMS.get(key(fen))
    expect(item, `position ${fen} is a line item`).toBeDefined()
    const m = new Chess(fen).move(item!.main)
    const before = await page.locator('[data-testid^="drill-ply-"]').count()
    await page.getByTestId(`square-${m.from}`).click()
    await page.getByTestId(`square-${m.to}`).click()
    await expect
      .poll(async () => (await page.locator('[data-testid^="drill-ply-"]').count()) !== before || (await page.getByTestId('drill-summary').count()) > 0 || (await status.getAttribute('data-phase')) === 'correcting', { timeout: 20_000 })
      .toBe(true)
  }
  return cards
}

const readDoc = (page: Page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), KEY)

for (const vp of [
  { name: '1280x720', width: 1280, height: 720, suffix: '1280' },
  { name: '390x844', width: 390, height: 844, suffix: '390' },
]) {
  test(`M4d acceptance at ${vp.name}: a full correct line of 5+ moves in each opening (T-652)`, async ({ page }) => {
    test.setTimeout(480_000)
    // playwright.config reuses a running dev server: fail fast when it serves stale code (seen in T-652: MIN 3 served, 5 on disk).
    const minOf = (src: string) => /MIN_PATH_YOUR_MOVES = (\d+)/.exec(src)?.[1]
    const served = await (await page.request.get('/src/repertoire/daily.ts')).text()
    expect(minOf(served), 'dev server serves the current src/repertoire/daily.ts').toBe(minOf(readFileSync('src/repertoire/daily.ts', 'utf8')))
    await page.setViewportSize({ width: vp.width, height: vp.height })
    const status = page.getByTestId('drill-status')
    await page.goto(`/?daily&testDate=${DAY1}`)
    await page.getByTestId('daily-start').click()
    await expect(status).toHaveAttribute('data-phase', 'your-turn', { timeout: 20_000 })
    const seen: string[] = []
    for (let n = 0; n < 3; n++) {
      const id = (await page.getByTestId('drill').getAttribute('data-opening'))!
      seen.push(id)
      expect(await playCorrect(page), `no mistake card in ${id}`).toBe(0)
      await expect(page.getByTestId('drill-summary')).toBeVisible()
      const done = await page.locator('.drill-dot[data-state="done"]').count()
      const line = (await page.locator('[data-testid^="drill-ply-"]').evaluateAll((e) => e.map((x) => x.getAttribute('data-san')))).join(' ')
      const note = await page.getByTestId('drill-book-end').count()
      expect(done, `${id}: progress strip shows at least 5 of your moves (book-end note: ${note}; line: ${line}; plan: ${JSON.stringify((await readDoc(page)).session.plans[id])})`).toBeGreaterThanOrEqual(5)
      await expect(page.locator('.drill-dot[data-result="mistake"], .drill-dot[data-result="playable"]')).toHaveCount(0)
      const doc = await readDoc(page)
      expect(doc.attempts.length, `${id}: at least 5 attempts per drill recorded`).toBeGreaterThanOrEqual(5 * (n + 1))
      if (vp.suffix === '1280') await page.screenshot({ path: `${SHOTS}/m4d-${id}-1280.png`, fullPage: true })
      if (vp.suffix === '390' && n === 0) await page.screenshot({ path: `${SHOTS}/m4d-${id}-390.png`, fullPage: true })
      if (n < 2) {
        await page.getByTestId('drill-next').click()
        await expect(status).toHaveAttribute('data-phase', 'your-turn', { timeout: 20_000 })
      }
    }
    expect([...seen].sort(), 'all three openings drilled').toEqual([...TREE_IDS].sort())
  })
}
