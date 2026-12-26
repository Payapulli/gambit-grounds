import { describe, expect, it } from 'vitest'
import { MAX_LINE_PLIES, parseExplorerLink, parseRoute } from './route'

describe('parseExplorerLink (T-506)', () => {
  it('parses a line with a side', () => {
    expect(parseExplorerLink('#/explorer?line=e4,e5,Nc3,Nf6&side=white')).toEqual({ kind: 'line', sans: ['e4', 'e5', 'Nc3', 'Nf6'], side: 'w' })
    expect(parseExplorerLink('#/explorer?side=black&line=e4,c5')).toEqual({ kind: 'line', sans: ['e4', 'c5'], side: 'b' })
  })
  it('side is optional, and encoded commas and castling work', () => {
    expect(parseExplorerLink('#/explorer?line=e4%2Ce5%2CNf3')).toEqual({ kind: 'line', sans: ['e4', 'e5', 'Nf3'], side: null })
    expect(parseExplorerLink('#/explorer?line=O-O,exd5,e8=Q%2B')).toMatchObject({ kind: 'line', sans: ['O-O', 'exd5', 'e8=Q+'] })
  })
  it('plain routes and other screens are not links', () => {
    expect(parseExplorerLink('')).toEqual({ kind: 'none' })
    expect(parseExplorerLink('#/explorer')).toEqual({ kind: 'none' })
    expect(parseExplorerLink('#/explorer?other=1')).toEqual({ kind: 'none' })
    expect(parseExplorerLink('#/daily?line=e4,e5')).toEqual({ kind: 'none' })
  })
  it('malformed links are invalid', () => {
    for (const h of [
      '#/explorer?line=',
      '#/explorer?side=white',
      '#/explorer?line=e4,,e5',
      '#/explorer?line=e4,e5&side=green',
      '#/explorer?line=e4,<script>',
      '#/explorer?line=e4%20e5',
      `#/explorer?line=${Array(MAX_LINE_PLIES + 1).fill('Nf3').join(',')}`,
    ]) {
      expect(parseExplorerLink(h), h).toEqual({ kind: 'invalid' })
    }
  })
  it('the Explorer route ignores the query', () => {
    expect(parseRoute('', '#/explorer?line=e4,e5')).toBe('explorer')
    expect(parseRoute('', '#/repertoire?line=e4')).toBe('repertoire')
  })
})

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
