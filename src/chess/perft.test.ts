/**
 * Perft verification of move generation.
 *
 * Source for every FEN and node count below:
 *   chessprogramming.org, "Perft Results"
 *   https://www.chessprogramming.org/Perft_Results
 *
 * Coverage: Kiwipete (Position 2) exercises castling and en passant (its
 * first promotions appear only at depth 4, not tested here); Position 3
 * exercises en passant and discovered checks;
 * Position 4 exercises promotion (incl. underpromotion) and castling;
 * Position 5 exercises promotion and castling.
 */
import { describe, expect, it } from 'vitest'
import { perft } from './perft'

interface PerftCase {
  name: string
  fen: string
  counts: number[] // counts[i] = nodes at depth i + 1
}

const CASES: PerftCase[] = [
  {
    name: 'Initial position',
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    counts: [20, 400, 8902, 197281],
  },
  {
    name: 'Position 2 (Kiwipete)',
    fen: 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
    counts: [48, 2039, 97862],
  },
  {
    name: 'Position 3',
    fen: '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
    counts: [14, 191, 2812, 43238],
  },
  {
    name: 'Position 4',
    fen: 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
    counts: [6, 264, 9467],
  },
  {
    name: 'Position 5',
    fen: 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
    counts: [44, 1486, 62379],
  },
]

describe('perft (chessprogramming.org Perft Results)', () => {
  for (const c of CASES) {
    c.counts.forEach((expected, i) => {
      const depth = i + 1
      it(`${c.name} depth ${depth} = ${expected}`, { timeout: 60_000 }, () => {
        expect(perft(c.fen, depth)).toBe(expected)
      })
    })
  }
})
