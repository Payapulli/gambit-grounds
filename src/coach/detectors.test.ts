import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { DETECTOR_PRIORITY, detectMoveFacts, type DetectorFact, type DetectorId, type PreviousMove } from './detectors'

/*
 * Detector unit tests (T-207). Every position is built by playing SAN moves
 * from the start position with chess.js (legal by construction), and each
 * expected fact is cross-checked against chess.js board queries
 * (attackers / get / inCheck) where the claim is not obvious from the moves.
 * No opening theory is asserted here: only what the board shows.
 */

function fenAfter(...sans: string[]): string {
  const c = new Chess()
  for (const s of sans) c.move(s)
  return c.fen()
}

/** Board after `moves` and then `san`. */
function boardAfter(moves: string[], san: string): Chess {
  const c = new Chess(fenAfter(...moves))
  c.move(san)
  return c
}

function factsOf(moves: string[], san: string, previous?: PreviousMove): DetectorFact[] {
  return detectMoveFacts(fenAfter(...moves), san, previous)
}

function kindsOf(moves: string[], san: string, previous?: PreviousMove): DetectorId[] {
  return factsOf(moves, san, previous).map((f) => f.kind)
}

function factOf<K extends DetectorId>(moves: string[], san: string, kind: K, previous?: PreviousMove) {
  return factsOf(moves, san, previous).find((f) => f.kind === kind) as Extract<DetectorFact, { kind: K }> | undefined
}

// Lines used below (all legal; built by playing the moves).
const VIENNA = ['e4', 'e5', 'Nc3']
const VIENNA_GAMBIT = ['e4', 'e5', 'Nc3', 'Nf6', 'f4']
const FRANKENSTEIN = ['e4', 'e5', 'Nc3', 'Nf6', 'Bc4', 'Nxe4'] // 1.e4 e5 2.Nc3 Nf6 3.Bc4 Nxe4
const KID = ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'Nf3']
const KID_MAIN = [...KID, 'O-O', 'Be2', 'e5']

describe('detectMoveFacts: output order and determinism', () => {
  it('returns facts sorted by DETECTOR_PRIORITY', () => {
    const facts = factsOf(['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6'], 'Qxf7#')
    const idx = facts.map((f) => DETECTOR_PRIORITY.indexOf(f.kind))
    expect(idx).toEqual([...idx].sort((a, b) => a - b))
    expect(facts[0]).toEqual({ kind: 'checkmate' })
  })

  it('throws on an illegal move', () => {
    expect(() => detectMoveFacts(new Chess().fen(), 'e5')).toThrow()
  })
})

describe('develops', () => {
  it('positive: 2.Nc3 develops the knight from b1 to c3', () => {
    expect(factOf(['e4', 'e5'], 'Nc3', 'develops')).toEqual({ kind: 'develops', piece: 'n', square: 'c3' })
  })

  it('positive: a bishop leaving its home square (KID 6.Be2)', () => {
    expect(factOf([...KID, 'O-O'], 'Be2', 'develops')).toEqual({ kind: 'develops', piece: 'b', square: 'e2' })
  })

  it('negative: a knight that already left home (3.Nd5 from c3) is not "developing"', () => {
    expect(kindsOf([...VIENNA, 'Nf6'], 'Nd5')).not.toContain('develops')
  })

  it('negative: pawn, queen and king moves never develop', () => {
    expect(kindsOf([], 'e4')).not.toContain('develops')
    expect(kindsOf(['e4', 'e5', 'Nc3', 'Nc6', 'Bc4', 'Bc5'], 'Qg4')).not.toContain('develops')
    expect(kindsOf(['e4', 'e5'], 'Ke2')).not.toContain('develops')
  })
})

describe('centre (occupies / attacks d4 e4 d5 e5)', () => {
  it('positive: 1.e4 occupies e4 and attacks d5', () => {
    const after = boardAfter([], 'e4')
    expect(after.attackers('d5', 'w')).toEqual(['e4'])
    expect(factOf([], 'e4', 'centre')).toEqual({ kind: 'centre', occupies: 'e4', attacks: ['d5'] })
  })

  it('positive: 1.Nf3 attacks d4 and e5 without occupying the centre', () => {
    expect(factOf([], 'Nf3', 'centre')).toEqual({ kind: 'centre', occupies: null, attacks: ['d4', 'e5'] })
  })

  it('positive: KID 2.c4 attacks d5', () => {
    expect(factOf(['d4', 'Nf6'], 'c4', 'centre')).toEqual({ kind: 'centre', occupies: null, attacks: ['d5'] })
  })

  it('negative: an own-occupied centre square is not reported as attacked (KID 5.Nf3: d4 holds a white pawn)', () => {
    const f = factOf([...KID.slice(0, -1)], 'Nf3', 'centre')
    expect(boardAfter(KID.slice(0, -1), 'Nf3').get('d4')).toEqual({ type: 'p', color: 'w' })
    expect(f).toEqual({ kind: 'centre', occupies: null, attacks: ['e5'] })
  })

  it('negative: flank moves (1.a3, 1.h4) and castling report no centre fact', () => {
    expect(kindsOf([], 'a3')).not.toContain('centre')
    expect(kindsOf([], 'h4')).not.toContain('centre')
    expect(kindsOf(KID, 'O-O')).not.toContain('centre')
  })
})

