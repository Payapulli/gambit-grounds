import { describe, expect, it } from 'vitest'
import { Chess } from 'chess.js'
import { normaliseFen, viennaBook } from '../openings/book'
import type { ExplorerNode, ExplorerSnapshot } from '../openings/explorer'
import viennaSnapshot from '../../data/raw/explorer/masters-vienna.json'
import viennaDeepSnapshot from '../../data/raw/explorer/masters-vienna-deep.json'
import kidSnapshot from '../../data/raw/explorer/masters-kid.json'
import caroKannSnapshot from '../../data/raw/explorer/masters-caro-kann.json'
import caroKannDeepSnapshot from '../../data/raw/explorer/masters-caro-kann-deep.json'
import { parseOpenings, REPERTOIRE_OPENINGS } from './openings'
import { buildLineTree, engineFensNeeded, REPERTOIRE_ENGINE_BUDGET, standardUci } from './tree'
import { rootToLeafPaths } from './testFixtures'
import type { OpeningConfig, RepertoireEngineRecord } from './types'

const SNAPSHOTS: Record<string, ExplorerSnapshot> = {
  'data/raw/explorer/masters-vienna.json': viennaSnapshot as ExplorerSnapshot,
  'data/raw/explorer/masters-kid.json': kidSnapshot as ExplorerSnapshot,
  'data/raw/explorer/masters-caro-kann.json': caroKannSnapshot as ExplorerSnapshot,
  'data/raw/explorer/masters-vienna-deep.json': viennaDeepSnapshot as ExplorerSnapshot,
  'data/raw/explorer/masters-caro-kann-deep.json': caroKannDeepSnapshot as ExplorerSnapshot,
}

describe('data/repertoire/openings.json', () => {
  // Until T-410 this test also asserted "no Caro-Kann"; T-410 adds it (M4: Caro-Kann is added by its own last task).
  // T-705: Vienna and Caro-Kann moved to the deeper masters snapshots (-deep); the old files stay in the repo.
  it('lists Vienna (white, 1.e4 e5 2.Nc3), KID (black, the masters-kid start) and Caro-Kann (black, 1.e4 c6), in that order', () => {
    expect(REPERTOIRE_OPENINGS.map((o) => [o.id, o.colour, o.start.join(' '), o.snapshot])).toEqual([
      ['vienna', 'white', 'e4 e5 Nc3', 'data/raw/explorer/masters-vienna-deep.json'],
      ['kings-indian', 'black', 'd4 Nf6 c4 g6', 'data/raw/explorer/masters-kid.json'],
      ['caro-kann', 'black', 'e4 c6', 'data/raw/explorer/masters-caro-kann-deep.json'],
    ])
    expect(REPERTOIRE_OPENINGS.filter((o) => /caro/i.test(o.id) || /caro/i.test(o.name))).toHaveLength(1)
    for (const o of REPERTOIRE_OPENINGS) {
      const c = new Chess()
      const ucis = o.start.map((s) => c.move(s).lan)
      const s = new Chess()
      const snapUcis = SNAPSHOTS[o.snapshot].start.map((raw) => {
        const u = standardUci(s, raw)
        s.move({ from: u.slice(0, 2), to: u.slice(2, 4), ...(u.length > 4 ? { promotion: u[4] } : {}) })
        return u
      })
      expect(ucis).toEqual(snapUcis)
    }
  })

  it('rejects malformed config data', () => {
    expect(() => parseOpenings({ version: 2, openings: [] })).toThrow()
    const ok = { id: 'x', name: 'X', colour: 'white', start: ['e4'], snapshot: 's' }
    expect(() => parseOpenings({ version: 1, openings: [{ ...ok, colour: 'red' }] })).toThrow(/colour/)
    expect(() => parseOpenings({ version: 1, openings: [{ ...ok, start: ['e5'] }] })).toThrow(/illegal start/)
    expect(() => parseOpenings({ version: 1, openings: [ok, ok] })).toThrow(/duplicate/)
  })
})

