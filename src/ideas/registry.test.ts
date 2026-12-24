import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { checkDetectorRef, DETECTORS, isKnownDetector, runDetector } from './registry'

/**
 * Positions are reached by playing legal moves with chess.js from the initial
 * position (no hand-typed FENs). They are test positions for board facts only;
 * nothing here claims anything about opening theory.
 */
function after(...sans: string[]): string {
  const g = new Chess()
  for (const s of sans) g.move(s)
  return g.fen()
}

const ITALIAN = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']

describe('registry', () => {
  it('has the documented detectors', () => {
    expect(Object.keys(DETECTORS).sort()).toEqual(['all-of', 'can-castle', 'castled', 'half-open-file', 'pawn-structure', 'piece-on', 'side-to-move'])
    expect(isKnownDetector('castled')).toBe(true)
    expect(isKnownDetector('toString')).toBe(false)
    expect(isKnownDetector('no-such')).toBe(false)
  })
})

describe('castled', () => {
  it('fires for White king-side after O-O, not for Black', () => {
    const fen = after(...ITALIAN, 'O-O')
    expect(runDetector({ id: 'castled', params: { color: 'white', wing: 'king' } }, fen)).toBe(true)
    expect(runDetector({ id: 'castled', params: { color: 'white', wing: 'queen' } }, fen)).toBe(false)
    expect(runDetector({ id: 'castled', params: { color: 'black', wing: 'king' } }, fen)).toBe(false)
  })
  it('fires for Black king-side after ...O-O', () => {
    const fen = after(...ITALIAN, 'O-O', 'Nf6', 'd3', 'O-O')
    expect(runDetector({ id: 'castled', params: { color: 'black', wing: 'king' } }, fen)).toBe(true)
  })
  it('fires for White queen-side after O-O-O', () => {
    const fen = after('d4', 'd5', 'Nc3', 'Nc6', 'Bf4', 'Bf5', 'Qd2', 'Qd7', 'O-O-O')
    expect(runDetector({ id: 'castled', params: { color: 'white', wing: 'queen' } }, fen)).toBe(true)
    expect(runDetector({ id: 'castled', params: { color: 'white', wing: 'king' } }, fen)).toBe(false)
  })
  it('does not fire once the rook has left f1', () => {
    const fen = after(...ITALIAN, 'O-O', 'Nf6', 'Re1')
    expect(runDetector({ id: 'castled', params: { color: 'white', wing: 'king' } }, fen)).toBe(false)
  })
  it('does not fire in the initial position', () => {
    expect(runDetector({ id: 'castled', params: { color: 'white', wing: 'king' } }, after())).toBe(false)
  })
})

describe('can-castle', () => {
  it('fires when it is that side to move and castling is legal', () => {
    expect(runDetector({ id: 'can-castle', params: { color: 'white', wing: 'king' } }, after(...ITALIAN))).toBe(true)
    expect(runDetector({ id: 'can-castle', params: { color: 'black', wing: 'king' } }, after(...ITALIAN, 'd3', 'Nf6', 'c3'))).toBe(true)
  })
  it('does not fire when pieces are in the way, it is the other side to move, or the king has castled', () => {
    expect(runDetector({ id: 'can-castle', params: { color: 'white', wing: 'king' } }, after())).toBe(false)
    expect(runDetector({ id: 'can-castle', params: { color: 'white', wing: 'queen' } }, after(...ITALIAN))).toBe(false)
    expect(runDetector({ id: 'can-castle', params: { color: 'white', wing: 'king' } }, after(...ITALIAN, 'd3'))).toBe(false)
    expect(runDetector({ id: 'can-castle', params: { color: 'white', wing: 'king' } }, after(...ITALIAN, 'O-O', 'Nf6'))).toBe(false)
  })
})

describe('pawn-structure', () => {
  it('checks present and absent squares for one colour', () => {
    const start = after()
    const e4 = after('e4')
    expect(runDetector({ id: 'pawn-structure', params: { color: 'white', present: ['d2', 'e2'] } }, start)).toBe(true)
    expect(runDetector({ id: 'pawn-structure', params: { color: 'white', present: ['e2'] } }, e4)).toBe(false)
    expect(runDetector({ id: 'pawn-structure', params: { color: 'white', present: ['e4'], absent: ['e2'] } }, e4)).toBe(true)
    expect(runDetector({ id: 'pawn-structure', params: { color: 'black', present: ['e4'] } }, e4)).toBe(false)
    expect(runDetector({ id: 'pawn-structure', params: { color: 'black', absent: ['d7'] } }, after('e4', 'd5'))).toBe(true)
    expect(runDetector({ id: 'pawn-structure', params: { color: 'black', absent: ['d7'] } }, e4)).toBe(false)
  })
})

describe('half-open-file', () => {
  const open = after('e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4')
  it('fires when the side has no pawn on the file and the opponent has one', () => {
    expect(runDetector({ id: 'half-open-file', params: { color: 'white', file: 'd' } }, open)).toBe(true)
    expect(runDetector({ id: 'half-open-file', params: { color: 'black', file: 'c' } }, open)).toBe(true)
  })
  it('does not fire when the side still has a pawn there or the file is fully open', () => {
    expect(runDetector({ id: 'half-open-file', params: { color: 'white', file: 'e' } }, open)).toBe(false)
    expect(runDetector({ id: 'half-open-file', params: { color: 'black', file: 'd' } }, open)).toBe(false)
    const dOpen = after('d4', 'e5', 'dxe5', 'd6', 'exd6', 'Bxd6')
    expect(runDetector({ id: 'half-open-file', params: { color: 'white', file: 'd' } }, dOpen)).toBe(false)
    expect(runDetector({ id: 'half-open-file', params: { color: 'black', file: 'd' } }, dOpen)).toBe(false)
    expect(runDetector({ id: 'half-open-file', params: { color: 'black', file: 'e' } }, dOpen)).toBe(true)
  })
})