describe('castles', () => {
  it('positive: KID 5...O-O castles kingside (and only that is reported)', () => {
    expect(factsOf(KID, 'O-O')).toEqual([{ kind: 'castles', side: 'kingside' }])
  })

  it('positive: queenside castling (1.d4 d5 2.Nc3 Nc6 3.Bf4 Bf5 4.Qd2 Qd7 5.O-O-O)', () => {
    const moves = ['d4', 'd5', 'Nc3', 'Nc6', 'Bf4', 'Bf5', 'Qd2', 'Qd7']
    expect(factOf(moves, 'O-O-O', 'castles')).toEqual({ kind: 'castles', side: 'queenside' })
  })

  it('negative: a plain king move (2.Ke2) is not castling', () => {
    expect(kindsOf(['e4', 'e5'], 'Ke2')).not.toContain('castles')
  })
})

describe('captures / recaptures', () => {
  it('positive: Vienna Gambit 4.fxe5 captures the pawn on e5', () => {
    expect(factOf([...VIENNA_GAMBIT, 'd5'], 'fxe5', 'captures')).toEqual({
      kind: 'captures',
      piece: 'p',
      square: 'e5',
      enPassant: false,
    })
  })

  it('positive: recapture on the square of the opponent\'s capture (KID 7.dxe5 dxe5)', () => {
    const moves = [...KID_MAIN, 'dxe5']
    const previous = { to: 'e5', captured: 'p' }
    expect(factOf(moves, 'dxe5', 'recaptures', previous)).toEqual({ kind: 'recaptures', piece: 'p', square: 'e5' })
    expect(kindsOf(moves, 'dxe5', previous)).not.toContain('captures')
  })

  it('positive: en passant capture (1.e4 d5 2.e5 f5 3.exf6)', () => {
    expect(factOf(['e4', 'd5', 'e5', 'f5'], 'exf6', 'captures')).toEqual({
      kind: 'captures',
      piece: 'p',
      square: 'f6',
      enPassant: true,
    })
  })

  it('negative: a capture is not a recapture when the opponent\'s previous move captured elsewhere', () => {
    // 4.fxe5 captured on e5; 4...Nxe4 captures on e4.
    const kinds = kindsOf([...VIENNA_GAMBIT, 'd5', 'fxe5'], 'Nxe4', { to: 'e5', captured: 'p' })
    expect(kinds).toContain('captures')
    expect(kinds).not.toContain('recaptures')
  })

  it('negative: a capture on the same square after a quiet previous move is not a recapture', () => {
    // KID 7.dxe5 dxe5 but told the previous move captured nothing.
    const kinds = kindsOf([...KID_MAIN, 'dxe5'], 'dxe5', { to: 'e5', captured: null })
    expect(kinds).toContain('captures')
    expect(kinds).not.toContain('recaptures')
  })

  it('negative: a quiet move has no capture fact', () => {
    const kinds = kindsOf(['e4', 'e5'], 'Nc3')
    expect(kinds).not.toContain('captures')
    expect(kinds).not.toContain('recaptures')
  })
})

describe('attacks (noting undefended targets)', () => {
  it('positive, undefended: 4...d5 attacks the bishop on c4 and the knight on e4, neither defended', () => {
    const moves = [...FRANKENSTEIN, 'Nxe4']
    const after = boardAfter(moves, 'd5')
    expect(after.attackers('c4', 'w')).toEqual([])
    expect(after.attackers('e4', 'w')).toEqual([])
    expect(factOf(moves, 'd5', 'attacks')).toEqual({
      kind: 'attacks',
      targets: [
        { piece: 'b', square: 'c4', undefended: true },
        { piece: 'n', square: 'e4', undefended: true },
      ],
    })
  })

  it('positive, defended: 3.Bb5 attacks the knight on c6, which is defended', () => {
    const after = boardAfter(['e4', 'e5', 'Nf3', 'Nc6'], 'Bb5')
    expect(after.attackers('c6', 'b').length).toBeGreaterThan(0)
    expect(factOf(['e4', 'e5', 'Nf3', 'Nc6'], 'Bb5', 'attacks')).toEqual({
      kind: 'attacks',
      targets: [{ piece: 'n', square: 'c6', undefended: false }],
    })
  })

  it('negative: king moves and castling never report attacks', () => {
    expect(kindsOf(['e4', 'e5'], 'Ke2')).not.toContain('attacks')
    expect(kindsOf(KID, 'O-O')).not.toContain('attacks')
  })

  it('negative: a pawn attacking a pawn is a pawn break, not an "attacks" fact (3.d4 vs e5)', () => {
    const kinds = kindsOf(['e4', 'e5', 'Nf3', 'd6'], 'd4')
    expect(kinds).toContain('pawn-break')
    expect(kinds).not.toContain('attacks')
  })

  it('negative: a target that was already attacked before the move is not reported (1.a3)', () => {
    expect(kindsOf([], 'a3')).not.toContain('attacks')
  })
})