/**
 * Builds each configured opening's tree on the REAL snapshot with a SYNTHETIC
 * engine record generated here (every recorded line scored 0 cp, so the top-3
 * candidates are accepted). The scores are test inputs, not analysis; the
 * point is to exercise the builder on real data: castling notation,
 * transposed snapshot nodes, legality and snapshot totals.
 */
function syntheticRecord(config: OpeningConfig, snapshot: ExplorerSnapshot): RepertoireEngineRecord {
  const byKey = new Map<string, ExplorerNode>()
  for (const node of snapshot.nodes) {
    const c = new Chess()
    for (const raw of node.play) {
      const u = standardUci(c, raw)
      c.move({ from: u.slice(0, 2), to: u.slice(2, 4), ...(u.length > 4 ? { promotion: u[4] } : {}) })
    }
    const k = normaliseFen(c.fen())
    const old = byKey.get(k)
    if (!old || old.total < node.total) byKey.set(k, node)
  }
  const rec: RepertoireEngineRecord = { engine: { name: 'synthetic', package: 'synthetic' }, budget: { ...REPERTOIRE_ENGINE_BUDGET }, positions: {} }
  for (let round = 0; round < 100; round++) {
    const need = engineFensNeeded(config, snapshot, rec)
    if (need.length === 0) return rec
    for (const fen of need) {
      const node = byKey.get(normaliseFen(fen)) as ExplorerNode
      const explorerUcis = [...node.moves].sort((a, b) => b.white + b.draws + b.black - (a.white + a.draws + a.black)).map((m) => standardUci(fen, m.uci))
      const legal = new Chess(fen).moves({ verbose: true }).map((m) => m.lan)
      const ucis = [...new Set([...explorerUcis, ...legal])].slice(0, 3)
      rec.positions[normaliseFen(fen)] = {
        fen,
        depth: 16,
        lines: ucis.map((u) => {
          const m = new Chess(fen).move({ from: u.slice(0, 2), to: u.slice(2, 4), ...(u.length > 4 ? { promotion: u[4] } : {}) })
          return { uci: m.lan, san: m.san, scoreStm: { cp: 0 }, score: { cp: 0 }, pv: [m.san] }
        }),
      }
    }
  }
  throw new Error('synthetic record did not converge')
}

describe.each(REPERTOIRE_OPENINGS.map((o) => [o.id, o] as const))('real snapshot tree: %s', (_id, config) => {
  const snapshot = SNAPSHOTS[config.snapshot]
  const tree = buildLineTree(config, snapshot, config.id === 'vienna' ? viennaBook : null, syntheticRecord(config, snapshot))

  it('every root-to-leaf path replays legally with chess.js', () => {
    const paths = rootToLeafPaths(tree)
    expect(paths.length).toBeGreaterThan(1)
    for (const path of paths) {
      const c = new Chess()
      for (const san of path) expect(() => c.move(san), path.join(' ')).not.toThrow()
    }
  })

  it('per node, the explorer games of the moves in the tree never exceed the snapshot node total', () => {
    for (const n of Object.values(tree.nodes)) {
      expect(n.moves.reduce((s, m) => s + m.games, 0)).toBeLessThanOrEqual(n.total)
    }
  })

  it('nodes are keyed by the first four FEN fields; items are your positions with 0 <= w <= 1', () => {
    for (const [k, n] of Object.entries(tree.nodes)) expect(normaliseFen(n.fen)).toBe(k)
    expect(tree.items.length).toBeGreaterThan(0)
    for (const i of tree.items) {
      expect(tree.nodes[i.key].sideToMove).toBe(config.colour)
      expect(i.w).toBeGreaterThanOrEqual(0)
      expect(i.w).toBeLessThanOrEqual(1 + 1e-12)
    }
    // The root is the opponent's move in every opening: the first items' reach sums to at most 1.
    const root = tree.nodes[tree.rootKey]
    expect(root.yours).toBe(false)
    const firstItems = root.moves.map((m) => tree.nodes[m.to]).filter((n) => n.main !== null)
    expect(firstItems.reduce((s, n) => s + n.w, 0)).toBeLessThanOrEqual(1 + 1e-12)
  })
})
