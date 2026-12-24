import { describe, expect, it } from 'vitest'
import { Game, START_FEN } from './game'

function play(g: Game, moves: string[]): void {
  for (const m of moves) {
    expect(g.move(m), `move ${m}`).not.toBeNull()
  }
}

function targets(g: Game, square: string): string[] {
  return g
    .legalMoves(square)
    .map((m) => m.to + (m.promotion ?? ''))
    .sort()
}

describe('Game basics', () => {
  it('starts from the standard position with white to move', () => {
    const g = new Game()
    expect(g.fen()).toBe(START_FEN)
    expect(g.turn()).toBe('w')
    expect(g.ply).toBe(0)
    expect(g.status()).toEqual({ over: false })
  })

  it('lists legal moves per square', () => {
    const g = new Game()
    expect(targets(g, 'e2')).toEqual(['e3', 'e4'])
    expect(targets(g, 'g1')).toEqual(['f3', 'h3'])
    expect(targets(g, 'e1')).toEqual([])
    expect(targets(g, 'e4')).toEqual([])
    expect(targets(g, 'z9')).toEqual([])
  })

  it('makes moves by from/to and SAN, tracks SAN list and side to move', () => {
    const g = new Game()
    expect(g.move({ from: 'e2', to: 'e4' })?.san).toBe('e4')
    expect(g.turn()).toBe('b')
    expect(g.move('e5')?.san).toBe('e5')
    expect(g.move('Nf3')?.san).toBe('Nf3')
    expect(g.sanHistory()).toEqual(['e4', 'e5', 'Nf3'])
    expect(g.fen()).toBe('rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2')
  })

  it('rejects illegal moves without changing state', () => {
    const g = new Game()
    expect(g.move({ from: 'e2', to: 'e5' })).toBeNull()
    expect(g.move('Ke2')).toBeNull()
    expect(g.fen()).toBe(START_FEN)
    expect(g.length).toBe(0)
  })

  it('tracks captured pieces per side up to the current ply', () => {
    const g = new Game()
    play(g, ['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qxa2'])
    expect(g.captured()).toEqual({ w: ['p'], b: ['p', 'p'] })
    g.jumpTo(3)
    expect(g.captured()).toEqual({ w: ['p'], b: [] })
  })
})

describe('castling', () => {
  const FEN = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1'

  it('kingside castling', () => {
    const g = new Game(FEN)
    expect(targets(g, 'e1')).toContain('g1')
    const m = g.move({ from: 'e1', to: 'g1' })
    expect(m?.san).toBe('O-O')
    expect(m?.flags).toContain('k')
    expect(g.fen()).toBe('r3k2r/8/8/8/8/8/8/R4RK1 b kq - 1 1')
  })

  it('queenside castling', () => {
    const g = new Game(FEN)
    expect(targets(g, 'e1')).toContain('c1')
    const m = g.move({ from: 'e1', to: 'c1' })
    expect(m?.san).toBe('O-O-O')
    expect(m?.flags).toContain('q')
    expect(g.fen()).toBe('r3k2r/8/8/8/8/8/8/2KR3R b kq - 1 1')
  })

  it('black castles kingside', () => {
    const g = new Game('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1')
    expect(g.move('O-O')?.san).toBe('O-O')
    expect(g.fen()).toBe('r4rk1/8/8/8/8/8/8/R3K2R w KQ - 1 2')
  })

  it('cannot castle kingside through an attacked square (f1)', () => {
    // Black rook on f8 controls the open f-file, so f1 is attacked.
    const g = new Game('4kr2/8/8/8/8/8/8/R3K2R w KQ - 0 1')
    expect(targets(g, 'e1')).not.toContain('g1')
    expect(targets(g, 'e1')).toContain('c1')
    expect(g.move({ from: 'e1', to: 'g1' })).toBeNull()
    expect(g.move('O-O')).toBeNull()
  })

  it('cannot castle queenside through an attacked square (d1)', () => {
    const g = new Game('3rk3/8/8/8/8/8/8/R3K2R w KQ - 0 1')
    expect(targets(g, 'e1')).not.toContain('c1')
    expect(targets(g, 'e1')).toContain('g1')
    expect(g.move({ from: 'e1', to: 'c1' })).toBeNull()
  })

  it('cannot castle out of check', () => {
    const g = new Game('4r1k1/8/8/8/8/8/8/R3K2R w KQ - 0 1')
    expect(g.inCheck()).toBe(true)
    expect(targets(g, 'e1')).not.toContain('g1')
    expect(targets(g, 'e1')).not.toContain('c1')
  })
})