describe('defends', () => {
  it('positive: 2...Nc6 defends the pawn on e5 attacked by Nf3', () => {
    expect(boardAfter(['e4', 'e5', 'Nf3'], 'Nc6').attackers('e5', 'w')).toEqual(['f3'])
    expect(factOf(['e4', 'e5', 'Nf3'], 'Nc6', 'defends')).toEqual({ kind: 'defends', targets: [{ piece: 'p', square: 'e5' }] })
  })

  it('positive: 4...Qf6 defends f7 and g7, both attacked (1.e4 e5 2.Nc3 Nc6 3.Bc4 Bc5 4.Qg4)', () => {
    const moves = ['e4', 'e5', 'Nc3', 'Nc6', 'Bc4', 'Bc5', 'Qg4']
    const after = boardAfter(moves, 'Qf6')
    expect(after.attackers('f7', 'w')).toContain('c4')
    expect(after.attackers('g7', 'w')).toContain('g4')
    expect(factOf(moves, 'Qf6', 'defends')).toEqual({
      kind: 'defends',
      targets: [
        { piece: 'p', square: 'f7' },
        { piece: 'p', square: 'g7' },
      ],
    })
  })

  it('negative: 2...Nc6 in the Vienna also guards e5, but nothing attacks e5, so no defends fact', () => {
    expect(boardAfter(VIENNA, 'Nc6').attackers('e5', 'w')).toEqual([])
    expect(kindsOf(VIENNA, 'Nc6')).not.toContain('defends')
  })

  it('negative: castling never reports defends', () => {
    expect(kindsOf(KID, 'O-O')).not.toContain('defends')
  })
})

describe('opens a file or diagonal', () => {
  it('positive, diagonal: 1.e4 opens the diagonal for the bishop on f1 and the queen on d1', () => {
    expect(factOf([], 'e4', 'opens-line')).toEqual({
      kind: 'opens-line',
      lines: [
        { piece: 'b', square: 'f1', line: 'diagonal' },
        { piece: 'q', square: 'd1', line: 'diagonal' },
      ],
    })
  })

  it('positive, diagonal: KID 2...g6 opens the diagonal for the bishop on f8', () => {
    expect(factOf(['d4', 'Nf6', 'c4'], 'g6', 'opens-line')).toEqual({
      kind: 'opens-line',
      lines: [{ piece: 'b', square: 'f8', line: 'diagonal' }],
    })
  })

  it('positive, file: KID 7.dxe5 opens the d-file for the queen on d1', () => {
    const after = boardAfter(KID_MAIN, 'dxe5')
    for (const s of ['d2', 'd3', 'd4', 'd5'] as const) expect(after.get(s)).toBeFalsy()
    expect(factOf(KID_MAIN, 'dxe5', 'opens-line')).toEqual({
      kind: 'opens-line',
      lines: [{ piece: 'q', square: 'd1', line: 'file' }],
    })
  })

  it('negative: a pawn that stays on the line (1.a3, 1.h3 in front of the rook) opens nothing', () => {
    expect(kindsOf([], 'a3')).not.toContain('opens-line')
    expect(kindsOf(['e4', 'e5', 'Nf3', 'Nc6'], 'h3')).not.toContain('opens-line')
  })

  it('negative: castling never reports an opened line', () => {
    expect(kindsOf(KID, 'O-O')).not.toContain('opens-line')
  })
})

