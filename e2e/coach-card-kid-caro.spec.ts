import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { clickMenu } from './menu'

/* Coach section for KID and Caro-Kann moves (T-426); you play Black, bot (White) scripted via ?testBot. Text comes from data/coach/notes. */
interface Note {
  positionKey: string
  move: string
  why: string
}
const notes = (id: string) => (JSON.parse(readFileSync(`data/coach/notes/${id}.json`, 'utf8')) as { notes: Note[] }).notes
const sq = (page: Page, s: string) => page.getByTestId(`square-${s}`)
async function mv(page: Page, from: string, to: string) {
  await sq(page, from).click()
  await sq(page, to).click()
}
test.setTimeout(60000)

test('a KID note (3...Bg7) shows in the Coach section', async ({ page }) => {
  const note = notes('kid').find((n) => n.positionKey === 'rnbqkb1r/pppppp1p/5np1/8/2PP4/2N5/PP2PPPP/R1BQKBNR b KQkq -' && n.move === 'Bg7')!
  await page.goto('/?testBot=d4,c4,Nc3#/explorer')
  await clickMenu(page, 'new-game-black')
  await expect(page.getByTestId('move-1')).toHaveText('d4')
  await mv(page, 'g8', 'f6')
  await expect(page.getByTestId('move-3')).toHaveText('c4')
  await mv(page, 'g7', 'g6')
  await expect(page.getByTestId('move-5')).toHaveText('Nc3')
  await mv(page, 'f8', 'g7')
  const card = page.getByTestId('coach-card')
  await expect(card).toBeVisible({ timeout: 15000 })
  await expect(card).toHaveAttribute('data-kind', 'note')
  await expect(page.getByTestId('coach-why')).toContainText(note.why)
})

test('a Caro-Kann note (3...Bf5) shows in the Coach section', async ({ page }) => {
  const note = notes('caro-kann').find((n) => n.positionKey === 'rnbqkbnr/pp2pppp/2p5/3pP3/3P4/8/PPP2PPP/RNBQKBNR b KQkq -' && n.move === 'Bf5')!
  await page.goto('/?testBot=e4,d4,e5#/explorer')
  await clickMenu(page, 'new-game-black')
  await expect(page.getByTestId('move-1')).toHaveText('e4')
  await mv(page, 'c7', 'c6')
  await expect(page.getByTestId('move-3')).toHaveText('d4')
  await mv(page, 'd7', 'd5')
  await expect(page.getByTestId('move-5')).toHaveText('e5')
  await mv(page, 'c8', 'f5')
  const card = page.getByTestId('coach-card')
  await expect(card).toBeVisible({ timeout: 15000 })
  await expect(card).toHaveAttribute('data-kind', 'note')
  await expect(page.getByTestId('coach-why')).toContainText(note.why)
})
