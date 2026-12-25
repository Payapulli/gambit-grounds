/**
 * T-301: SAN text with piece icons. K, Q, R, B, N (leading, or after "=" in a promotion) become an
 * icon; pawn moves, captures, checks, mates and castling stay plain text. Each icon keeps its letter
 * as visually hidden text, so the move still reads (and is queried) as SAN. The glyphs are Unicode
 * chess symbols rendered by the system font (no third-party image assets).
 */
import type { ReactNode } from 'react'

export type SanPart = { kind: 'text'; text: string } | { kind: 'piece'; letter: 'K' | 'Q' | 'R' | 'B' | 'N' }

const PIECE = /[KQRBN]/

/** Split one SAN token into plain text and piece parts. */
export function sanParts(san: string): SanPart[] {
  const parts: SanPart[] = []
  let text = ''
  const flush = () => {
    if (text) parts.push({ kind: 'text', text })
    text = ''
  }
  for (let i = 0; i < san.length; i++) {
    const ch = san[i]
    const isPiece = PIECE.test(ch) && (i === 0 || san[i - 1] === '=')
    if (isPiece) {
      flush()
      parts.push({ kind: 'piece', letter: ch as 'K' | 'Q' | 'R' | 'B' | 'N' })
    } else text += ch
  }
  flush()
  return parts
}

export function Figurine({ san }: { san: string }): ReactNode {
  return (
    <span className="san" data-san={san}>
      {sanParts(san).map((p, i) =>
        p.kind === 'text' ? (
          p.text
        ) : (
          <span key={i} className="fig" data-piece={p.letter}>
            <span className="fig-glyph" aria-hidden="true" />
            <span className="visually-hidden">{p.letter}</span>
          </span>
        ),
      )}
    </span>
  )
}

/** Free text such as "1. e4 e5 2. Nf3": whitespace-separated tokens that start with a piece letter get icons. */
export function FigurineText({ text }: { text: string }): ReactNode {
  return (
    <>
      {text.split(/(\s+)/).map((tok, i) =>
        /^[KQRBN]/.test(tok) || tok.includes('=') ? <Figurine key={i} san={tok} /> : tok,
      )}
    </>
  )
}