describe('threat (check or a winning-capture threat)', () => {
  it('positive, check: 3.Bxf7+ gives check', () => {
    expect(boardAfter(['e4', 'e5', 'Bc4', 'Nc6'], 'Bxf7+').inCheck()).toBe(true)
    expect(kindsOf(['e4', 'e5', 'Bc4', 'Nc6'], 'Bxf7+')).toContain('check')
  })

  it('positive, checkmate: 4.Qxf7# is reported as checkmate (not as plain check)', () => {
    const kinds = kindsOf(['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6'], 'Qxf7#')
    expect(kinds).toContain('checkmate')
    expect(kinds).not.toContain('check')
  })

  it('positive, undefended target: Vienna Gambit 3.f4 threatens fxe5 against the undefended pawn on e5', () => {
    expect(boardAfter(['e4', 'e5', 'Nc3', 'Nf6'], 'f4').attackers('e5', 'b')).toEqual([])
    expect(factOf(['e4', 'e5', 'Nc3', 'Nf6'], 'f4', 'threat')).toEqual({
      kind: 'threat',
      piece: 'p',
      square: 'e5',
      undefended: true,
      captureSan: 'fxe5',
    })
  })

  it('positive, lower-value attacker: KID 8.d5 threatens dxc6 against the defended knight', () => {
    const moves = [...KID_MAIN, 'O-O', 'Nc6']
    expect(boardAfter(moves, 'd5').attackers('c6', 'b').length).toBeGreaterThan(0)
    expect(factOf(moves, 'd5', 'threat')).toEqual({
      kind: 'threat',
      piece: 'n',
      square: 'c6',
      undefended: false,
      captureSan: 'dxc6',
    })
  })

  it('negative: attacking a defended pawn with a bishop (3.Bc4 on f7) is not a threat', () => {
    const after = boardAfter(['e4', 'e5', 'Nc3', 'Nc6'], 'Bc4')
    expect(after.attackers('f7', 'b')).toEqual(['e8'])
    const kinds = kindsOf(['e4', 'e5', 'Nc3', 'Nc6'], 'Bc4')
    expect(kinds).not.toContain('threat')
    expect(kinds).not.toContain('check')
  })

  it('negative: 3.f4 with e5 defended by Nc6 is a pawn break but not a threat', () => {
    expect(boardAfter(['e4', 'e5', 'Nc3', 'Nc6'], 'f4').attackers('e5', 'b')).toEqual(['c6'])
    const kinds = kindsOf(['e4', 'e5', 'Nc3', 'Nc6'], 'f4')
    expect(kinds).toContain('pawn-break')
    expect(kinds).not.toContain('threat')
  })

  it('negative: a check is not also reported as a capture threat', () => {
    expect(kindsOf(['e4', 'e5', 'Bc4', 'Nc6'], 'Bxf7+')).not.toContain('threat')
  })

  it('negative: 1.e4 gives no check and no threat', () => {
    const kinds = kindsOf([], 'e4')
    expect(kinds).not.toContain('check')
    expect(kinds).not.toContain('checkmate')
    expect(kinds).not.toContain('threat')
  })
})

describe('pawn break', () => {
  it('positive: 3.d4 attacks the pawn on e5 (1.e4 e5 2.Nf3 d6)', () => {
    expect(factOf(['e4', 'e5', 'Nf3', 'd6'], 'd4', 'pawn-break')).toEqual({ kind: 'pawn-break', targets: ['e5'] })
  })

  it('positive: KID 6...e5 attacks the pawn on d4', () => {
    expect(factOf([...KID, 'O-O', 'Be2'], 'e5', 'pawn-break')).toEqual({ kind: 'pawn-break', targets: ['d4'] })
  })

  it('positive: Vienna Gambit 3...d5 attacks the pawn on e4', () => {
    expect(factOf(VIENNA_GAMBIT, 'd5', 'pawn-break')).toEqual({ kind: 'pawn-break', targets: ['e4'] })
  })

  it('negative: 1.e4 attacks no pawn', () => {
    expect(kindsOf([], 'e4')).not.toContain('pawn-break')
  })

  it('negative: a pawn capture is a capture, not a pawn break (4.fxe5)', () => {
    expect(kindsOf([...VIENNA_GAMBIT, 'd5'], 'fxe5')).not.toContain('pawn-break')
  })

  it('negative: a pawn attacking a piece (KID 8.d5 vs Nc6) is not a pawn break', () => {
    expect(kindsOf([...KID_MAIN, 'O-O', 'Nc6'], 'd5')).not.toContain('pawn-break')
  })
})

describe('no detector fires', () => {
  it('4...g6 in 1.e4 e5 2.Nc3 Nc6 3.Bc4 Bc5 4.Qg4 yields no fact', () => {
    expect(factsOf(['e4', 'e5', 'Nc3', 'Nc6', 'Bc4', 'Bc5', 'Qg4'], 'g6')).toEqual([])
  })

  it('1.a3 and 3.h3 (1.e4 e5 2.Nf3 Nc6 3.h3) yield no fact', () => {
    expect(factsOf([], 'a3')).toEqual([])
    expect(factsOf(['e4', 'e5', 'Nf3', 'Nc6'], 'h3')).toEqual([])
  })
})
