import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { Chess } from 'chess.js'
import { addDays, datesWithFirst } from './dailyDates'

/*
 * T-406: one Vienna drill of Daily Lines with the REAL engine (no test bot,
 * no fake judge). The day is fixed with the dev-only ?testDate (a date on which
 * the Vienna comes first, so Start opens it; e2e/dailyDates.ts), so the day's
 * session (and the planned path) is deterministic; localStorage starts empty.
 *
 * The first test plays the tree's main move at every one of its moves to the
 * end of the line. The second (T-601, D50; T-609) plays the main move first and then
 * a deliberate move that is not accepted: that move stays on the board while the
 * card shows the correct moves and the other playable moves (recorded engine top
 * lines within 50 cp, explorer candidates >= 5 %); Continue takes it back (labelled)
 * and the correct line is played to its end. Before every move each test checks that no engine
 * arrows, top lines or Explore tab exist (the T-608 eval bar is present); after every move
 * it checks the judgement (colour class, label, expected moves) and that it
 * arrived within the 2 s feedback budget. At the end it reads the stored
 * progress document.
 */
interface Item {
  key: string
  main: string
  accepted: string[]
}
type Score = { cp: number } | { mate: number }
interface Tree {
  items: Item[]
  opening: { start: string[] }
  nodes: Record<string, { candidates: { san: string; share: number }[] }>
}
interface EngineRecord {
  positions: Record<string, { lines: { san: string; scoreStm: Score }[] }>
}
const VIENNA = JSON.parse(readFileSync('data/repertoire/vienna.tree.json', 'utf8')) as Tree
const VIENNA_ENGINE = JSON.parse(readFileSync('data/repertoire/vienna.engine.json', 'utf8')) as EngineRecord
/** Side-to-move value for the 50 cp rule (no mates occur at these positions; a mate is ranked beyond any cp). */
const stm = (s: Score) => ('cp' in s ? s.cp : s.mate > 0 ? 1e6 - s.mate : -1e6 - s.mate)
/** The other playable moves the card must list, straight from the data files (milestone rule, not the app code). */
function wantAlternatives(item: Item, played: string): string[] {
  const correct = item.accepted.length ? item.accepted : [item.main]
  const lines = VIENNA_ENGINE.positions[item.key]?.lines ?? []
  const best = lines[0] ? stm(lines[0].scoreStm) : 0
  const engine = lines.filter((l) => best - stm(l.scoreStm) <= 50).map((l) => l.san)
  const explorer = VIENNA.nodes[item.key].candidates.filter((c) => c.share >= 0.05).map((c) => c.san)
  return [...new Set([...engine, ...explorer])].filter((s) => !correct.includes(s) && s !== played)
}
const ITEMS = new Map(VIENNA.items.map((i) => [i.key, i]))
const key = (fen: string) => fen.split(' ').slice(0, 4).join(' ')
/** Start opens the first opening of the session (T-604): the first date on which the Vienna comes first on a fresh profile. */
const DATE = datesWithFirst('vienna', 1)[0]
const NEXT_DAY = addDays(DATE, 1)
/** Candidate deliberate moves (quiet pawn pushes the repertoire does not play); the first legal, non-accepted one is used. */
const DELIBERATE = ['g2g4', 'b2b4', 'h2h4', 'a2a3', 'h2h3']
const ANALYSIS_TOOLS = ['line-arrows', 'arrow-best', 'arrow-alt', 'lines-list', 'line-row-0', 'tab-explore', 'tabpanel-explore', 'panel-tabs', 'top-lines-probe']

const RESULT_CLASS: Record<string, string> = { correct: 'drill-correct', playable: 'drill-playable', mistake: 'drill-mistake' }
const RESULT_LABEL: Record<string, string> = { correct: 'Correct', playable: 'Playable, not your line', mistake: 'Mistake' }

async function boardFen(page: Page): Promise<string> {
  const sans = await page.locator('[data-testid^="drill-ply-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-san') ?? ''))
  const c = new Chess()
  for (const s of sans) c.move(s)
  return c.fen()
}

async function expectNoAnalysisTools(page: Page): Promise<void> {
  for (const id of ANALYSIS_TOOLS) await expect(page.getByTestId(id), `${id} hidden during the drill`).toHaveCount(0)
  // The eval bar is the one analysis element shown in the drill (T-608): present, never an arrow or a move.
  await expect(page.getByTestId('eval-bar')).toHaveCount(1)
  await expect(page.getByRole('tab')).toHaveCount(0)
}

