import { describe, expect, it } from 'vitest'
import { RESULT_META, resultName } from './resultMeta'

describe('drill result names (T-607)', () => {
  it('an inaccuracy that is playable reads "Playable, a little worse"; other names are unchanged', () => {
    expect(resultName('playable', 'inaccuracy')).toBe('Playable, a little worse')
    expect(resultName('playable', 'good')).toBe(RESULT_META.playable.name)
    expect(resultName('playable', 'book')).toBe('Playable, not your line')
    expect(resultName('playable', null)).toBe('Playable, not your line')
    expect(resultName('mistake', 'mistake')).toBe('Mistake')
    expect(resultName('mistake', 'blunder')).toBe('Mistake')
    expect(resultName('correct', 'inaccuracy')).toBe('Correct')
  })
})
