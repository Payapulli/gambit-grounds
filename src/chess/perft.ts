/**
 * Perft (performance test, move path enumeration) using chess.js move
 * generation. Counts leaf nodes of the legal move tree to `depth`.
 * Used to verify move generation against published counts.
 */
import { Chess } from 'chess.js'

function count(chess: Chess, depth: number): number {
  if (depth === 0) return 1
  // Bulk count at the last level: number of legal moves is the leaf count.
  if (depth === 1) return chess.moves().length
  let nodes = 0
  for (const m of chess.moves({ verbose: true })) {
    chess.move({ from: m.from, to: m.to, promotion: m.promotion })
    nodes += count(chess, depth - 1)
    chess.undo()
  }
  return nodes
}

export function perft(fen: string, depth: number): number {
  return count(new Chess(fen), depth)
}
