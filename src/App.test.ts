import { describe, expect, it } from 'vitest'
import { APP_NAME } from './App'

describe('App', () => {
  it('has the product name', () => {
    expect(APP_NAME).toBe('Gambit Grounds')
  })
})
