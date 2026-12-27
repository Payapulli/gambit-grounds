import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { Chess } from 'chess.js'
import { datesWithFirst } from './dailyDates'

/*
 * T-607 (D51 addendum): Daily Lines judges by the engine's win-chance drop
 * only. An inaccuracy is "Playable, a little worse"; only a mistake or a
 * blunder is a Mistake; the card always shows the engine eval of your move
 * and of the best move.
 *
 * The first two tests replace the Stockfish worker with a SCRIPTED TEST DOUBLE
 * (page.route on the worker URL, as e2e/game-loop.spec.ts does) that answers
 * the UCI protocol with fixed scores for the two positions of the move, so the
 * engine class is deterministic: before your move +0.30 (White to move), after
 * it +0.70 for Black (-0.70 White view; win-chance drop 0.18 = inaccuracy) or
 * +9.00 for Black (drop 0.98 = blunder). These numbers are test data for the
 * judging rule, not claims about the moves. The third test uses the REAL
 * engine on 3.Qh5, which leaves the queen to the f6 knight (a board fact,
 * checked below with chess.js); the engine must call it a mistake or blunder.
 *
 * The day is fixed with the dev-only ?testDate; the test takes the first date
 * (among those on which the Vienna comes first in the session, e2e/dailyDates.ts)
 * on which the opponent's first reply is 2...Nf6.
 */
interface Item {
  key: string
  main: string
  accepted: string[]
}
const VIENNA = JSON.parse(readFileSync('data/repertoire/vienna.tree.json', 'utf8')) as {
  items: Item[]
  nodes: Record<string, { candidates: { san: string }[] }>
}
const BOOK = JSON.parse(readFileSync('data/openings/vienna.json', 'utf8')) as { lines: { moves: string[] }[] }
const ITEMS = new Map(VIENNA.items.map((i) => [i.key, i]))
const key = (fen: string) => fen.split(' ').slice(0, 4).join(' ')
/** Start opens the first opening of the session (T-604): only dates on which the Vienna comes first on a fresh profile. */
const DATES = datesWithFirst('vienna', 10)
const STEM = ['e4', 'e5', 'Nc3', 'Nf6']
const BEFORE = (() => {
  const c = new Chess()
  for (const s of STEM) c.move(s)
  return c.fen()
})()

/** A move of yours at the 2...Nf6 item that is neither accepted, an explorer candidate nor a Vienna book move. */
function offBookMove(uci: string): { uci: string; san: string; after: string } {
  const item = ITEMS.get(key(BEFORE))!
  const c = new Chess(BEFORE)
  const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4) })
  expect(item.accepted).not.toContain(m.san)
  expect(VIENNA.nodes[item.key].candidates.map((x) => x.san)).not.toContain(m.san)
  expect(BOOK.lines.some((l) => l.moves.length > 4 && STEM.every((s, i) => l.moves[i] === s) && l.moves[4] === m.san)).toBe(false)
  return { uci, san: m.san, after: c.fen() }
}

/** A quiet legal move in `fen` (the scripted best reply). */
function quietUci(fen: string): string {
  const m = new Chess(fen).moves({ verbose: true }).find((x) => !x.captured && !x.san.includes('+'))!
  return `${m.from}${m.to}`
}

/** Worker source of the scripted engine: `scores` maps a position key to the side-to-move cp and best move. */
function fakeWorker(scores: Record<string, { cp: number; best: string }>): string {
  return `
const SCORES = ${JSON.stringify(scores)};
let fen = '';
const key = (f) => f.split(' ').slice(0, 4).join(' ');
onmessage = (e) => {
  const cmd = String(e.data).trim();
  if (cmd === 'uci') { postMessage('id name ScriptedTestEngine'); postMessage('option name MultiPV type spin default 1 min 1 max 500'); postMessage('uciok'); }
  else if (cmd === 'isready') postMessage('readyok');
  else if (cmd.startsWith('position fen ')) fen = cmd.slice('position fen '.length);
  else if (cmd.startsWith('go')) {
    const s = SCORES[key(fen)];
    if (s) { postMessage('info depth 18 seldepth 18 multipv 1 score cp ' + s.cp + ' nodes 1000 nps 100000 time 10 pv ' + s.best); postMessage('bestmove ' + s.best); }
    else postMessage('bestmove (none)');
  }
};`
}

async function openDrillAtNf6(page: Page): Promise<void> {
  let found = false
  for (const date of DATES) {
    await page.goto(`/?daily&testDate=${date}`)
    await page.evaluate(() => localStorage.clear())
    await page.goto(`/?daily&testDate=${date}`)
    await expect(page.getByTestId('daily-date')).toContainText(date)
    await page.getByTestId('daily-start').click()
    await expect(page.getByTestId('drill')).toHaveAttribute('data-opening', 'vienna')
    await expect(page.getByTestId('drill-status')).toHaveAttribute('data-phase', 'your-turn', { timeout: 15_000 })
    if ((await page.getByTestId('drill-ply-4').getAttribute('data-san')) === 'Nf6') {
      found = true
      break
    }
  }
  expect(found, 'a date whose first opponent reply is 2...Nf6').toBe(true)
}

