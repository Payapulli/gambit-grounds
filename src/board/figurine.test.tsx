import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Figurine, FigurineText, sanParts } from './figurine'

const pieces = (san: string) => sanParts(san).filter((p) => p.kind === 'piece').map((p) => (p as { letter: string }).letter)
const plain = (san: string) => sanParts(san).filter((p) => p.kind === 'text').map((p) => (p as { text: string }).text).join('')

describe('sanParts', () => {
  it('keeps pawn moves plain', () => {
    expect(pieces('e4')).toEqual([])
    expect(plain('e4')).toBe('e4')
  })
  it.each(['K', 'Q', 'R', 'B', 'N'])('turns %s into an icon', (l) => {
    expect(pieces(`${l}f3`)).toEqual([l])
    expect(plain(`${l}f3`)).toBe('f3')
  })
  it('handles captures, checks and mates', () => {
    expect(pieces('Bxe5+')).toEqual(['B'])
    expect(plain('Bxe5+')).toBe('xe5+')
    expect(plain('Qh5#')).toBe('h5#')
    expect(plain('exd5')).toBe('exd5')
  })
  it('keeps castling plain', () => {
    expect(pieces('O-O')).toEqual([])
    expect(pieces('O-O-O+')).toEqual([])
  })
  it('turns the promotion piece into an icon', () => {
    expect(pieces('e8=Q')).toEqual(['Q'])
    expect(plain('e8=Q')).toBe('e8=')
    expect(pieces('exd8=N+')).toEqual(['N'])
  })
  it('does not treat file b as a bishop', () => {
    expect(pieces('bxc3')).toEqual([])
  })
})

describe('Figurine markup', () => {
  it('carries data-san and a hidden letter with an aria-hidden glyph', () => {
    const html = renderToStaticMarkup(<Figurine san="Nf3" />)
    expect(html).toContain('data-san="Nf3"')
    expect(html).toContain('aria-hidden="true"')
    expect(html).toContain('<span class="visually-hidden">N</span>')
    expect(html).toContain('data-piece="N"')
    expect(html.replace(/<[^>]+>/g, '')).toBe('N' + 'f3')
  })
  it('renders promotion with an icon for each piece letter', () => {
    const html = renderToStaticMarkup(<Figurine san="Nxe8=Q#" />)
    expect(html.match(/class="fig"/g)).toHaveLength(2)
  })
  it('FigurineText handles a numbered line', () => {
    const html = renderToStaticMarkup(<FigurineText text="1. e4 e5 2. Nf3" />)
    expect(html).toContain('data-san="Nf3"')
    expect(html).not.toContain('data-san="e4"')
    expect(html.replace(/<[^>]+>/g, '')).toContain('1. e4 e5 2. ')
  })
})
