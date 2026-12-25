import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { clickMenu, openGear } from './menu'

/*
 * M2 acceptance (T-214): one spec that walks each bullet of the M2 Acceptance
 * section (docs/milestones/M2-coach-brain.md) end to end in the browser, with the
 * real Stockfish worker and scripted bot replies (?testBot=...). Positions and
 * moves are taken from the existing specs (arrow-nav, plan-tag, book-deviation,
 * ideas-panel) and the idea texts are read from data/ideas (cited sources),
 * never written here. Existing specs are untouched.
 */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
const piece = (page: Page, s: string) => page.getByTestId(`piece-${s}`)
const SHOTS = 'docs/screenshots'

async function mv(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

interface IdeaJson {
  id: string
  plan: string
  offPlan: Array<{ san: string; note?: string }>
}
function idea(file: string, id: string): IdeaJson {
  const data = JSON.parse(readFileSync(`data/ideas/${file}`, 'utf8')) as { ideas: IdeaJson[] }
  const found = data.ideas.find((i) => i.id === id)
  if (!found) throw new Error(`no idea ${id}`)
  return found
}

test.setTimeout(120000)

test.describe('M2 acceptance: arrow navigation', () => {
  test('Left/Right/Home/End, edges are no-ops, read-only while viewing earlier, feedback follows the viewed move', async ({
    page,
  }) => {
    await page.goto('/?testBot=e5,Nf6#/explorer')
    await mv(page, 'e2', 'e4')
    await expect(page.getByTestId('move-2')).toHaveText('e5')
    await mv(page, 'b1', 'c3')
    await expect(page.getByTestId('move-4')).toHaveText('Nf6')

    await page.keyboard.press('ArrowRight') // at latest: no-op
    await expect(page.getByTestId('nav-next')).toBeDisabled()
    await expect(piece(page, 'f6')).toBeVisible()

    await page.keyboard.press('ArrowLeft')
    await expect(page.getByTestId('nav-next')).toBeEnabled()
    await expect(page.getByTestId('feedback-move')).toHaveText('2. Nc3')
    await expect(piece(page, 'f6')).toHaveCount(0)

    // read-only: a click move is rejected and the game is unchanged
    await mv(page, 'd2', 'd4')
    await expect(piece(page, 'd4')).toHaveCount(0)
    await expect(page.getByTestId('move-5')).toHaveCount(0)

    await page.keyboard.press('Home')
    await expect(page.getByTestId('jump-start')).toHaveAttribute('aria-current', 'step')
    await page.keyboard.press('ArrowLeft') // at start: no-op
    await expect(page.getByTestId('jump-start')).toHaveAttribute('aria-current', 'step')
    await page.keyboard.press('ArrowRight')
    await expect(page.getByTestId('move-1')).toHaveAttribute('aria-current', 'step')
    await page.keyboard.press('End')
    await expect(page.getByTestId('nav-next')).toBeDisabled()
    await expect(piece(page, 'f6')).toBeVisible()
  })

  test('a bot reply arriving while viewing an earlier position does not move the view', async ({ page }) => {
    await page.goto('/?testBot=e5,Nf6&testBotDelayMs=1500#/explorer')
    await mv(page, 'e2', 'e4')
    await page.keyboard.press('ArrowLeft') // navigation is allowed while the bot is thinking
    await expect(page.getByTestId('jump-start')).toHaveAttribute('aria-current', 'step')
    await expect(page.getByTestId('move-2')).toHaveText('e5', { timeout: 5000 })
    await expect(page.getByTestId('jump-start')).toHaveAttribute('aria-current', 'step')
    await expect(piece(page, 'e2')).toBeVisible()
    await expect(page.getByTestId('nav-next')).toBeEnabled()
    await page.screenshot({ path: `${SHOTS}/m2-arrow-navigation.png`, fullPage: true })
    await page.getByTestId('nav-last').click()
    await expect(piece(page, 'e5')).toBeVisible()
  })

  test('arrow keys are ignored while the ELO slider is focused', async ({ page }) => {
    await page.goto('/#/explorer')
    await mv(page, 'e2', 'e4')
    await expect(page.getByTestId('move-1')).toBeVisible()
    await openGear(page)
    const slider = page.getByTestId('elo-slider')
    const before = await slider.inputValue()
    await slider.focus()
    await page.keyboard.press('ArrowLeft')
    expect(await slider.inputValue()).not.toBe(before)
    await expect(page.getByTestId('nav-next')).toBeDisabled()
  })
})

/** Black vs the scripted Averbakh KID line used by e2e/plan-tag.spec.ts, up to (not including) move 6. */
async function playAverbakhToMove6(page: Page) {
  await page.goto('/?testBot=d4,c4,Nc3,e4,Be2,Bg5#/explorer')
  await clickMenu(page, 'new-game-black')
  const replies: Array<[string, string, string]> = [
    ['g8', 'f6', 'c4'],
    ['g7', 'g6', 'Nc3'],
    ['f8', 'g7', 'e4'],
    ['d7', 'd6', 'Be2'],
    ['e8', 'g8', 'Bg5'],
  ]
  let ply = 1
  await expect(page.getByTestId('move-1')).toHaveText('d4')
  for (const [from, to, reply] of replies) {
    await mv(page, from, to)
    ply += 2
    await expect(page.getByTestId(`move-${ply}`)).toHaveText(reply, { timeout: 15000 })
  }
}

test.describe('M2 acceptance: KID ideas', () => {
  test('Mar del Plata: the sourced kingside idea is shown in that structure and ...Nd7 is on plan', async ({ page }) => {
    const kingside = idea('kings-indian.json', 'kid-mar-del-plata-black-kingside')
    await page.goto('/?testBot=d4,c4,Nc3,e4,Nf3,Be2,O-O,d5,Ne1#/explorer')
    await clickMenu(page, 'new-game-black')
    await expect(page.getByTestId('move-1')).toHaveText('d4')
    // 1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.e4 d6 5.Nf3 O-O 6.Be2 e5 7.O-O Nc6 8.d5 Ne7 9.Ne1
    const blackMoves: Array<[string, string, string]> = [
      ['g8', 'f6', 'c4'],
      ['g7', 'g6', 'Nc3'],
      ['f8', 'g7', 'e4'],
      ['d7', 'd6', 'Nf3'],
      ['e8', 'g8', 'Be2'],
      ['e7', 'e5', 'O-O'],
      ['b8', 'c6', 'd5'],
      ['c6', 'e7', 'Ne1'],
    ]
    let ply = 1
    for (const [from, to, reply] of blackMoves) {
      await mv(page, from, to)
      ply += 2
      await expect(page.getByTestId(`move-${ply}`)).toHaveText(reply, { timeout: 15000 })
    }
    // Ideas panel (before moving) lists the sourced kingside plan with its sources.
    const entry = page.locator('[data-testid="idea"][data-idea-id="kid-mar-del-plata-black-kingside"]')
    await expect(entry).toBeVisible()
    await expect(entry).toContainText(kingside.plan)
    await expect(entry.getByTestId('idea-sources')).toContainText('CC BY-SA')

    // ...Nd7 is the plan move: the Idea line carries the cited text.
    await mv(page, 'f6', 'd7')
    // (a glossary tooltip for "pawn storm" is inlined in the text, so compare the plan's opening clause.)
    const planStart = kingside.plan.split(' starting a ')[0]
    await expect(page.getByTestId('feedback-idea')).toContainText(`Idea: On plan: ${planStart}`, { timeout: 20000 })
    await page.screenshot({ path: `${SHOTS}/m2-plan-aligned.png`, fullPage: true })
  })

  test('Averbakh 6...e5 (outside the engine top 3 and over 30 cp worse) shows "Against the plan" with the cited note', async ({
    page,
  }) => {
    const averbakh = idea('kings-indian.json', 'kid-averbakh-c5')
    const note = averbakh.offPlan.find((o) => o.san === 'e5')?.note
    expect(note).toBeTruthy()
    await playAverbakhToMove6(page)
    await mv(page, 'e7', 'e5')
    await expect(page.getByTestId('feedback-move')).toHaveText('6... e5', { timeout: 25000 }) // engine analysis can take over 5 s here
    await expect(page.getByTestId('feedback-idea')).toHaveText(`Idea: Against the plan: ${averbakh.plan} ${note}`, {
      timeout: 25000,
    })
    // No Vienna idea may leak into a King's Indian position.
    await expect(page.getByTestId('ideas-panel')).not.toContainText('Vienna')
    await expect(page.locator('[data-idea-id^="vienna-"]')).toHaveCount(0)
    await page.screenshot({ path: `${SHOTS}/m2-against-the-plan.png`, fullPage: true })
  })

  test('a move that is not off-plan (6...Nbd7) never gets the "Against the plan" wording', async ({ page }) => {
    await playAverbakhToMove6(page)
    await mv(page, 'b8', 'd7')
    await expect(page.getByTestId('feedback-move')).toHaveText('6... Nbd7')
    await expect(page.getByTestId('feedback-label')).toBeVisible({ timeout: 25000 })
    await expect(page.getByTestId('feedback-text')).not.toContainText('Against the plan')
  })
})

test.describe('M2 acceptance: Vienna, book deviation, line note, Ideas panel', () => {
  test('Vienna Gambit 3.f4 shows its sourced attacking idea', async ({ page }) => {
    const vienna = idea('vienna.json', 'vienna-gambit-nc6-f4')
    await page.goto('/?testBot=e5,Nc6#/explorer')
    await mv(page, 'e2', 'e4')
    await expect(page.getByTestId('move-2')).toHaveText('e5')
    await mv(page, 'b1', 'c3')
    await expect(page.getByTestId('move-4')).toHaveText('Nc6')
    await expect(page.getByTestId('ideas-panel').locator('[data-idea-id="vienna-gambit-nc6-f4"]')).toBeVisible()
    await mv(page, 'f2', 'f4')
    await expect(page.getByTestId('feedback-idea')).toHaveText(`Idea: On plan: ${vienna.plan}`, { timeout: 15000 })
  })

  test('book deviation names the theory move with its masters frequency, not called a mistake by that alone', async ({
    page,
  }) => {
    await page.goto('/?testBot=e5,Nf6#/explorer')
    await mv(page, 'e2', 'e4')
    await expect(page.getByTestId('move-2')).toHaveText('e5')
    await mv(page, 'b1', 'c3')
    await expect(page.getByTestId('move-4')).toHaveText('Nf6')
    await mv(page, 'h2', 'h4')
    await expect(page.getByTestId('feedback-move')).toHaveText('3. h4')
    await expect(page.getByTestId('feedback-text')).toContainText(
      'Theory continues g3 (played in 34.6% of Lichess masters games); you played h4.',
      { timeout: 10000 },
    )
    await page.screenshot({ path: `${SHOTS}/m2-book-deviation.png`, fullPage: true })
  })

  test('line note and Ideas panel follow the position, with sources and licence', async ({ page }) => {
    await page.goto('/?testBot=e5,Nf6#/explorer')
    await expect(page.getByTestId('line-note')).toHaveCount(0)
    await mv(page, 'e2', 'e4')
    await expect(page.getByTestId('move-2')).toHaveText('e5')
    await expect(page.getByTestId('line-note-text')).toContainText('2.Nc3')
    await expect(page.getByTestId('line-note-sources')).toContainText('CC BY-SA') // collapsed footnote since T-312; text is still present
    await page.screenshot({ path: `${SHOTS}/m2-line-note.png`, fullPage: true })

    await mv(page, 'b1', 'c3')
    await expect(page.getByTestId('move-4')).toHaveText('Nf6')
    const n = await page.getByTestId('idea').count()
    expect(n).toBeGreaterThanOrEqual(1)
    expect(n).toBeLessThanOrEqual(3)
    await expect(page.getByTestId('idea-sources').first()).toContainText('Licence:')
    await page.screenshot({ path: `${SHOTS}/m2-ideas-panel.png`, fullPage: true })
  })
})
