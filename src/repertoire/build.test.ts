import { readFileSync } from 'node:fs'
import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { ecoNames } from '../openings/eco'
import { normaliseFen } from '../openings/book'
import type { ExplorerSnapshot } from '../openings/explorer'
import { buildLineTree, standardUci } from './tree'
import { REPERTOIRE_OPENINGS } from './openings'
import { rootToLeafPaths } from './testFixtures'
import type { LineTree, NameSource, RepertoireEngineRecord } from './types'

/*
 * T-402: the committed trees data/repertoire/<id>.tree.json must equal what the
 * pure builder makes from the committed snapshot + ECO names + recorded engine
 * data (no engine runs here). A stale tree fails verify.sh; regenerate with
 * `npm run repertoire:build -- --opening <id>`.
 */
const read = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'))

/** The name source used by the generator (scripts via e2e/repertoire-build.spec.ts). */
const book: NameSource = {
  lookup(fen: string) {
    const r = ecoNames.lookup(fen)
    return r ? { name: r.name, eco: r.eco } : { name: null, eco: null }
  },
}

describe.each(['vienna', 'kings-indian', 'caro-kann'])('committed repertoire data: %s', (id) => {
  const config = REPERTOIRE_OPENINGS.find((o) => o.id === id)
  if (!config) throw new Error(`no opening ${id}`)
  const snapshot = read(config.snapshot) as ExplorerSnapshot
  const record = read(`data/repertoire/${id}.engine.json`) as RepertoireEngineRecord
  const stored = read(`data/repertoire/${id}.tree.json`) as LineTree

  it('the committed tree equals the tree rebuilt from snapshot + names + engine record', () => {
    const rebuilt = JSON.parse(JSON.stringify(buildLineTree(config, snapshot, book, record))) as unknown
    expect(rebuilt).toEqual(stored)
  })

  it('the engine record uses the D44 budget and the tree files are under 2.5 MB (T-707: engine continuation, cap set by its criteria; was 2 MB, T-705)', () => {
    expect(record.budget).toMatchObject({ depth: 16, nodes: 1_500_000, multiPv: 3, clearHash: true })
    for (const f of [`data/repertoire/${id}.tree.json`, `data/repertoire/${id}.engine.json`]) {
      expect(readFileSync(new URL(`../../${f}`, import.meta.url)).length).toBeLessThan(2_500_000)
    }
  })

  it('every root-to-leaf path replays legally with chess.js', () => {
    const paths = rootToLeafPaths(stored)
    expect(paths.length).toBeGreaterThan(0)
    for (const path of paths) {
      const c = new Chess()
      for (const san of path) expect(() => c.move(san), path.join(' ')).not.toThrow()
    }
  })

  it('per node the explorer games of its moves never exceed the snapshot node total', () => {
    const totals = new Map<string, number>()
    for (const x of snapshot.nodes) {
      const c = new Chess()
      for (const raw of x.play) {
        const u = standardUci(c, raw) // the snapshot writes castling as king-takes-rook
        c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u.slice(4) || undefined })
      }
      const k = normaliseFen(c.fen())
      totals.set(k, Math.max(totals.get(k) ?? 0, x.total))
    }
    for (const n of Object.values(stored.nodes)) {
      if (n.engine && n.total === 0 && !n.inSnapshot) {
        // T-707: a position reached only by Stockfish's line carries no explorer data (games 0), even when
        // the snapshot happens to hold that position through a path the tree does not take.
        expect(n.moves.every((m) => m.games === 0)).toBe(true)
        continue
      }
      expect(n.inSnapshot).toBe(totals.has(n.key))
      if (n.inSnapshot) expect(n.total).toBe(totals.get(n.key))
      expect(n.moves.reduce((s, m) => s + m.games, 0)).toBeLessThanOrEqual(n.total)
    }
  })

  it('the tree has line items and the root reach weight is 1', () => {
    expect(stored.items.length).toBeGreaterThan(0)
    expect(stored.nodes[stored.rootKey].w).toBe(1)
    const maxMove = Math.max(...stored.items.map((i) => i.moveNumber))
    const disagrees = stored.items.filter((i) => i.engineDisagrees).length
    console.log(`T-402 ${id}: nodes ${Object.keys(stored.nodes).length}, items ${stored.items.length}, engineDisagrees ${disagrees}, max move number ${maxMove}`)
  })
})
