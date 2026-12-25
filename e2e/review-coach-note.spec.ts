import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { Chess } from 'chess.js'

/*
 * T-426: the Daily Lines review shows the coach note of the expected move (all three openings).
 * The finished session is seeded in localStorage (one missed move per opening, at a position that has
 * a coach note); the text asserted is taken from data/coach/notes/<opening>.json. No engine is needed:
 * a noted move is explained by its note, not by the engine.
 */
interface Item {
  key: string
  main: string
  accepted: string[]
  line: string[]
}
interface Note {
  positionKey: string
  move: string
  why: string
  watchFor: string
}
const DATE = '2026-12-25'
const OPENINGS = [
  { id: 'vienna', notes: 'vienna' },
  { id: 'kings-indian', notes: 'kid' },
  { id: 'caro-kann', notes: 'caro-kann' },
]

function seed(id: string, notesFile: string) {
  const items = (JSON.parse(readFileSync(`data/repertoire/${id}.tree.json`, 'utf8')) as { items: Item[] }).items
  const notes = (JSON.parse(readFileSync(`data/coach/notes/${notesFile}.json`, 'utf8')) as { notes: Note[] }).notes
  const item = items.find((i) => notes.some((n) => n.positionKey === i.key && n.move === i.main && n.why && n.watchFor))!
  const note = notes.find((n) => n.positionKey === item.key && n.move === item.main)!
  const c = new Chess()
  for (const s of item.line) c.move(s)
  const wrong = c.moves().find((s) => s !== item.main && !item.accepted.includes(s))!
  const expected = item.accepted.length ? item.accepted : [item.main]
  return { id, item, note, wrong, expected }
}

test('Review shows the coach note of the expected move, for each opening', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(`/?daily&testDate=${DATE}`)
  await expect(page.getByTestId('daily-date')).toContainText(DATE)
  const seeds = OPENINGS.map((o) => seed(o.id, o.notes))
  await page.evaluate(
    ({ seeds }) => {
      const raw = JSON.parse(localStorage.getItem('gambit-grounds.progress') ?? 'null')
      const s = raw.session
      s.openings = seeds.map((x: { id: string }) => x.id)
      s.completedOpenings = s.openings
      s.completed = true
      s.drills = seeds.map((x: { id: string; item: { key: string; line: string[]; main: string }; wrong: string; expected: string[] }) => ({
        openingId: x.id,
        attempt: 0,
        line: [...x.item.line, x.item.main],
        moves: [{ itemKey: x.item.key, movePlayed: x.wrong, expected: x.expected, result: 'mistake', difficulty: 1 }],
        ratingBefore: 1000,
        ratingAfter: 990,
        finishedAt: Date.now(),
      }))
      localStorage.setItem('gambit-grounds.progress', JSON.stringify(raw))
    },
    { seeds },
  )
  await page.reload()
  await page.getByTestId('open-review').click()
  await expect(page.getByTestId('review')).toBeVisible()
  for (const s of seeds) {
    const op = page.getByTestId(`review-opening-${s.id}`)
    const box = op.getByTestId(`review-coach-note-${s.item.main}`)
    await expect(box, `${s.id} coach note`).toBeVisible()
    await expect(box.getByTestId(`review-coach-why-${s.item.main}`)).toHaveText(s.note.why)
    await expect(box.getByTestId(`review-coach-watch-${s.item.main}`)).toContainText(s.note.watchFor)
    await expect(op.getByTestId('review-explanation')).toHaveAttribute('aria-live', 'polite')
  }
})
