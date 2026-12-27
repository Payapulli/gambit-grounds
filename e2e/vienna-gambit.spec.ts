import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { Chess } from 'chess.js'
import { datesWithFirst } from './dailyDates'

/*
 * T-606: the owner plays the Vienna Gambit 3.f4 in Daily Lines with the REAL
 * engine. 3.f4 is an owner-preferred move (data/repertoire/openings.json
 * `prefer`): it is accepted (Correct), stays on the board, the card shows
 * the engine's real depth-16 verdict in plain words and never Mistake or
 * Blunder, and the drill continues into the gambit (an opponent reply is
 * auto-played and it is your move again, or the drill ends normally).
 *
 * The day is fixed with the dev-only ?testDate. The opponent's first reply
 * is drawn from the session PRNG, so the test takes the first date (among
 * the dates on which the Vienna comes first in the session, so Start opens
 * it; e2e/dailyDates.ts) on which it is 2...Nf6 or 2...Nc6 (3.f4 is
 * preferred after both). localStorage is cleared between dates.
 */
interface Item {
  key: string
  main: string
  accepted: string[]
  preferred?: { san: string; engineAccepted: boolean }[]
}
const VIENNA = JSON.parse(readFileSync('data/repertoire/vienna.tree.json', 'utf8')) as { items: Item[]; nodes: Record<string, { moves: { san: string }[] }> }
const ITEMS = new Map(VIENNA.items.map((i) => [i.key, i]))
const key = (fen: string) => fen.split(' ').slice(0, 4).join(' ')
/** Start opens the first opening of the session (T-604): only dates on which the Vienna comes first on a fresh profile. */
const DATES = datesWithFirst('vienna', 10)

async function boardFen(page: Page): Promise<string> {
  const sans = await page.locator('[data-testid^="drill-ply-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-san') ?? ''))
  const c = new Chess()
  for (const s of sans) c.move(s)
  return c.fen()
}

test('Daily Lines: 3.f4 (Vienna Gambit) is accepted, explained honestly, and the drill continues', async ({ page }) => {
  test.setTimeout(180_000)
  await page.setViewportSize({ width: 1280, height: 720 })
  let found = false
  for (const date of DATES) {
    await page.goto(`/?daily&testDate=${date}`)
    await page.evaluate(() => localStorage.clear())
    await page.goto(`/?daily&testDate=${date}`)
    await expect(page.getByTestId('daily-date')).toContainText(date)
    await page.getByTestId('daily-start').click()
    await expect(page.getByTestId('drill')).toHaveAttribute('data-opening', 'vienna')
    await expect(page.getByTestId('drill-status')).toHaveAttribute('data-phase', 'your-turn', { timeout: 15_000 })
    const reply = await page.getByTestId('drill-ply-4').getAttribute('data-san')
    if (reply === 'Nf6' || reply === 'Nc6') {
      found = true
      break
    }
  }
  expect(found, 'a date whose first opponent reply is 2...Nf6 or 2...Nc6').toBe(true)

  const fen = await boardFen(page)
  const item = ITEMS.get(key(fen))
  expect(item, 'the position before 3.f4 is a line item').toBeDefined()
  expect(item!.accepted).toContain('f4')
  expect(item!.main).not.toBe('f4') // the main move stays the engine's choice
  expect(item!.preferred?.find((p) => p.san === 'f4')?.engineAccepted).toBe(false)

  await page.getByTestId('square-f2').click()
  await page.getByTestId('square-f4').click()
  await expect(page.getByTestId('drill-progress')).toContainText('Your moves: 1 of', { timeout: 15_000 })

  // Accepted: Correct, the move stays on the board as yours, no expected-move swap.
  const card = page.getByTestId('drill-feedback')
  await expect(card).toHaveAttribute('data-state', 'correct')
  await expect(page.getByTestId('drill-result-label')).toHaveText('Correct')
  await expect(page.getByTestId('drill-expected')).toHaveCount(0)
  await expect(page.getByTestId('drill-ply-5')).toHaveAttribute('data-san', 'f4')
  await expect(page.getByTestId('drill-ply-5')).toHaveAttribute('data-by', 'you')
  // Non-vacuous since T-601 removed the "expected" ply kind: every ply is start, opponent or you, the only ply of
  // yours is 3.f4, and the item's main move was not played in its place.
  const bys = await page.locator('[data-testid^="drill-ply-"]').evaluateAll((els) => els.map((e) => [e.getAttribute('data-by'), e.getAttribute('data-san')]))
  expect(bys.length).toBeGreaterThanOrEqual(5)
  for (const [by] of bys) expect(['start', 'opponent', 'you']).toContain(by)
  expect(bys.filter(([by]) => by === 'you').map(([, san]) => san)).toEqual(['f4'])
  expect(bys[4]).toEqual(['you', 'f4'])
  expect(bys.slice(0, 5).map(([, san]) => san)).not.toContain(item!.main)

  // T-607: the card shows the engine eval of 3.f4 and of the engine's best move, in pawns and win chance.
  const evals = page.getByTestId('drill-evals')
  await expect(evals).toHaveAttribute('data-available', 'true')
  await expect(page.getByTestId('drill-eval-played')).toHaveText(/^Your move 3\. f4: (?:[+-]\d+\.\d|0\.0|-?M\d+) \(win chance for you \d{1,3}%\)$/)
  await expect(page.getByTestId('drill-eval-best')).toHaveText(/^Engine's best move 3\. \S+: (?:[+-]\d+\.\d|0\.0|-?M\d+) \(win chance for you \d{1,3}%\)$/)

  // Honest: the engine's real verdict is stated; never Mistake or Blunder.
  await expect(page.getByTestId('drill-engine-class')).not.toContainText(/Mistake|Blunder/)
  const note = page.getByTestId('drill-preferred-note')
  await expect(note).toContainText('3.f4 is your repertoire choice')
  await expect(note).toContainText(/Stockfish at depth 16 prefers .+ by about \d+ cp/)
  await page.screenshot({ path: 'docs/screenshots/m4c-vienna-gambit.png' })

  // The drill continues into the gambit: an opponent reply from the tree is auto-played.
  await expect(page.getByTestId('drill-ply-6')).toHaveAttribute('data-by', 'opponent', { timeout: 15_000 })
  const reply = (await page.getByTestId('drill-ply-6').getAttribute('data-san')) as string
  const afterF4 = new Chess(fen)
  afterF4.move('f4')
  expect(VIENNA.nodes[key(afterF4.fen())].moves.map((m) => m.san)).toContain(reply)
  const status = page.getByTestId('drill-status')
  await expect(status).toHaveAttribute('data-phase', /your-turn|done/, { timeout: 15_000 })
  if ((await status.getAttribute('data-phase')) === 'your-turn') {
    expect(ITEMS.has(key(await boardFen(page))), 'your next position in the gambit is a line item').toBe(true)
  }

  // The attempt is stored as correct (never counted as a miss).
  const doc = await page.evaluate(() => JSON.parse(localStorage.getItem('gambit-grounds.progress') ?? 'null'))
  expect(doc.attempts[0]).toMatchObject({ openingId: 'vienna', movePlayed: 'f4', result: 'correct' })
})
