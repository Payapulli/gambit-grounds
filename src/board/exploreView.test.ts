import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Game } from '../chess/game'
import { exploreRows, exploreSource, exploreView, uciToMove } from './exploreView'
import { lookupTheory } from '../openings/explorer'

type FileMove = { uci: string; san: string; white: number; draws: number; black: number }
const snap = JSON.parse(readFileSync('data/raw/explorer/masters-vienna.json', 'utf8'))
const source = JSON.parse(readFileSync('data/raw/explorer/SOURCE.json', 'utf8'))
const node = snap.nodes.find((n: { play: string[] }) => n.play.join(' ') === 'e2e4 e7e5 b1c3')

function fen(moves: string[]): string {
  const g = new Game()
  for (const m of moves) g.move(m)
  return g.fen()
}

describe('exploreRows on the node after 1.e4 e5 2.Nc3 (numbers from the snapshot file)', () => {
  const rows = exploreView(fen(['e4', 'e5', 'Nc3'])).rows
  const expected = (node.moves as FileMove[])
    .map((m) => ({ ...m, games: m.white + m.draws + m.black }))
    .sort((a, b) => b.games - a.games)

  it('lists every snapshot move, sorted by game count', () => {
    expect(rows.map((r) => r.uci)).toEqual(expected.map((m) => m.uci))
    for (let i = 1; i < rows.length; i++) expect(rows[i - 1].games).toBeGreaterThanOrEqual(rows[i].games)
  })

  it('games and share (move games / node total) match the file', () => {
    rows.forEach((r, i) => {
      expect(r.games).toBe(expected[i].games)
      expect(r.percentText).toBe(`${(Math.round((expected[i].games / node.total) * 1000) / 10).toFixed(1)}%`)
      expect(r.whitePct + r.drawPct + r.blackPct).toBe(100)
      expect(r.whitePct).toBe(Math.round((expected[i].white / expected[i].games) * 100))
    })
  })

  it('unknown position has no rows; source line shows the SOURCE.json date', () => {
    expect(exploreView(fen(['a3'])).rows).toEqual([])
    expect(exploreRows(lookupTheory('nonsense'))).toEqual([])
    expect(exploreSource()).toContain(source.fetched)
    expect(exploreSource()).toContain('Lichess masters')
  })

  it('maps castling and promotions to board moves', () => {
    // White can castle short here (king e1, rook h1, f1/g1 empty).
    const castleReady = 'rnbqk2r/pppp1ppp/5n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4'
    expect(uciToMove(castleReady, 'e1h1')).toEqual({ from: 'e1', to: 'g1' })
    // T-420: a rook on e1 moving to h1 is not castling.
    expect(uciToMove('6k1/8/8/8/8/8/8/K3R3 w - - 0 1', 'e1h1')).toEqual({ from: 'e1', to: 'h1' })
    expect(uciToMove('1k6/P7/8/8/8/8/8/K7 w - - 0 1', 'a7a8q')).toEqual({ from: 'a7', to: 'a8', promotion: 'q' })
  })
})
