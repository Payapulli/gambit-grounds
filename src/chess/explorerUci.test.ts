import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { scopeUci } from '../coach/notes/scope'
import { explorerUciToStandard, pieceOnFenSquare } from './explorerUci'

/** Test positions only (hand-built, checked legal with chess.js below). */
const ROOK_E1 = '6k1/8/8/8/8/8/8/K3R3 w - - 0 1' // white rook on e1, h1 empty: e1h1 is a rook move
const ROOK_E8 = 'r3r3/8/8/8/8/8/6k1/K7 b - - 0 1' // black rooks a8 and e8, king g2: e8h8 is a rook move
const CASTLE_BOTH = 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1'

describe('explorerUciToStandard (T-420)', () => {
  it('translates king-takes-rook castling only for a king on its start square', () => {
    expect(explorerUciToStandard(CASTLE_BOTH, 'e1h1')).toBe('e1g1')
    expect(explorerUciToStandard(CASTLE_BOTH, 'e1a1')).toBe('e1c1')
    const black = CASTLE_BOTH.replace(' w ', ' b ')
    expect(explorerUciToStandard(black, 'e8h8')).toBe('e8g8')
    expect(explorerUciToStandard(black, 'e8a8')).toBe('e8c8')
    for (const [fen, uci] of [[CASTLE_BOTH, 'e1g1'], [black, 'e8c8']]) {
      expect(() => new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4) })).not.toThrow()
    }
  })

  it('does not translate e1h1 when a rook (not the king) stands on e1, and the rook move is legal', () => {
    expect(explorerUciToStandard(ROOK_E1, 'e1h1')).toBe('e1h1')
    const m = new Chess(ROOK_E1).move({ from: 'e1', to: 'h1' })
    expect(m.piece).toBe('r')
    expect(explorerUciToStandard(ROOK_E8, 'e8h8')).toBe('e8h8')
    expect(new Chess(ROOK_E8).move({ from: 'e8', to: 'h8' }).piece).toBe('r')
  })

  it('accepts anything with fen() (a chess.js instance) and leaves other moves alone', () => {
    expect(explorerUciToStandard(new Chess(CASTLE_BOTH), 'e1h1')).toBe('e1g1')
    expect(explorerUciToStandard(new Chess(ROOK_E1), 'e1h1')).toBe('e1h1')
    expect(explorerUciToStandard(CASTLE_BOTH, 'e2e4')).toBe('e2e4')
    expect(explorerUciToStandard('not a fen', 'a7a8q')).toBe('a7a8q')
  })

  it('the inlined copy in coach/notes/scope.ts (scopeUci) agrees', () => {
    const black = CASTLE_BOTH.replace(' w ', ' b ')
    for (const fen of [CASTLE_BOTH, black, ROOK_E1, ROOK_E8]) {
      for (const raw of ['e1h1', 'e1a1', 'e8h8', 'e8a8', 'e2e4']) {
        expect(scopeUci(new Chess(fen), raw), `${fen} ${raw}`).toBe(explorerUciToStandard(fen, raw))
      }
    }
    expect(scopeUci(new Chess(ROOK_E1), 'e1h1')).toBe('e1h1')
    expect(scopeUci(new Chess(CASTLE_BOTH), 'e1h1')).toBe('e1g1')
  })

  it('reads FEN squares', () => {
    expect(pieceOnFenSquare(CASTLE_BOTH, 'e1')).toBe('K')
    expect(pieceOnFenSquare(CASTLE_BOTH, 'h8')).toBe('r')
    expect(pieceOnFenSquare(CASTLE_BOTH, 'e4')).toBeNull()
    expect(pieceOnFenSquare(ROOK_E1, 'e1')).toBe('R')
    expect(pieceOnFenSquare(ROOK_E1, 'h1')).toBeNull()
  })
})
