import { describe, expect, it } from 'vitest'
import { winningChances } from './classify'
import { drillEvalText, lossForMoverCp, winChancePct, type DrillEvals } from './drillEvals'

const label = (san: string) => `3.${san}`

describe('drill result card evals (T-607)', () => {
  it('win chance = Lichess formula 50 + 50 * winningChances(cp) from the side asked, rounded; mates are 100 / 0', () => {
    expect(winChancePct({ cp: 0 }, 'w')).toBe(50)
    expect(winChancePct({ cp: 30 }, 'w')).toBe(Math.round(50 + 50 * winningChances(30)))
    expect(winChancePct({ cp: 30 }, 'w')).toBe(53)
    expect(winChancePct({ cp: -70 }, 'w')).toBe(44)
    expect(winChancePct({ cp: -70 }, 'b')).toBe(56)
    expect(winChancePct({ mate: 3 }, 'w')).toBe(100)
    expect(winChancePct({ mate: 3 }, 'b')).toBe(0)
    expect(winChancePct({ mated: 'b' }, 'w')).toBe(100)
    expect(winChancePct({ mated: 'b' }, 'b')).toBe(0)
  })

  it('loss for the mover in centipawns (best minus yours, mover view); null with a mate score', () => {
    expect(lossForMoverCp({ mover: 'w', best: { cp: 30 }, played: { cp: -70 }, bestSan: 'Bc4' })).toBe(100)
    expect(lossForMoverCp({ mover: 'b', best: { cp: -30 }, played: { cp: 70 }, bestSan: 'Nc6' })).toBe(100)
    expect(lossForMoverCp({ mover: 'w', best: { mate: 2 }, played: { cp: 70 }, bestSan: 'Qh5' })).toBeNull()
  })

  it('card text: both evals in pawns (White view) with the win chance for you, and the difference', () => {
    const ev: DrillEvals = { mover: 'w', best: { cp: 30 }, played: { cp: -70 }, bestSan: 'Bc4' }
    const t = drillEvalText(ev, 'a3', label)
    expect(t.played).toBe('Your move 3.a3: -0.7 (win chance for you 44%)')
    expect(t.best).toBe("Engine's best move 3.Bc4: +0.3 (win chance for you 53%)")
    expect(t.difference).toBe('Your move is 1.0 pawns below the best move for you.')
    expect(t.scale).toBe("Evaluations in pawns from White's view (+ = White better), Stockfish in your browser.")
  })

  it('same eval: no loss claimed; a better score than the best line is not called worse', () => {
    expect(drillEvalText({ mover: 'w', best: { cp: 20 }, played: { cp: 20 }, bestSan: 'Nf3' }, 'Nf3', label).difference).toBe(
      'Your move scores the same as the best move.',
    )
    expect(drillEvalText({ mover: 'w', best: { cp: 20 }, played: { cp: 26 }, bestSan: 'Nf3' }, 'f4', label).difference).toBe(
      'Your move scores the same as the best move.',
    )
  })

  it('mate scores and an unknown best move are shown as they are, with no pawn difference', () => {
    const t = drillEvalText({ mover: 'b', best: { cp: -20 }, played: { mate: 2 }, bestSan: null }, 'f6', label)
    expect(t.played).toBe('Your move 3.f6: M2 (win chance for you 0%)')
    expect(t.best).toBe('Best line before your move: -0.2 (win chance for you 52%)')
    expect(t.difference).toBeNull()
  })
})