describe('en passant', () => {
  it('captures en passant immediately after a double pawn push', () => {
    const g = new Game('4k3/3p4/8/4P3/8/8/8/4K3 b - - 0 1')
    play(g, ['d5'])
    expect(targets(g, 'e5')).toContain('d6')
    const m = g.move({ from: 'e5', to: 'd6' })
    expect(m?.san).toBe('exd6')
    expect(m?.flags).toContain('e')
    expect(m?.captured).toBe('p')
    expect(g.fen()).toBe('4k3/8/3P4/8/8/8/8/4K3 b - - 0 2')
    expect(g.captured()).toEqual({ w: ['p'], b: [] })
  })

  it('is no longer available one move later', () => {
    const g = new Game('4k3/3p4/8/4P3/8/8/8/4K3 b - - 0 1')
    play(g, ['d5', 'Kd1', 'Kd7'])
    expect(targets(g, 'e5')).not.toContain('d6')
  })
})

describe('promotion', () => {
  const FEN = '4k3/P7/8/8/8/8/8/4K3 w - - 0 1'

  it('offers all four promotion pieces', () => {
    const g = new Game(FEN)
    expect(targets(g, 'a7')).toEqual(['a8b', 'a8n', 'a8q', 'a8r'])
  })

  it('underpromotes to a knight', () => {
    const g = new Game(FEN)
    const m = g.move({ from: 'a7', to: 'a8', promotion: 'n' })
    expect(m?.san).toBe('a8=N')
    expect(m?.promotion).toBe('n')
    expect(g.fen()).toBe('N3k3/8/8/8/8/8/8/4K3 b - - 0 1')
  })

  it('underpromotes to a rook', () => {
    const g = new Game(FEN)
    expect(g.move({ from: 'a7', to: 'a8', promotion: 'r' })?.san).toBe('a8=R+')
    expect(g.fen()).toBe('R3k3/8/8/8/8/8/8/4K3 b - - 0 1')
  })
})