for (const missAt of [null, 1] as const) {
  const title =
    missAt === null
      ? 'Vienna drill with the real engine: every main move, the line runs to its end; auto-played replies, judged moves, stored attempts, scheduling and ratings'
      : 'Vienna drill with the real engine: a missed second move stays until Continue takes it back, the card shows the correct and other playable moves, the correct line goes on (T-601, T-609)'
  test(title, async ({ page }) => {
    await runDrill(page, missAt)
  })
}

test('a reload mid-drill resumes the same board and the same opponent replies (T-602)', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(`/?daily&testDate=${DATE}`)
  await page.getByTestId('daily-start').click()
  await expect(page.getByTestId('drill')).toHaveAttribute('data-opening', 'vienna')
  const status = page.getByTestId('drill-status')
  await expect(status).toHaveAttribute('data-phase', 'your-turn', { timeout: 15_000 })
  const fen = await boardFen(page)
  const item = ITEMS.get(key(fen))!
  const m = new Chess(fen).move(item.main)
  await page.getByTestId(`square-${m.from}`).click()
  await page.getByTestId(`square-${m.to}`).click()
  await expect(page.getByTestId('drill-progress')).toContainText('Your moves: 1 of', { timeout: 15_000 })
  await expect(status).toHaveAttribute('data-phase', /your-turn|done/, { timeout: 15_000 })
  const sansBefore = await page.locator('[data-testid^="drill-ply-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-san')))
  await page.reload()
  await expect(page.getByTestId('drill-progress')).toContainText('Your moves: 1 of', { timeout: 15_000 })
  const sansAfter = await page.locator('[data-testid^="drill-ply-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-san')))
  expect(sansAfter).toEqual(sansBefore)
})

test('a reload mid-correction keeps the missed move on the board and Continue still takes it back (T-609)', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(`/?daily&testDate=${DATE}`)
  await page.getByTestId('daily-start').click()
  await expect(page.getByTestId('drill')).toHaveAttribute('data-opening', 'vienna')
  const status = page.getByTestId('drill-status')
  await expect(status).toHaveAttribute('data-phase', 'your-turn', { timeout: 15_000 })
  const fen = await boardFen(page)
  const item = ITEMS.get(key(fen))!
  const legal = new Chess(fen).moves({ verbose: true })
  const pick = DELIBERATE.map((u) => legal.find((m) => `${m.from}${m.to}` === u)).find((m) => m && !item.accepted.includes(m.san) && m.san !== item.main)!
  await page.getByTestId(`square-${pick.from}`).click()
  await page.getByTestId(`square-${pick.to}`).click()
  await expect(status).toHaveAttribute('data-phase', 'correcting', { timeout: 15_000 })
  await page.reload()
  await expect(status).toHaveAttribute('data-phase', 'correcting', { timeout: 15_000 })
  await expect(page.locator('[data-testid^="drill-ply-"]').last()).toHaveAttribute('data-san', pick.san)
  await page.getByTestId('drill-continue').click()
  await expect(page.getByTestId('drill-takeback')).toContainText(item.main)
  await expect(page.locator(`[data-testid^="drill-ply-"][data-by="you"][data-san="${pick.san}"]`)).toHaveCount(0)
  // a reload after the correction keeps the corrected line
  const sans = await page.locator('[data-testid^="drill-ply-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-san')))
  await page.reload()
  await expect(status).toHaveAttribute('data-phase', /your-turn|done/, { timeout: 15_000 })
  expect(await page.locator('[data-testid^="drill-ply-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-san')))).toEqual(sans)
})

