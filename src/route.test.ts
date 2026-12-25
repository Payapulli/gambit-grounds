import { describe, expect, it } from 'vitest'
import { parseRoute } from './route'

describe('parseRoute', () => {
  it('defaults to the Daily Lines home', () => {
    expect(parseRoute('', '')).toBe('daily')
    expect(parseRoute('?testBot=e5', '#/nonsense')).toBe('daily')
  })
  it('reads the hash', () => {
    expect(parseRoute('', '#/repertoire')).toBe('repertoire')
    expect(parseRoute('?testBot=e5', '#/explorer')).toBe('explorer')
    expect(parseRoute('', '#/settings')).toBe('settings')
  })
  it('keeps the legacy query URLs working, the hash winning', () => {
    expect(parseRoute('?daily', '')).toBe('daily')
    expect(parseRoute('?repertoire', '')).toBe('repertoire')
    expect(parseRoute('?daily', '#/explorer')).toBe('explorer')
  })
})
