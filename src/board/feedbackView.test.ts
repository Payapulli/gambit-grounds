import { describe, expect, it } from 'vitest'
import { LABEL_META, moveName } from './feedbackView'

describe('feedback view helpers', () => {
  it('every label has a word, a symbol and its own colour class', () => {
    expect(Object.values(LABEL_META).map((m) => m.name)).toEqual(['Book', 'Good', 'Inaccuracy', 'Mistake', 'Blunder'])
    const classes = Object.values(LABEL_META).map((m) => m.className)
    expect(new Set(classes).size).toBe(5)
    for (const m of Object.values(LABEL_META)) expect(m.symbol.length).toBeGreaterThan(0)
  })

  it('names moves with the move number', () => {
    expect(moveName(1, 'e4')).toBe('1. e4')
    expect(moveName(2, 'e5')).toBe('1... e5')
    expect(moveName(5, 'Nf3')).toBe('3. Nf3')
  })
})
