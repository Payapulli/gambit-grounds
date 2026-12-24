import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { hangingPieces, mateInOneMoves, winnableCaptures } from './facts'

/** Positions are built by playing SAN moves with chess.js, so every FEN is legal. */
function fenAfter(...sans: string[]): string {
  const c = new Chess()
  for (const s of sans) c.move(s)
  return c.fen()
}

describe('hangingPieces', () => {
  it('attacked but adequately defended: no hanging claim (1.e4 e5 2.Nf3 Nc6, pawn e5)', () => {
    const fen = fenAfter('e4', 'e5', 'Nf3', 'Nc6')
    const c = new Chess(fen)
    // The pawn really is attacked by the knight and defended by the knight on c6.
    expect(c.attackers('e5', 'w')).toEqual(['f3'])
    expect(c.attackers('e5', 'b')).toContain('c6')
    expect(hangingPieces(fen, 'b')).toEqual([])
  })

  it('attacked and undefended: pawn e5 after 1.e4 e5 2.Nf3', () => {
    const fen = fenAfter('e4', 'e5', 'Nf3')
    const c = new Chess(fen)
    expect(c.attackers('e5', 'w')).toEqual(['f3'])
    expect(c.attackers('e5', 'b')).toEqual([])
    // Black to move: Black's own pieces cannot be "left hanging" on its turn.
    expect(hangingPieces(fen, 'b')).toEqual([])
    // White to move after a Black waiting move: 1.e4 e5 2.Nf3 a6.
    const fen2 = fenAfter('e4', 'e5', 'Nf3', 'a6')
    expect(hangingPieces(fen2, 'b')).toEqual([
      { square: 'e5', piece: 'p', owner: 'b', captureSan: 'Nxe5', capturer: 'n', undefended: true, lowerValueAttacker: false },
    ])
  })

  it('undefended bishop that can be taken by the king: 1.e4 e5 2.Bc4 Nf6 3.Bxf7+', () => {
    const fen = fenAfter('e4', 'e5', 'Bc4', 'Nf6', 'Bxf7+')
    const c = new Chess(fen)
    expect(c.get('f7')).toEqual({ type: 'b', color: 'w' })
    expect(c.moves()).toContain('Kxf7')
    expect(hangingPieces(fen, 'w')).toEqual([
      { square: 'f7', piece: 'b', owner: 'w', captureSan: 'Kxf7', capturer: 'k', undefended: true, lowerValueAttacker: false },
    ])
  })

  it('defended piece attacked by a lower-value piece: knight f3 vs pawn e4 (1.Nf3 e5 2.Nc3 e4)', () => {
    const fen = fenAfter('Nf3', 'e5', 'Nc3', 'e4')
    const c = new Chess(fen)
    expect(c.attackers('f3', 'b')).toEqual(['e4'])
    expect(c.attackers('f3', 'w').length).toBeGreaterThan(0) // defended by g2/e2 pawns
    // White to move here, so nothing of White's is "left" hanging by White...
    expect(hangingPieces(fen, 'w')).toEqual([])
    // ...but from Black's side (Black to move after 3.a3) the knight is winnable.
    const fen2 = fenAfter('Nf3', 'e5', 'Nc3', 'e4', 'a3')
    const h = hangingPieces(fen2, 'w')
    expect(h).toEqual([
      { square: 'f3', piece: 'n', owner: 'w', captureSan: 'exf3', capturer: 'p', undefended: false, lowerValueAttacker: true },
    ])
  })

  it('equal-value attacker on a defended piece is not hanging (bishop vs bishop)', () => {
    // 1.d4 d5 2.Bf4 Bf5 3.e3 e6 4.Bd3, Black to move: Bf5 attacks Bd3, which
    // is defended by the c2 pawn and the queen.
    const fen = fenAfter('d4', 'd5', 'Bf4', 'Bf5', 'e3', 'e6', 'Bd3')
    const c = new Chess(fen)
    expect(c.attackers('d3', 'b')).toEqual(['f5'])
    expect(c.attackers('d3', 'w')).toEqual(expect.arrayContaining(['c2', 'd1']))
    expect(c.moves()).toContain('Bxd3')
    expect(hangingPieces(fen, 'w')).toEqual([])
  })

  it('a pawn attacked by a knight and defended by a knight is not hanging (1.e4 Nf6 2.Nc3)', () => {
    const fen = fenAfter('e4', 'Nf6', 'Nc3')
    const c = new Chess(fen)
    expect(c.attackers('e4', 'b')).toEqual(['f6'])
    expect(c.attackers('e4', 'w')).toEqual(['c3'])
    expect(hangingPieces(fen, 'w')).toEqual([])
  })
})

describe('winnableCaptures (missed-capture detection)', () => {
  it('finds the undefended bishop on a6 after 1.e4 e5 2.Ba6', () => {
    const fen = fenAfter('e4', 'e5', 'Ba6')
    const w = winnableCaptures(fen)
    expect(w[0]).toMatchObject({ square: 'a6', piece: 'b', owner: 'w', undefended: true })
    // Both bxa6 and Nxa6 are legal captures; the cheapest capturer is named.
    expect(new Chess(fen).moves()).toEqual(expect.arrayContaining(['bxa6', 'Nxa6']))
    expect(w[0].captureSan).toBe('bxa6')
  })

  it('reports nothing in the start position', () => {
    expect(winnableCaptures(new Chess().fen())).toEqual([])
  })
})

describe('mateInOneMoves (allowed-mate detection)', () => {
  it('finds Qh4# after 1.f3 e5 2.g4', () => {
    expect(mateInOneMoves(fenAfter('f3', 'e5', 'g4'))).toEqual(['Qh4#'])
  })
  it('finds Qxf7# after 1.e4 e5 2.Qh5 Nc6 3.Bc4 Nf6', () => {
    expect(mateInOneMoves(fenAfter('e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6'))).toEqual(['Qxf7#'])
  })
  it('finds nothing when there is no mate in one (after 3...g6 instead)', () => {
    expect(mateInOneMoves(fenAfter('e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'g6'))).toEqual([])
  })
})
