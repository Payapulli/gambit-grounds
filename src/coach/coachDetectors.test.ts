import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import {
  SHARP_MIN_FORCING_MOVES,
  SHARP_MIN_GAP_CP,
  attacks,
  canCapture,
  captureThreats,
  castlingState,
  controllers,
  controlsSquare,
  defenders,
  defends,
  developmentCount,
  f7f2Pressure,
  fileStatus,
  halfOpenFiles,
  hangingPieces,
  kingSafety,
  onlyDefender,
  openFiles,
  pawnBreaks,
  pins,
  pressureOn,
  sharp,
  threatensCapture,
} from './coachDetectors'

/*
 * Coach-grade detector tests (T-305). Every position is built by playing SAN
 * moves from the start with chess.js (legal by construction); the expected
 * values are read off the board (which pieces stand where and what they
 * attack), not taken from opening theory. Engine scores used in the `sharp`
 * tests are SYNTHETIC inputs that exercise the threshold logic; they are not
 * claims about any position's real evaluation.
 */

function fenAfter(...sans: string[]): string {
  const c = new Chess()
  for (const s of sans) c.move(s)
  return c.fen()
}

const START = new Chess().fen()
const VIENNA_BC4 = fenAfter('e4', 'e5', 'Nc3', 'Nc6', 'Bc4')

describe('attacks', () => {
  it('after 1.e4 e5 2.Nc3 Nc6 3.Bc4 the Bc4 attacks f7', () => {
    expect(attacks(VIENNA_BC4, 'b', 'c4', 'f7')).toBe(true)
  })
  it('the Nc3 attacks d5 but not e5', () => {
    expect(attacks(VIENNA_BC4, 'n', 'c3', 'd5')).toBe(true)
    expect(attacks(VIENNA_BC4, 'n', 'c3', 'e5')).toBe(false)
  })
  it('negative: blocked line, wrong piece type, empty square', () => {
    expect(attacks(START, 'q', 'd1', 'd7')).toBe(false) // d2 pawn blocks
    expect(attacks(VIENNA_BC4, 'n', 'c4', 'f7')).toBe(false) // c4 holds a bishop
    expect(attacks(START, 'b', 'c4', 'f7')).toBe(false) // c4 is empty
  })
})

describe('defends', () => {
  it('after 1.e4 e5 2.Nc3 Nc6 3.Bc4 the black king defends f7', () => {
    expect(defends(VIENNA_BC4, 'k', 'e8', 'f7')).toBe(true)
  })
  it('the Nc6 defends e5', () => {
    expect(defends(VIENNA_BC4, 'n', 'c6', 'e5')).toBe(true)
  })
  it('negative: attacking an opponent piece is not defending; Ng8 does not reach e5', () => {
    expect(defends(VIENNA_BC4, 'b', 'c4', 'f7')).toBe(false)
    expect(defends(VIENNA_BC4, 'n', 'g8', 'e5')).toBe(false)
  })
})

describe('only-defender', () => {
  it('after 1.e4 e5 2.Nc3 Nc6 3.Bc4, f7 is defended only by the black king', () => {
    expect(defenders(VIENNA_BC4, 'f7')).toEqual(['e8'])
    expect(onlyDefender(VIENNA_BC4, 'f7')).toEqual({ piece: 'k', square: 'e8' })
  })
  it('after 1.e4 e5 2.Nf3 Nc6 the e5 pawn is defended only by the Nc6', () => {
    expect(onlyDefender(fenAfter('e4', 'e5', 'Nf3', 'Nc6'), 'e5')).toEqual({ piece: 'n', square: 'c6' })
  })
  it('negative: several defenders, or none', () => {
    expect(defenders(START, 'e2')).toEqual(['d1', 'e1', 'f1', 'g1'])
    expect(onlyDefender(START, 'e2')).toBeNull()
    const fen = fenAfter('e4', 'e5', 'Nf3')
    expect(defenders(fen, 'e5')).toEqual([])
    expect(onlyDefender(fen, 'e5')).toBeNull()
  })
})

