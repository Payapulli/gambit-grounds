/**
 * Test helpers: small HAND-MADE explorer snapshots and FIXTURE engine records
 * for the line-tree unit tests. The scores here are invented test inputs that
 * exercise the rules; they are not engine analysis and are never shipped as
 * chess content.
 */
import { Chess } from 'chess.js'
import { toWhitePov, type Score } from '../engine/uci'
import type { ExplorerSnapshot } from '../openings/explorer'
import { normaliseFen } from '../openings/book'
import { REPERTOIRE_ENGINE_BUDGET } from './tree'
import type { LineTree, OpeningConfig, RepertoireEngineRecord } from './types'

/** Play SAN moves from the initial position. */
export function fenAfter(sans: string[]): string {
  const c = new Chess()
  for (const s of sans) c.move(s)
  return c.fen()
}

function ucis(sans: string[]): string[] {
  const c = new Chess()
  return sans.map((s) => c.move(s).lan)
}

/** One fixture node: SAN play from the initial position, total games, [SAN, games] moves. */
export type FixtureNode = [play: string[], total: number, moves: [string, number][]]

export function snapshotOf(start: string[], nodes: FixtureNode[]): ExplorerSnapshot {
  return {
    source: 'fixture',
    fetched: 'fixture',
    start: ucis(start),
    min_games: 0,
    min_share: 0,
    max_ply: 99,
    nodes: nodes.map(([play, total, moves]) => {
      const fen = fenAfter(play)
      return {
        play: ucis(play),
        total,
        opening: null,
        moves: moves.map(([san, games]) => {
          const m = new Chess(fen).move(san)
          return { uci: m.lan, san: m.san, white: games, draws: 0, black: 0 }
        }),
      }
    }),
  }
}

/** One fixture engine position: SAN play, then [SAN, side-to-move score] lines best first. */
export type FixtureEngine = [play: string[], lines: [string, Score][]]

export function engineOf(entries: FixtureEngine[]): RepertoireEngineRecord {
  const positions: RepertoireEngineRecord['positions'] = {}
  for (const [play, lines] of entries) {
    const fen = fenAfter(play)
    const stm = fen.split(' ')[1] as 'w' | 'b'
    positions[normaliseFen(fen)] = {
      fen,
      depth: 16,
      lines: lines.map(([san, scoreStm]) => {
        const m = new Chess(fen).move(san)
        return { uci: m.lan, san: m.san, scoreStm, score: toWhitePov(scoreStm, stm), pv: [m.san] }
      }),
    }
  }
  return { engine: { name: 'fixture', package: 'fixture' }, budget: { ...REPERTOIRE_ENGINE_BUDGET }, positions }
}

export function configOf(colour: 'white' | 'black', start: string[]): OpeningConfig {
  return { id: 'fixture', name: 'Fixture', colour, start, snapshot: 'fixture' }
}

/** Every root-to-leaf path as SAN moves from the initial position (a repeat edge ends its path). */
export function rootToLeafPaths(tree: LineTree): string[][] {
  const out: string[][] = []
  const go = (key: string, line: string[]): void => {
    const n = tree.nodes[key]
    if (n.moves.length === 0) {
      out.push(line)
      return
    }
    for (const m of n.moves) {
      if (m.repeats) out.push([...line, m.san])
      else go(m.to, [...line, m.san])
    }
  }
  go(tree.rootKey, tree.nodes[tree.rootKey].line)
  return out
}