async function play(page: Page, uci: string): Promise<void> {
  await page.getByTestId(`square-${uci.slice(0, 2)}`).click()
  await page.getByTestId(`square-${uci.slice(2, 4)}`).click()
  await expect(page.getByTestId('drill-progress')).toContainText('Your moves: 1 of', { timeout: 15_000 })
}

async function storedResult(page: Page): Promise<string> {
  const doc = await page.evaluate(() => JSON.parse(localStorage.getItem('gambit-grounds.progress') ?? 'null'))
  return doc.attempts[0].result as string
}

const item = () => ITEMS.get(key(BEFORE))!
const mainUci = () => {
  const m = new Chess(BEFORE).move(item().main)
  return `${m.from}${m.to}`
}

test('an inaccuracy is Playable, a little worse (not a Mistake), with both engine evals on the card (scripted engine)', async ({ page }) => {
  test.setTimeout(180_000)
  const move = offBookMove('b2b3')
  await page.route('**/engine/stockfish-19-lite-single.js', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: fakeWorker({ [key(BEFORE)]: { cp: 30, best: mainUci() }, [key(move.after)]: { cp: 70, best: quietUci(move.after) } }),
    }),
  )
  await openDrillAtNf6(page)
  await play(page, move.uci)
  await expect(page.getByTestId('drill-feedback')).toHaveAttribute('data-state', 'playable')
  await expect(page.getByTestId('drill-engine-class')).toHaveAttribute('data-engine-class', 'inaccuracy')
  await expect(page.getByTestId('drill-result-label')).toHaveText('Playable, a little worse')
  await expect(page.getByTestId('drill-eval-played')).toHaveText('Your move 3. b3: -0.7 (win chance for you 44%)')
  await expect(page.getByTestId('drill-eval-best')).toHaveText(`Engine's best move 3. ${item().main}: +0.3 (win chance for you 53%)`)
  await expect(page.getByTestId('drill-eval-difference')).toHaveText('Your move is 1.0 pawns below the best move for you.')
  expect(await storedResult(page)).toBe('playable')
})

test('a blunder is still a Mistake, with both engine evals on the card (scripted engine)', async ({ page }) => {
  test.setTimeout(180_000)
  const move = offBookMove('h2h3')
  await page.route('**/engine/stockfish-19-lite-single.js', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: fakeWorker({ [key(BEFORE)]: { cp: 30, best: mainUci() }, [key(move.after)]: { cp: 900, best: quietUci(move.after) } }),
    }),
  )
  await openDrillAtNf6(page)
  await play(page, move.uci)
  await expect(page.getByTestId('drill-feedback')).toHaveAttribute('data-state', 'mistake')
  await expect(page.getByTestId('drill-engine-class')).toHaveAttribute('data-engine-class', 'blunder')
  await expect(page.getByTestId('drill-result-label')).toHaveText('Mistake')
  await expect(page.getByTestId('drill-eval-played')).toHaveText('Your move 3. h3: -9.0 (win chance for you 4%)')
  await expect(page.getByTestId('drill-eval-best')).toHaveText(`Engine's best move 3. ${item().main}: +0.3 (win chance for you 53%)`)
  expect(await storedResult(page)).toBe('mistake')
})

test('real engine: 3.Qh5, which leaves the queen to the f6 knight, is a Mistake and the card shows both evals', async ({ page }) => {
  test.setTimeout(180_000)
  const move = offBookMove('d1h5')
  // board fact: after 3.Qh5 Black can take the queen with the knight, and no White piece guards h5
  const after = new Chess(move.after)
  expect(after.moves({ verbose: true }).some((m) => m.from === 'f6' && m.to === 'h5' && m.captured === 'q')).toBe(true)
  after.move('Nxh5')
  expect(after.moves({ verbose: true }).some((m) => m.to === 'h5')).toBe(false)
  await openDrillAtNf6(page)
  await play(page, move.uci)
  await expect(page.getByTestId('drill-feedback')).toHaveAttribute('data-state', 'mistake')
  const cls = await page.getByTestId('drill-engine-class').getAttribute('data-engine-class')
  expect(['mistake', 'blunder']).toContain(cls)
  await expect(page.getByTestId('drill-result-label')).toHaveText('Mistake')
  await expect(page.getByTestId('drill-evals')).toHaveAttribute('data-available', 'true')
  await expect(page.getByTestId('drill-eval-played')).toHaveText(/^Your move 3\. Qh5: (?:-\d+\.\d|-M\d+) \(win chance for you \d{1,2}%\)$/)
  await expect(page.getByTestId('drill-eval-best')).toHaveText(/^Engine's best move 3\. \S+: (?:[+-]\d+\.\d|0\.0) \(win chance for you \d{1,3}%\)$/)
  expect(await storedResult(page)).toBe('mistake')
})