describe('game end', () => {
  it('detects checkmate by a move (back-rank mate) with the winner', () => {
    const g = new Game('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1')
    expect(g.move('Ra8')?.san).toBe('Ra8#')
    expect(g.status()).toEqual({ over: true, reason: 'checkmate', winner: 'w' })
    expect(g.legalMoves('g8')).toEqual([])
  })

  it("detects checkmate after Fool's Mate (black wins)", () => {
    const g = new Game()
    play(g, ['f3', 'e5', 'g4', 'Qh4#'])
    expect(g.status()).toEqual({ over: true, reason: 'checkmate', winner: 'b' })
    expect(g.move('e4')).toBeNull()
  })

  it('detects a checkmated position loaded from FEN', () => {
    const g = new Game('R5k1/5ppp/8/8/8/8/8/6K1 b - - 1 1')
    expect(g.status()).toEqual({ over: true, reason: 'checkmate', winner: 'w' })
  })

  it('detects stalemate by a move', () => {
    const g = new Game('7k/8/6K1/8/8/8/5Q2/8 w - - 0 1')
    expect(g.status()).toEqual({ over: false })
    play(g, ['Qf7'])
    expect(g.inCheck()).toBe(false)
    expect(g.status()).toEqual({ over: true, reason: 'stalemate', winner: null })
  })

  it('detects insufficient material (K v K and K+B v K)', () => {
    expect(new Game('4k3/8/8/8/8/8/8/4K3 w - - 0 1').status()).toEqual({
      over: true,
      reason: 'insufficient-material',
      winner: null,
    })
    expect(new Game('4k3/8/8/8/8/8/8/2B1K3 w - - 0 1').status()).toMatchObject({
      reason: 'insufficient-material',
    })
    expect(new Game('4k3/8/8/8/8/8/8/R3K3 w - - 0 1').status()).toEqual({ over: false })
  })

  it('detects insufficient material after the last capture', () => {
    const g = new Game('4k3/8/8/8/8/8/4r3/4K3 w - - 0 1')
    play(g, ['Kxe2'])
    expect(g.status()).toMatchObject({ over: true, reason: 'insufficient-material' })
  })

  it('detects threefold repetition from a FEN (third occurrence ends the game)', () => {
    const g = new Game('4k3/8/8/8/8/8/8/4K2R w - - 0 1')
    play(g, ['Kd1', 'Kd8', 'Ke1', 'Ke8']) // start position: 2nd occurrence
    expect(g.status()).toEqual({ over: false })
    play(g, ['Kd1', 'Kd8', 'Ke1'])
    expect(g.status()).toEqual({ over: false })
    play(g, ['Ke8']) // 3rd occurrence
    expect(g.status()).toEqual({ over: true, reason: 'threefold', winner: null })
  })

  it('threefold respects the ply cursor (jumping back un-ends the game)', () => {
    const g = new Game()
    const knights = ['Nf3', 'Nf6', 'Ng1', 'Ng8']
    play(g, [...knights, ...knights])
    expect(g.status()).toMatchObject({ reason: 'threefold' })
    g.jumpTo(7)
    expect(g.status()).toEqual({ over: false })
    play(g, ['Nc6'])
    expect(g.status()).toEqual({ over: false })
    expect(g.length).toBe(8)
  })

  it('detects the 50-move rule when a quiet move brings the halfmove clock to 100', () => {
    const g = new Game('4k3/8/8/8/8/8/8/4K2R w - - 99 80')
    expect(g.status()).toEqual({ over: false })
    play(g, ['Rh2'])
    expect(g.halfmoveClock()).toBe(100)
    expect(g.status()).toEqual({ over: true, reason: 'fifty-move', winner: null })
  })

  it('a pawn move at halfmove 99 resets the clock (no 50-move draw)', () => {
    const g = new Game('4k3/8/8/8/8/8/4P3/4K2R w - - 99 80')
    play(g, ['e3'])
    expect(g.halfmoveClock()).toBe(0)
    expect(g.status()).toEqual({ over: false })
  })

  it('checkmate on the 100th halfmove is reported as checkmate', () => {
    const g = new Game('6k1/5ppp/8/8/8/8/8/R5K1 w - - 99 80')
    play(g, ['Ra8#'])
    expect(g.status()).toEqual({ over: true, reason: 'checkmate', winner: 'w' })
  })

  it('records resignation with the winner and blocks further moves', () => {
    const g = new Game()
    play(g, ['e4', 'e5'])
    expect(g.resign('w')).toBe(true)
    expect(g.status()).toEqual({ over: true, reason: 'resignation', winner: 'b' })
    expect(g.move('Nf3')).toBeNull()
    expect(g.resign('b')).toBe(false)
  })

  it('resignation applies at the final ply only and truncates future moves', () => {
    const g = new Game()
    play(g, ['e4', 'e5', 'Nf3'])
    g.jumpTo(2)
    expect(g.resign('w')).toBe(true)
    expect(g.length).toBe(2)
    expect(g.status()).toMatchObject({ reason: 'resignation', winner: 'b' })
    g.jumpTo(1)
    expect(g.status()).toEqual({ over: false })
  })
})

