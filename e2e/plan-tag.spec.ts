import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { clickMenu } from './menu'

/*
 * Plan tag in the feedback card's Idea slot (T-212). Bot replies are scripted
 * with ?testBot=...; feedback comes from the book data or the real Stockfish
 * worker. The expected idea text is read from data/ideas (cited sources),
 * never written here.
 */
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)

async function mv(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}

interface IdeaJson {
  id: string
  plan: string
}
function plan(file: string, id: string): string {
  const data = JSON.parse(readFileSync(`data/ideas/${file}`, 'utf8')) as { ideas: IdeaJson[] }
  const idea = data.ideas.find((i) => i.id === id)
  if (!idea) throw new Error(`no idea ${id}`)
  return idea.plan
}

test.setTimeout(90000)

test('Vienna Gambit 3.f4: the Idea slot shows the sourced attacking idea (on plan)', async ({ page }) => {
  await page.goto('/?testBot=e5,Nc6#/explorer')
  await mv(page, 'e2', 'e4')
  await expect(page.getByTestId('move-2')).toHaveText('e5')
  await mv(page, 'b1', 'c3')
  await expect(page.getByTestId('move-4')).toHaveText('Nc6')
  // 2.Nc3: no idea matches the position before it, so there is no Idea line.
  await expect(page.getByTestId('feedback-idea')).toHaveCount(0)
  await mv(page, 'f2', 'f4')
  const idea = page.getByTestId('feedback-idea')
  await expect(idea).toHaveText(`Idea: On plan: ${plan('vienna.json', 'vienna-gambit-nc6-f4')}`, { timeout: 10000 })
})

test("King's Indian Averbakh 6...c5 (playing Black): the Idea slot shows the sourced idea (on plan)", async ({ page }) => {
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
  await mv(page, 'c7', 'c5')
  await expect(page.getByTestId('feedback-move')).toHaveText('6... c5')
  const idea = page.getByTestId('feedback-idea')
  await expect(idea).toHaveText(`Idea: On plan: ${plan('kings-indian.json', 'kid-averbakh-c5')}`, { timeout: 20000 })
  await page.screenshot({ path: 'docs/screenshots/m2-plan-aligned.png', fullPage: true })
})
