import { expect, test } from '@playwright/test'
import { Chess } from 'chess.js'
import { readFileSync } from 'node:fs'
import { dateWithEngineLine } from './dailyDates'

/*
 * T-707: a Daily Lines drill no longer ends where the explorer data ends. On a date whose planned Vienna
 * line passes the end of the data, play the planned line (your moves = the main moves) to the end with the
 * real engine judging: the "Out of book: Stockfish's line" marker appears once the line passes the end of
 * the data (not before), the drill reaches at least 8 of your moves, ends with "Line complete." and never
 * shows "Book data ends here.". The Stockfish moves are judged like any other (Correct), never as book.
 */
const START = (JSON.parse(readFileSync('data/repertoire/openings.json', 'utf8')) as { openings: { id: string; start: string[] }[] }).openings.find(
  (o) => o.id === 'vienna',
)!.start

test('Vienna: an engine-continued line is played to the end with the out-of-book marker (T-707)', async ({ page }) => {
  test.setTimeout(300_000)
  const { date, moves, firstEnginePly } = dateWithEngineLine('vienna')
  await page.goto(`/?daily&testDate=${date}`)
  await page.evaluate(() => localStorage.clear())
  await page.goto(`/?daily&testDate=${date}`)
  await page.getByTestId('daily-start').click()
  await expect(page.getByTestId('drill')).toHaveAttribute('data-opening', 'vienna')
  await expect(page.getByTestId('drill-status')).toHaveAttribute('data-phase', 'your-turn', { timeout: 15_000 })
  await expect(page.getByTestId('drill-out-of-book')).toHaveCount(0)

  const chess = new Chess()
  for (const san of START) chess.move(san)
  let yours = 0
  let markerSeen = false
  for (let i = 0; i < moves.length; i++) {
    // the Vienna root (after 1.e4 e5 2.Nc3) is Black to move: the opponent's plies have even indexes
    const opponent = i % 2 === 0
    const ply = START.length + i + 1
    if (!opponent) {
      // your move (the planned main move): click it on the board and wait for the verdict
      const m = chess.move(moves[i])
      await page.getByTestId(`square-${m.from}`).click()
      await page.getByTestId(`square-${m.to}`).click()
      yours++
      await expect(page.getByTestId('drill-progress')).toContainText(`Your moves: ${yours} of`, { timeout: 30_000 })
      if (i >= firstEnginePly) {
        // a Stockfish move is judged like any other: the main move is Correct, never "book"
        await expect(page.getByTestId('drill-result-label')).toHaveText('Correct', { timeout: 30_000 })
        await expect(page.getByTestId('drill-result-label')).not.toHaveAttribute('data-engine-class', 'book')
        // the comment is the plain move description (plus at most an engine reason sentence)
        await expect(page.getByTestId('drill-comment')).toHaveText(/^(Pawn|Knight|Bishop|Rook|Queen|King|Castles)\b/)
      } else if ((await page.getByTestId('drill-status').getAttribute('data-phase')) === 'correcting') {
        // a book item whose main move the engine does not accept: take it back and go on
        await page.getByTestId('drill-continue').click()
      }
    } else {
      chess.move(moves[i])
      await expect(page.getByTestId(`drill-ply-${ply}`)).toHaveAttribute('data-san', moves[i], { timeout: 30_000 })
      // now it is your turn after i + 1 plies: the marker shows exactly when the next move is Stockfish's
      if (i + 1 < moves.length) {
        if (i + 1 < firstEnginePly) await expect(page.getByTestId('drill-out-of-book')).toHaveCount(0)
        else {
          await expect(page.getByTestId('drill-out-of-book')).toHaveText("Out of book: Stockfish's line")
          markerSeen = true
        }
      }
    }
  }
  expect(markerSeen).toBe(true)
  expect(yours).toBeGreaterThanOrEqual(8)
  await expect(page.getByTestId('drill-status')).toHaveText('Line complete.', { timeout: 30_000 })
  await expect(page.getByTestId('drill-summary')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('drill-book-end')).toHaveCount(0)
  await expect(page.getByTestId('drill-out-of-book')).toBeVisible()
  await page.screenshot({ path: 'docs/screenshots/t707-out-of-book.png', fullPage: true })
})