describe('side-to-move', () => {
  it('fires for the side to move', () => {
    expect(runDetector({ id: 'side-to-move', params: { color: 'white' } }, after())).toBe(true)
    expect(runDetector({ id: 'side-to-move', params: { color: 'black' } }, after('e4'))).toBe(true)
  })
  it('does not fire for the other side', () => {
    expect(runDetector({ id: 'side-to-move', params: { color: 'black' } }, after())).toBe(false)
    expect(runDetector({ id: 'side-to-move', params: { color: 'white' } }, after('e4'))).toBe(false)
  })
})

describe('piece-on', () => {
  it('fires when every listed square holds that piece of that colour', () => {
    expect(runDetector({ id: 'piece-on', params: { color: 'white', piece: 'n', squares: ['b1', 'g1'] } }, after())).toBe(true)
    expect(runDetector({ id: 'piece-on', params: { color: 'white', piece: 'n', squares: ['c3'] } }, after('e4', 'e5', 'Nc3'))).toBe(true)
    expect(runDetector({ id: 'piece-on', params: { color: 'black', piece: 'q', squares: ['d8'] } }, after('e4'))).toBe(true)
  })
  it('does not fire for an empty square, another piece type or the other colour', () => {
    expect(runDetector({ id: 'piece-on', params: { color: 'white', piece: 'n', squares: ['c3'] } }, after('e4', 'e5', 'Nf3'))).toBe(false)
    expect(runDetector({ id: 'piece-on', params: { color: 'white', piece: 'b', squares: ['b1'] } }, after())).toBe(false)
    expect(runDetector({ id: 'piece-on', params: { color: 'black', piece: 'n', squares: ['b1'] } }, after())).toBe(false)
    expect(runDetector({ id: 'piece-on', params: { color: 'white', piece: 'n', squares: ['b1', 'c3'] } }, after('e4', 'e5', 'Nc3'))).toBe(false)
  })
})

describe('all-of', () => {
  const ref = {
    id: 'all-of',
    params: {
      detectors: [
        { id: 'castled', params: { color: 'white', wing: 'king' } },
        { id: 'pawn-structure', params: { color: 'white', present: ['d3'] } },
      ],
    },
  }
  it('fires only when every listed detector fires', () => {
    expect(runDetector(ref, after(...ITALIAN, 'O-O', 'Nf6', 'd3'))).toBe(true)
    expect(runDetector(ref, after(...ITALIAN, 'O-O', 'Nf6'))).toBe(false)
    expect(runDetector(ref, after(...ITALIAN, 'd3', 'Nf6'))).toBe(false)
  })
})

describe('checkDetectorRef', () => {
  it('accepts valid references', () => {
    expect(checkDetectorRef({ id: 'castled', params: { color: 'white', wing: 'king' } })).toEqual([])
  })
  it('rejects unknown ids, bad shapes and bad params', () => {
    expect(checkDetectorRef({ id: 'nope', params: {} })[0]).toMatch(/unknown detector id "nope"/)
    expect(checkDetectorRef('castled')[0]).toMatch(/must be an object/)
    expect(checkDetectorRef({ id: 'castled' })[0]).toMatch(/params must be an object/)
    expect(checkDetectorRef({ id: 'castled', params: { color: 'red', wing: 'king' } }).join()).toMatch(/color/)
    expect(checkDetectorRef({ id: 'castled', params: { color: 'white', wing: 'king', extra: 1 } }).join()).toMatch(/unknown param "extra"/)
    expect(checkDetectorRef({ id: 'pawn-structure', params: { color: 'white' } }).join()).toMatch(/at least one square/)
    expect(checkDetectorRef({ id: 'pawn-structure', params: { color: 'white', present: ['e9'] } }).join()).toMatch(/array of squares/)
    expect(checkDetectorRef({ id: 'half-open-file', params: { color: 'white', file: 'i' } }).join()).toMatch(/file letter/)
    expect(checkDetectorRef({ id: 'side-to-move', params: {} }).join()).toMatch(/color/)
    expect(checkDetectorRef({ id: 'side-to-move', params: { color: 'white', wing: 'king' } }).join()).toMatch(/unknown param "wing"/)
    expect(checkDetectorRef({ id: 'piece-on', params: { color: 'white', piece: 'x', squares: ['e4'] } }).join()).toMatch(/param "piece"/)
    expect(checkDetectorRef({ id: 'piece-on', params: { color: 'white', piece: 'n', squares: [] } }).join()).toMatch(/at least one square/)
    expect(checkDetectorRef({ id: 'piece-on', params: { color: 'white', piece: 'n' } }).join()).toMatch(/at least one square/)
    expect(checkDetectorRef({ id: 'piece-on', params: { color: 'white', piece: 'n', squares: ['z1'] } }).join()).toMatch(/array of squares/)
    expect(checkDetectorRef({ id: 'all-of', params: { detectors: [] } }).join()).toMatch(/non-empty array/)
    expect(checkDetectorRef({ id: 'all-of', params: { detectors: [{ id: 'nope', params: {} }] } }).join()).toMatch(/detectors\[0\]: unknown detector id/)
  })
  it('runDetector throws on an invalid reference', () => {
    expect(() => runDetector({ id: 'nope', params: {} }, after())).toThrow(/invalid detector/)
  })
})
