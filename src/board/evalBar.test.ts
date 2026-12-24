import { describe, expect, it } from 'vitest'
import { BAR_MAX, BAR_MIN, evalAria, evalLabel, leader, whiteShare } from './evalBar'

describe('whiteShare', () => {
  it('0 cp is exactly 50', () => {
    expect(whiteShare({ cp: 0 })).toBe(50)
  })
  it('small scores move a little', () => {
    expect(whiteShare({ cp: 30 })).toBeGreaterThan(50)
    expect(whiteShare({ cp: 30 })).toBeLessThan(55)
    expect(whiteShare({ cp: -30 })).toBeLessThan(50)
    expect(whiteShare({ cp: -30 })).toBeGreaterThan(45)
  })
  it('large scores approach the clamp', () => {
    expect(whiteShare({ cp: 600 })).toBeGreaterThan(90)
    expect(whiteShare({ cp: -600 })).toBeLessThan(10)
  })
  it('clamps cp scores to 5..95', () => {
    expect(whiteShare({ cp: 100000 })).toBeLessThanOrEqual(BAR_MAX)
    expect(whiteShare({ cp: -100000 })).toBeGreaterThanOrEqual(BAR_MIN)
    expect(whiteShare({ cp: 100000 })).toBeCloseTo(95, 5)
    expect(whiteShare({ cp: -100000 })).toBeCloseTo(5, 5)
  })
  it('is monotonic', () => {
    let prev = -1
    for (let cp = -2000; cp <= 2000; cp += 25) {
      const v = whiteShare({ cp })
      expect(v).toBeGreaterThanOrEqual(prev)
      prev = v
    }
    expect(whiteShare({ cp: 100 })).toBeGreaterThan(whiteShare({ cp: 50 }))
  })
  it('mate for White is 100, mate for Black is 0, beyond any cp score', () => {
    expect(whiteShare({ mate: 3 })).toBe(100)
    expect(whiteShare({ mate: 1 })).toBe(100)
    expect(whiteShare({ mate: -2 })).toBe(0)
    expect(whiteShare({ mate: 3 })).toBeGreaterThan(whiteShare({ cp: 10000 }))
    expect(whiteShare({ mate: -3 })).toBeLessThan(whiteShare({ cp: -10000 }))
  })
  it('checkmate already on the board', () => {
    expect(whiteShare({ mated: 'b' })).toBe(100)
    expect(whiteShare({ mated: 'w' })).toBe(0)
  })
  it('is symmetric: f(-x) = 100 - f(x)', () => {
    for (const cp of [0, 1, 17, 30, 120, 250, 800, 5000]) {
      expect(whiteShare({ cp: -cp })).toBeCloseTo(100 - whiteShare({ cp }), 9)
    }
    expect(whiteShare({ mate: -4 })).toBe(100 - whiteShare({ mate: 4 }))
  })
})

describe('evalLabel', () => {
  it('formats centipawns with one decimal and a sign', () => {
    expect(evalLabel({ cp: 30 })).toBe('+0.3')
    expect(evalLabel({ cp: -120 })).toBe('-1.2')
    expect(evalLabel({ cp: 0 })).toBe('0.0')
    expect(evalLabel({ cp: 4 })).toBe('0.0')
    expect(evalLabel({ cp: -4 })).toBe('0.0')
    expect(evalLabel({ cp: -5 })).toBe('0.0')
    expect(evalLabel({ cp: 1234 })).toBe('+12.3')
  })
  it('formats mates', () => {
    expect(evalLabel({ mate: 3 })).toBe('M3')
    expect(evalLabel({ mate: -2 })).toBe('-M2')
    expect(evalLabel({ mated: 'b' })).toBe('1-0')
    expect(evalLabel({ mated: 'w' })).toBe('0-1')
  })
})

describe('leader and aria text', () => {
  it('names who is better', () => {
    expect(leader({ cp: 30 })).toBe('w')
    expect(leader({ cp: -30 })).toBe('b')
    expect(leader({ cp: 0 })).toBeNull()
    expect(leader({ mate: -1 })).toBe('b')
  })
  it('describes the value', () => {
    expect(evalAria({ cp: 30 })).toBe('Evaluation +0.3, White better')
    expect(evalAria({ cp: -120 })).toBe('Evaluation -1.2, Black better')
    expect(evalAria({ cp: 0 })).toBe('Evaluation 0.0, equal')
    expect(evalAria({ mate: 3 })).toBe('Evaluation M3, White mates in 3')
    expect(evalAria({ mate: -2 })).toBe('Evaluation -M2, Black mates in 2')
    expect(evalAria({ mated: 'b' })).toBe('Checkmate, White wins')
    expect(evalAria(null)).toBe('Evaluation not available')
  })
})