describe('pins', () => {
  it('absolute: after 1.d4 Nf6 2.c4 e6 3.Nc3 Bb4 the Bb4 pins the Nc3 to the king on e1', () => {
    const fen = fenAfter('d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4')
    expect(pins(fen)).toContainEqual({
      pinner: { piece: 'b', square: 'b4', color: 'b' },
      pinned: { piece: 'n', square: 'c3' },
      behind: { piece: 'k', square: 'e1' },
      absolute: true,
    })
  })
  it('relative: after 1.e4 e5 2.Nf3 d6 3.d4 Bg4 the Bg4 pins the Nf3 to the queen on d1', () => {
    const fen = fenAfter('e4', 'e5', 'Nf3', 'd6', 'd4', 'Bg4')
    expect(pins(fen)).toContainEqual({
      pinner: { piece: 'b', square: 'g4', color: 'b' },
      pinned: { piece: 'n', square: 'f3' },
      behind: { piece: 'q', square: 'd1' },
      absolute: false,
    })
  })
  it('negative: no pins in the start position; a piece behind of lower value is not a pin', () => {
    expect(pins(START)).toEqual([])
    // 1.e4 e5 2.Nf3 Nc6 3.Bb5: from b5 the line is c6 knight then d7 pawn (pawn < knight): no pin.
    expect(pins(fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bb5')).filter((p) => p.pinner.square === 'b5')).toEqual([])
    // In the Vienna Bc4 position the line from c4 is f7 pawn then g8 knight. The g8 knight is
    // defended by the h8 rook and is worth no more than the bishop (Bxg8 Rxg8 is an even trade),
    // so this is NOT a pin (corrected in the T-305 review: an earlier version of this test
    // wrongly called it a relative pin). No pin is ever reported with a king as the pinned piece.
    const pinsBc4 = pins(VIENNA_BC4)
    expect(pinsBc4.every((p) => p.pinned.piece !== 'k')).toBe(true)
    expect(pinsBc4.filter((p) => p.pinner.square === 'c4')).toEqual([])
  })
  it('relative pin to an undefended piece of equal value still counts (FEN: Bb5, Nc6, undefended Rd7)', () => {
    // White Bb5; Black Nc6, Rd7 on the line b5-c6-d7, nothing defends d7: B pins N to the undefended R.
    const fen = '6k1/3r4/2n5/1B6/8/8/8/4K3 w - - 0 1'
    expect(pins(fen)).toEqual([
      {
        pinner: { piece: 'b', square: 'b5', color: 'w' },
        pinned: { piece: 'n', square: 'c6' },
        behind: { piece: 'r', square: 'd7' },
        absolute: false,
      },
    ])
  })
  it('negative: a queen "pinning" a knight to a defended rook is not a pin', () => {
    // White Qb5; Black Nc6, Rd7 defended by the king on e8 (b5-c6-d7 diagonal). R (5) < Q (9), defended.
    expect(pins('4k3/3r4/2n5/1Q6/8/8/8/4K3 w - - 0 1')).toEqual([])
  })
})

describe('hanging pieces', () => {
  it('after 1.e4 e5 2.Nf3 the e5 pawn is attacked and undefended', () => {
    expect(hangingPieces(fenAfter('e4', 'e5', 'Nf3'), 'b')).toEqual([
      { piece: 'p', square: 'e5', undefended: true, lowerValueAttackers: [] },
    ])
  })
  it('after 1.e4 d5 2.Nc3 d4 the Nc3 is attacked by a lower-value pawn (though defended)', () => {
    expect(hangingPieces(fenAfter('e4', 'd5', 'Nc3', 'd4'), 'w')).toEqual([
      { piece: 'n', square: 'c3', undefended: false, lowerValueAttackers: ['d4'] },
    ])
  })
  it('negative: nothing hangs in the start position; a defended pawn attacked by a knight is not hanging', () => {
    expect(hangingPieces(START, 'w')).toEqual([])
    expect(hangingPieces(START, 'b')).toEqual([])
    expect(hangingPieces(fenAfter('e4', 'e5', 'Nf3', 'Nc6'), 'b')).toEqual([])
  })
  it('negative (pinned attacker, White to move): after 1.d4 Nf6 2.c4 e6 3.Nc3 Bb4 4.e3 Ne4 the Ne4 is not hanging', () => {
    // Nc3 attacks e4 but is pinned to the king on e1 by Bb4 (d2 is empty), so Nxe4 is illegal.
    expect(hangingPieces(fenAfter('d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4', 'e3', 'Ne4'), 'b')).toEqual([])
  })
  it('pinned attacker with the other side to move: after ... 4.e3 Ne4 5.a3 only the Bb4 hangs (attacked by a3)', () => {
    const fen = fenAfter('d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4', 'e3', 'Ne4', 'a3')
    expect(hangingPieces(fen, 'b')).toEqual([{ piece: 'b', square: 'b4', undefended: true, lowerValueAttackers: ['a3'] }])
  })
  it('a king can take an undefended piece, not a defended one (1.e4 f5 2.Ke2 f4 3.Kf3 [g5])', () => {
    // Black to move (static rule): the f4 pawn is attacked only by the Kf3 and is undefended.
    expect(hangingPieces(fenAfter('e4', 'f5', 'Ke2', 'f4', 'Kf3'), 'b')).toEqual([
      { piece: 'p', square: 'f4', undefended: true, lowerValueAttackers: [] },
    ])
    // After 3...g5 the g5 pawn defends f4, so Kxf4 is illegal: nothing hangs.
    expect(hangingPieces(fenAfter('e4', 'f5', 'Ke2', 'f4', 'Kf3', 'g5'), 'b')).toEqual([])
  })
})

describe('controls-square', () => {
  it('in the start position White controls e3 with the d2 and f2 pawns', () => {
    expect(controllers(START, 'e3', 'w')).toEqual(['d2', 'f2'])
    expect(controlsSquare(START, 'e3', 'w')).toBe(true)
  })
  it('after 1.e4 e5 2.Nc3 Nc6 3.Bc4 White controls d5 with Nc3, Bc4 and the e4 pawn', () => {
    expect(controllers(VIENNA_BC4, 'd5', 'w')).toEqual(['c3', 'c4', 'e4'])
  })
  it('negative: in the start position nobody controls e4 or e5', () => {
    expect(controlsSquare(START, 'e4', 'w')).toBe(false)
    expect(controlsSquare(START, 'e5', 'b')).toBe(false)
  })
})

describe('open and half-open files', () => {
  it('negative: no open or half-open files in the start position', () => {
    expect(openFiles(START)).toEqual([])
    expect(halfOpenFiles(START, 'w')).toEqual([])
    expect(halfOpenFiles(START, 'b')).toEqual([])
    expect(fileStatus(START, 'e')).toBe('closed')
  })
  it('after 1.e4 d5 2.exd5 the e-file is half-open for White and the d-file for Black', () => {
    const fen = fenAfter('e4', 'd5', 'exd5')
    expect(openFiles(fen)).toEqual([])
    expect(halfOpenFiles(fen, 'w')).toEqual(['e'])
    expect(halfOpenFiles(fen, 'b')).toEqual(['d'])
  })
  it('after 1.d4 e5 2.dxe5 d6 3.exd6 Bxd6 the d-file is open and the e-file half-open for Black', () => {
    const fen = fenAfter('d4', 'e5', 'dxe5', 'd6', 'exd6', 'Bxd6')
    expect(openFiles(fen)).toEqual(['d'])
    expect(fileStatus(fen, 'd')).toBe('open')
    expect(halfOpenFiles(fen, 'b')).toEqual(['e'])
    expect(halfOpenFiles(fen, 'w')).toEqual([])
  })
})

describe('pawn breaks', () => {
  it('after 1.e4 e5 2.Nc3 Nf6 White has d4 and f4, both hitting e5', () => {
    const breaks = pawnBreaks(fenAfter('e4', 'e5', 'Nc3', 'Nf6'))
    expect(breaks.map((b) => [b.san, b.targets])).toEqual([
      ['d4', ['e5']],
      ['f4', ['e5']],
    ])
  })
  it('after 1.e4 c6 2.d4 Black has c5, d5, e5 and f5', () => {
    const breaks = pawnBreaks(fenAfter('e4', 'c6', 'd4'))
    expect(breaks.map((b) => [b.san, b.targets])).toEqual([
      ['c5', ['d4']],
      ['d5', ['e4']],
      ['e5', ['d4']],
      ['f5', ['e4']],
    ])
  })
  it('negative: none in the start position (either side)', () => {
    expect(pawnBreaks(START)).toEqual([])
    expect(pawnBreaks(START, 'b')).toEqual([])
  })
})

describe('can-capture', () => {
  it('after 1.e4 d5 White can capture only with exd5', () => {
    expect(canCapture(fenAfter('e4', 'd5')).map((c) => c.san)).toEqual(['exd5'])
  })
  it('after 1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 White has Bxa6, Bxc6 and Nxe5', () => {
    const caps = canCapture(fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'))
    expect(caps.map((c) => `${c.san}:${c.captured}`)).toEqual(['Bxa6:p', 'Bxc6:n', 'Nxe5:p'])
  })
  it('negative: no captures in the start position', () => {
    expect(canCapture(START)).toEqual([])
  })
})

describe('threatens-capture', () => {
  it('after 1.e4 e5, Qh5 newly attacks the undefended e5 pawn (f7 and h7 are defended pawns)', () => {
    const fen = fenAfter('e4', 'e5')
    expect(captureThreats(fen, 'Qh5')).toEqual([{ piece: 'p', square: 'e5', undefended: true, higherValue: false }])
    expect(threatensCapture(fen).map((t) => t.san)).toContain('Qh5')
  })
  it('after 1.e4 e5 2.Nc3 Nf6 3.Bc4, ...b5 attacks the higher-value Bc4', () => {
    const fen = fenAfter('e4', 'e5', 'Nc3', 'Nf6', 'Bc4')
    expect(captureThreats(fen, 'b5')).toContainEqual({ piece: 'b', square: 'c4', undefended: true, higherValue: true })
  })
  it('negative: 1.e4 from the start threatens nothing; Nf3 after 1.e4 e5 2.Nf3 Nc6 is not a new threat by Nc3', () => {
    expect(captureThreats(START, 'e4')).toEqual([])
    // 3.Nc3 attacks no black piece (its squares a4 b5 d5 e2 b1 d1 a2 e4 hold none).
    expect(captureThreats(fenAfter('e4', 'e5', 'Nf3', 'Nc6'), 'Nc3')).toEqual([])
  })
  it('negative: a knight that blocks a check lands pinned and threatens nothing off the pin line', () => {
    // FEN: White Ke1, Nb1; Black Ke8, Bb4 (giving check), Nc4 (undefended). After Nd2 the knight
    // attacks c4 but is pinned to e1 by Bb4, so Nxc4 would be illegal.
    expect(captureThreats('4k3/8/8/8/1bn5/8/8/1N2K3 w - - 0 1', 'Nd2')).toEqual([])
  })
  it('negative: a promotion is valued as the promoted piece (a8=Q vs a defended Re8)', () => {
    // FEN: White Kg1, Pa7; Black Kf8, Re8. The a7 pawn did not attack e8 (only b8), so the new
    // queen's attack on e8 is new; the rook is defended by the king and R (5) is not worth more
    // than Q (9), so there is no threat. Valued as the pawn (1) it would wrongly count.
    // (White king on g1, not e1: with Ke1 the rook would give check and a8=Q would be illegal.)
    expect(captureThreats('4rk2/P7/8/8/8/8/8/6K1 w - - 0 1', 'a8=Q')).toEqual([])
  })
})

describe('castling state', () => {
  it('start position: both rights, not castled', () => {
    expect(castlingState(START, 'w')).toEqual({ castled: null, kingsideRight: true, queensideRight: true })
  })
  it('after 1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5 4.O-O White has castled kingside; Black keeps both rights', () => {
    const fen = fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O')
    expect(castlingState(fen, 'w')).toEqual({ castled: 'kingside', kingsideRight: false, queensideRight: false })
    expect(castlingState(fen, 'b')).toEqual({ castled: null, kingsideRight: true, queensideRight: true })
  })
  it('negative: after 1.e4 e5 2.Ke2 White has not castled and has no rights', () => {
    expect(castlingState(fenAfter('e4', 'e5', 'Ke2'), 'w')).toEqual({ castled: null, kingsideRight: false, queensideRight: false })
  })
})

describe('development count', () => {
  it('negative: 0 for both sides in the start position', () => {
    expect(developmentCount(START, 'w')).toBe(0)
    expect(developmentCount(START, 'b')).toBe(0)
  })
  it('after 1.e4 e5 2.Nc3 Nc6 3.Bc4: White 2, Black 1', () => {
    expect(developmentCount(VIENNA_BC4, 'w')).toBe(2)
    expect(developmentCount(VIENNA_BC4, 'b')).toBe(1)
  })
  it('captured pieces do not count: after 1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.Bxc6 dxc6, White 1 and Black 0', () => {
    const fen = fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Bxc6', 'dxc6')
    expect(developmentCount(fen, 'w')).toBe(1)
    expect(developmentCount(fen, 'b')).toBe(0)
  })
})

describe('king safety', () => {
  it('start position: e1 king with a full d2/e2/f2 pawn shield, no file without a pawn', () => {
    expect(kingSafety(START, 'w')).toEqual({
      king: 'e1',
      shieldSquares: ['d2', 'e2', 'f2'],
      shieldPawns: ['d2', 'e2', 'f2'],
      filesWithoutOwnPawn: [],
      inCheck: false,
    })
  })
  it('after castling kingside the g1 king has f2, g2, h2 pawns in front', () => {
    const fen = fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O')
    const k = kingSafety(fen, 'w')
    expect(k.king).toBe('g1')
    expect(k.shieldPawns).toEqual(['f2', 'g2', 'h2'])
    expect(k.filesWithoutOwnPawn).toEqual([])
  })
  it('negative shield: after 1.e4 d5 2.exd5 the e1 king lacks the e2 pawn and the e-file is half-open', () => {
    const k = kingSafety(fenAfter('e4', 'd5', 'exd5'), 'w')
    expect(k.shieldPawns).toEqual(['d2', 'f2'])
    expect(k.filesWithoutOwnPawn).toEqual([{ file: 'e', status: 'half-open' }])
  })
})

describe('pressure on f7 / f2', () => {
  it('after 1.e4 e5 2.Nc3 Nc6 3.Bc4: Bc4 hits f7, defended only by the king', () => {
    expect(f7f2Pressure(VIENNA_BC4).f7).toEqual({ square: 'f7', attackers: ['c4'], defenders: ['e8'], onlyDefender: 'e8' })
  })
  it('after 1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5: Bc5 hits f2, defended only by the king', () => {
    const fen = fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5')
    expect(pressureOn(fen, 'f2', 'b')).toEqual({ square: 'f2', attackers: ['c5'], defenders: ['e1'], onlyDefender: 'e1' })
  })
  it('negative: no pressure on f7 or f2 in the start position', () => {
    const p = f7f2Pressure(START)
    expect(p.f7.attackers).toEqual([])
    expect(p.f2.attackers).toEqual([])
  })
})

describe('sharp (synthetic engine scores; thresholds from D45)', () => {
  // White to move with Bxa6, Bxc6 and Nxe5 available: 3 forcing moves.
  const RUY_A6 = fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6')

  it('thresholds are 2 forcing moves and 80 cp', () => {
    expect(SHARP_MIN_FORCING_MOVES).toBe(2)
    expect(SHARP_MIN_GAP_CP).toBe(80)
  })
  it('true with >= 2 captures/checks and a gap of exactly 80 cp; false at 79 cp', () => {
    const at80 = sharp(RUY_A6, [{ scoreStm: { cp: 30 } }, { scoreStm: { cp: -50 } }, { scoreStm: { cp: -60 } }])
    expect(at80.forcingMoves).toEqual(['Bxa6', 'Bxc6', 'Nxe5'])
    expect(at80.gapCp).toBe(80)
    expect(at80.sharp).toBe(true)
    expect(sharp(RUY_A6, [{ scoreStm: { cp: 30 } }, { scoreStm: { cp: -49 } }]).sharp).toBe(false)
  })
  it('a forced mate listed as line 2 ranks as the best line (sorted by stmValue); its gap to the cp line counts as large', () => {
    expect(sharp(RUY_A6, [{ scoreStm: { cp: 0 } }, { scoreStm: { mate: 3 } }]).sharp).toBe(true)
  })
  it('negative: big gap but fewer than 2 forcing moves (start position); or fewer than two lines', () => {
    const r = sharp(START, [{ scoreStm: { cp: 300 } }, { scoreStm: { cp: 0 } }])
    expect(r.forcingMoves).toEqual([])
    expect(r.sharp).toBe(false)
    const one = sharp(RUY_A6, [{ scoreStm: { cp: 300 } }])
    expect(one.gapCp).toBeNull()
    expect(one.sharp).toBe(false)
  })
  it('only one forcing move is not enough: after 1.d4 e5 (dxe5 only)', () => {
    const r = sharp(fenAfter('d4', 'e5'), [{ scoreStm: { cp: 200 } }, { scoreStm: { cp: 0 } }])
    expect(r.forcingMoves).toEqual(['dxe5'])
    expect(r.sharp).toBe(false)
  })
})