describe('undo and jump to ply', () => {
  const LINE = ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6']

  function fensByPly(): string[] {
    const g = new Game()
    const fens = [g.fen()]
    for (const m of LINE) {
      g.move(m)
      fens.push(g.fen())
    }
    return fens
  }

  it('jumpTo restores the exact FEN of every ply without losing history', () => {
    const fens = fensByPly()
    const g = new Game()
    play(g, LINE)
    for (let ply = LINE.length; ply >= 0; ply--) {
      g.jumpTo(ply)
      expect(g.ply).toBe(ply)
      expect(g.fen()).toBe(fens[ply])
      expect(g.length).toBe(LINE.length)
    }
    g.jumpTo(LINE.length)
    expect(g.fen()).toBe(fens[LINE.length])
    expect(() => g.jumpTo(LINE.length + 1)).toThrow(RangeError)
    expect(() => g.jumpTo(-1)).toThrow(RangeError)
  })

  it('a new move after jumping back truncates the future', () => {
    const fens = fensByPly()
    const g = new Game()
    play(g, LINE)
    g.jumpTo(4)
    expect(g.fen()).toBe(fens[4])
    expect(g.move('c3')?.san).toBe('c3')
    expect(g.length).toBe(5)
    expect(g.ply).toBe(5)
    expect(g.sanHistory()).toEqual(['e4', 'c5', 'Nf3', 'd6', 'c3'])
    expect(g.fen()).toBe('rnbqkbnr/pp2pppp/3p4/2p5/4P3/2P2N2/PP1P1PPP/RNBQKB1R b KQkq - 0 3')
  })

  it('undo restores the previous FEN exactly and removes the move', () => {
    const fens = fensByPly()
    const g = new Game()
    play(g, LINE)
    for (let ply = LINE.length - 1; ply >= 0; ply--) {
      expect(g.undo()).toBe(true)
      expect(g.fen()).toBe(fens[ply])
      expect(g.length).toBe(ply)
      expect(g.sanHistory()).toEqual(LINE.slice(0, ply))
    }
    expect(g.undo()).toBe(false)
    expect(g.fen()).toBe(START_FEN)
  })

  it('undo after jumping back truncates from the cursor', () => {
    const fens = fensByPly()
    const g = new Game()
    play(g, LINE)
    g.jumpTo(5)
    expect(g.undo()).toBe(true)
    expect(g.fen()).toBe(fens[4])
    expect(g.length).toBe(4)
    play(g, ['d4'])
    expect(g.fen()).toBe(fens[5])
  })

  it('undo takes back a resignation only, then moves', () => {
    const g = new Game()
    play(g, ['e4', 'e5'])
    g.resign('b')
    expect(g.undo()).toBe(true)
    expect(g.status()).toEqual({ over: false })
    expect(g.sanHistory()).toEqual(['e4', 'e5'])
    expect(g.undo()).toBe(true)
    expect(g.sanHistory()).toEqual(['e4'])
  })

  it('resign, jump back, undo: the resignation is discarded with the truncated moves', () => {
    const g = new Game()
    play(g, ['e4', 'e5', 'Nf3'])
    g.resign('w')
    g.jumpTo(2)
    expect(g.undo()).toBe(true)
    expect(g.sanHistory()).toEqual(['e4'])
    expect(g.ply).toBe(1)
    expect(g.status()).toEqual({ over: false })
    expect(g.legalMoves('e7').length).toBeGreaterThan(0)
    expect(g.move('e5')?.san).toBe('e5')
  })
})

describe('edge cases pinned for the UI', () => {
  it('en passant is available from a FEN that already has an en passant square', () => {
    const g = new Game('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2')
    expect(targets(g, 'e5')).toContain('d6')
    const m = g.move({ from: 'e5', to: 'd6' })
    expect(m?.san).toBe('exd6')
    expect(m?.flags).toContain('e')
    expect(g.fen()).toBe('4k3/8/3P4/8/8/8/8/4K3 b - - 0 2')
  })

  it('a pawn move to the last rank without a promotion piece is rejected', () => {
    const g = new Game('4k3/P7/8/8/8/8/8/4K3 w - - 0 1')
    expect(g.move({ from: 'a7', to: 'a8' })).toBeNull()
    expect(g.fen()).toBe('4k3/P7/8/8/8/8/8/4K3 w - - 0 1')
    expect(g.length).toBe(0)
  })
})