/** One drill; `missAt` =0-based index of your deliberate non-accepted move, or null for none. */
async function runDrill(page: Page, missAt: number | null): Promise<void> {
  test.setTimeout(180_000)
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(`/?daily&testDate=${DATE}`)
  await expect(page.getByTestId('daily-date')).toContainText(DATE)
  await page.getByTestId('daily-start').click()
  await expect(page.getByTestId('drill')).toHaveAttribute('data-opening', 'vienna')

  // Criterion 1: start position, oriented to White, start moves played automatically (no bot).
  await expect(page.getByTestId('board')).toHaveAttribute('data-orientation', 'white')
  const start = VIENNA.opening.start
  for (let i = 0; i < start.length; i++) {
    await expect(page.getByTestId(`drill-ply-${i + 1}`)).toHaveAttribute('data-san', start[i])
    await expect(page.getByTestId(`drill-ply-${i + 1}`)).toHaveAttribute('data-by', 'start')
  }
  await expect(page.getByTestId(`drill-ply-${start.length + 1}`)).toHaveAttribute('data-by', 'opponent')
  await expect(page.getByText(/Bot is thinking/)).toHaveCount(0)

  const played: { itemKey: string; san: string; result: string; expected: string[] }[] = []
  for (let k = 0; ; k++) {
    const status = page.getByTestId('drill-status')
    await expect(status).toHaveAttribute('data-phase', /your-turn|done/, { timeout: 15_000 })
    if ((await status.getAttribute('data-phase')) === 'done') break
    // Criterion 4: nothing from the engine before the move is judged.
    await expectNoAnalysisTools(page)

    const fen = await boardFen(page)
    const item = ITEMS.get(key(fen))
    expect(item, `position ${fen} is a line item`).toBeDefined()
    const chess = new Chess(fen)
    let uci: string
    if (k === missAt) {
      const legal = chess.moves({ verbose: true })
      const pick = DELIBERATE.map((u) => legal.find((m) => `${m.from}${m.to}` === u)).find((m) => m && !item!.accepted.includes(m.san) && m.san !== item!.main)
      expect(pick, 'a deliberate non-accepted move').toBeDefined()
      uci = `${pick!.from}${pick!.to}`
    } else {
      const m = chess.move(item!.main)
      uci = `${m.from}${m.to}`
    }
    const san = new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4) }).san

    await page.getByTestId(`square-${uci.slice(0, 2)}`).click()
    const t0 = Date.now()
    await page.getByTestId(`square-${uci.slice(2, 4)}`).click()
    await expect(page.getByTestId('drill-progress')).toContainText(`Your moves: ${k + 1} of`, { timeout: 15_000 })
    const ms = Date.now() - t0
    console.log(`DRILL move ${k + 1} ${san}: judged in ${ms} ms`)
    expect(ms, `feedback for ${san}`).toBeLessThan(2000)

    // Criterion 2: the judgement on the card.
    const card = page.getByTestId('drill-feedback')
    const result = (await card.getAttribute('data-state')) as string
    if (k === missAt) expect(['playable', 'mistake']).toContain(result)
    else expect(result).toBe('correct')
    // T-607: a playable inaccuracy reads "Playable, a little worse"; only mistake/blunder can be a Mistake.
    const engineClass = await page.getByTestId('drill-engine-class').getAttribute('data-engine-class')
    await expect(page.getByTestId('drill-result-label')).toHaveText(result === 'playable' && engineClass === 'inaccuracy' ? 'Playable, a little worse' : RESULT_LABEL[result])
    if (result === 'mistake') expect(['mistake', 'blunder']).toContain(engineClass)
    if (engineClass === 'inaccuracy' && result !== 'correct') expect(result).toBe('playable')
    // T-607: the engine eval of your move and of the best move are always on the card.
    await expect(page.getByTestId('drill-evals')).toHaveAttribute('data-available', 'true')
    await expect(page.getByTestId('drill-eval-played')).toContainText(`Your move`)
    await expect(page.getByTestId('drill-eval-best')).toContainText(/best move|Best line/)
    await expect(card.locator(`.label-badge.${RESULT_CLASS[result]}`)).toHaveCount(1)
    await expect(page.getByTestId('feedback-text')).not.toBeEmpty()
    const expected = item!.accepted.length ? [item!.main, ...item!.accepted.filter((s) => s !== item!.main)] : [item!.main]
    if (result === 'correct') {
      await expect(page.getByTestId('drill-expected')).toHaveCount(0)
      await expect(page.getByTestId('drill-alternatives')).toHaveCount(0)
    } else {
      // T-601: your move stays on the board as the last ply and nothing is played after it.
      const plies = page.locator('[data-testid^="drill-ply-"]')
      await expect(plies.last()).toHaveAttribute('data-san', san)
      await expect(plies.last()).toHaveAttribute('data-by', 'you')
      await expect(page.locator('[data-testid^="drill-ply-"][data-by="expected"]')).toHaveCount(0)
      const after = new Chess(fen)
      after.move(san)
      expect(await boardFen(page)).toBe(after.fen())
      await expect(page.getByTestId('drill-status')).toHaveAttribute('data-phase', 'correcting')
      await expect(page.getByTestId('drill-stopped')).toBeVisible()
      await expect(page.getByTestId('drill-continue')).toBeVisible()
      // The correct moves (main first) and the other playable moves, from the data files.
      await expect(page.getByTestId('drill-expected')).toHaveAttribute('data-expected', expected.join(' '))
      await expect(page.getByTestId('drill-expected')).toContainText(item!.main)
      const want = wantAlternatives(item!, san)
      const shown = await page.getByTestId('drill-alternative').evaluateAll((els) => els.map((e) => e.getAttribute('data-san') ?? ''))
      expect([...shown].sort()).toEqual([...want].sort())
      expect(new Set(shown).size).toBe(shown.length)
      for (const s of shown) await expect(page.locator(`[data-testid="drill-alternative"][data-san="${s}"]`)).toContainText(/engine [+-]?\d+\.\d|M\d|\d+(\.\d)?% of games/)
      await page.screenshot({ path: 'docs/screenshots/m4c-drill-miss.png' })
      // The drill's own UI (judged card with its amber or red badge, status, moves) has no axe violations.
      // The shared Board is excluded: its squares (Explorer code, unchanged here) trip label-content-name-mismatch.
      const axe = await new AxeBuilder({ page }).include('[data-testid="drill"] .side-panel').analyze()
      expect(axe.violations.map((v) => `${v.id}: ${v.help} ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}`)).toEqual([])
      // T-609: Continue takes your move back (labelled, never silent) and plays the correct main move; the line goes on from it.
      await page.getByTestId('drill-continue').click()
      await expect(page.getByTestId('drill-takeback')).toHaveText(`Your move was taken back: play continues with ${item!.main}`)
      const corr = page.locator('[data-testid^="drill-ply-"][data-by="correction"]')
      await expect(corr).toHaveCount(1)
      await expect(corr).toHaveAttribute('data-san', item!.main)
      const sansNow = await page.locator('[data-testid^="drill-ply-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-san') ?? ''))
      const replay = new Chess()
      for (const s of sansNow) replay.move(s) // legal from the start: the line is the corrected one
      expect(sansNow).toContain(item!.main)
      await expect(page.locator(`[data-testid^="drill-ply-"][data-by="you"][data-san="${san}"]`)).toHaveCount(0)
    }
    played.push({ itemKey: item!.key, san, result, expected })
  }

  await expect(page.getByTestId('drill-summary')).toBeVisible()
  if (missAt === null) {
    // The drill ended after N of your moves or at the end of the tree (3..10 here).
    expect(played.length).toBeGreaterThanOrEqual(3)
    expect(played.length).toBeLessThanOrEqual(10)
  } else {
    // T-609: the missed move was taken back and the correct line went on; the later moves were asked and scored.
    expect(played.length).toBeGreaterThanOrEqual(missAt + 1)
    expect(played.length).toBeLessThanOrEqual(10)
  }
  await expectNoAnalysisTools(page)

  // Criterion 5: the stored progress document.
  const doc = await page.evaluate(() => JSON.parse(localStorage.getItem('gambit-grounds.progress') ?? 'null'))
  expect(doc).not.toBeNull()
  expect(doc.attempts).toHaveLength(played.length)
  doc.attempts.forEach((a: Record<string, unknown>, i: number) => {
    expect(a).toMatchObject({ openingId: 'vienna', itemKey: played[i].itemKey, movePlayed: played[i].san, expected: played[i].expected, result: played[i].result })
    expect(typeof a.timestamp).toBe('number')
  })
  for (const p of played) {
    // every item was new: box 1 after its first attempt, due the next day
    expect(doc.items.vienna[p.itemKey]).toEqual({ box: 1, lastSeen: DATE, nextDue: NEXT_DAY })
  }
  expect(doc.ratings.openings.vienna.attempted).toBe(played.length)
  expect(doc.ratings.openings.vienna.rating).not.toBe(1000)
  expect(doc.session.date).toBe(DATE)
  expect(doc.session.completedOpenings).toEqual(['vienna'])
  expect(doc.session.attemptCounters).toEqual({ vienna: 1 })
  expect(doc.session.drills).toHaveLength(1)
  expect(doc.session.drills[0].moves.map((m: { result: string }) => m.result)).toEqual(played.map((p) => p.result))
  // the overall rating changes only when the whole session is done (KID not played)
  expect(doc.ratings.overall).toEqual({ rating: 1000, attempted: 0 })

  // Back on the list the opening is done; no practise again (T-602).
  // Next goes on to the following opening (or the finish screen); Exit there shows the list again.
  await page.getByTestId('drill-next').click()
  const leave = page.getByTestId('drill-leave')
  // Exactly one of two screens follows: the next drill (Exit visible) or the finish/list screen (opening row visible).
  await expect(leave.or(page.getByTestId('daily-opening-vienna'))).toBeVisible()
  if (await leave.isVisible()) await leave.click()
  await expect(page.getByTestId('daily-opening-vienna')).toHaveAttribute('data-done', 'true')
  await expect(page.getByTestId('daily-start')).not.toContainText('Practise again')
  await expect(page.getByTestId('daily-practise-again')).toHaveCount(0)
}

test('Explorer mode at / is unchanged: no Daily Lines UI, its analysis tools still there', async ({ page }) => {
  await page.goto('/#/explorer')
  await expect(page.getByTestId('tab-explore')).toBeVisible()
  await expect(page.getByTestId('eval-bar')).toBeVisible()
  await expect(page.getByTestId('daily-lines')).toHaveCount(0)
  await expect(page.getByTestId('drill')).toHaveCount(0)
})
