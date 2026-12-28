import { readFileSync } from 'node:fs'
import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { normaliseFen } from '../openings/book'
import { REPERTOIRE_OPENINGS } from './openings'
import type { LineTree } from './types'
import {
  mainPathOpponentNodes,
  UNUSUAL_MAX_LOSS_CP,
  UNUSUAL_MAX_PER_NODE,
  UNUSUAL_MAX_YOUR_MOVES,
  UNUSUAL_MIN_LOSS_CP,
  UNUSUAL_MIN_YOUR_MOVES,
  UNUSUAL_OPPONENT_NODES,
  UNUSUAL_TARGET_TOTAL_MOVES,
} from './unusual'

/*
 * T-661 data test over the committed trees (data/repertoire/<id>.tree.json).
 * build.test.ts already checks that each committed tree, unusual branches
 * included, equals the tree rebuilt from the committed engine record.
 */
const path = (id: string): URL => new URL(`../../data/repertoire/${id}.tree.json`, import.meta.url)

describe.each(REPERTOIRE_OPENINGS.map((o) => o.id))('unusual replies in the committed tree: %s', (id) => {
  const tree = JSON.parse(readFileSync(path(id), 'utf8')) as LineTree
  const branches = tree.unusual ?? []

  it('has at least 5 unusual branches and the tree file stays under 2.5 MB (T-707 cap; was 1.5 MB)', () => {
    expect(branches.length).toBeGreaterThanOrEqual(5)
    expect(readFileSync(path(id)).length).toBeLessThan(2_500_000)
    console.log(`T-661 ${id}: ${branches.length} unusual branches, ${branches.map((b) => `${b.san} -${b.evalLossCp}`).join(', ')}`)
  })

  it('each branch sits at one of the first 4 main-path opponent nodes, at most 3 per node, never a tree reply or a tree position', () => {
    const nodes = mainPathOpponentNodes(tree)
    expect(nodes.length).toBeLessThanOrEqual(UNUSUAL_OPPONENT_NODES)
    for (const b of branches) {
      const n = nodes.find((x) => x.node.key === b.from)
      expect(n, `${b.san} at ${b.from}`).toBeDefined()
      expect(b.opponentNode).toBe(n?.index)
      expect(b.yourMovesBefore).toBe(n?.yourMovesBefore)
      expect(tree.nodes[b.from].moves.map((m) => m.uci)).not.toContain(b.uci)
      expect(tree.nodes[b.from].moves.map((m) => m.san)).not.toContain(b.san)
      expect(tree.nodes[b.to]).toBeUndefined()
    }
    for (const n of nodes) {
      const at = branches.filter((b) => b.from === n.node.key)
      expect(at.length).toBeLessThanOrEqual(UNUSUAL_MAX_PER_NODE)
      expect(new Set(at.map((b) => b.uci)).size).toBe(at.length)
    }
  })

  it('every branch is flagged unusual with an eval loss of 80..350 cp, cp scores only (no blunder, no mate)', () => {
    for (const b of branches) {
      expect(b.unusual).toBe(true)
      expect(b.evalLossCp).toBeGreaterThanOrEqual(UNUSUAL_MIN_LOSS_CP)
      expect(b.evalLossCp).toBeLessThanOrEqual(UNUSUAL_MAX_LOSS_CP)
      expect('cp' in b.scoreStm && 'cp' in b.best.scoreStm).toBe(true)
      if ('cp' in b.scoreStm && 'cp' in b.best.scoreStm) expect(b.best.scoreStm.cp - b.scoreStm.cp).toBe(b.evalLossCp)
    }
  })

  it('punishing lines: 3..6 of your moves (reaching 5 in total where possible), main = best, accepted within 50 cp, engine-only replies, legal replay, no names', () => {
    for (const b of branches) {
      const early = b.end === 'game-over' || b.end === 'repeat'
      expect(b.steps.length).toBeLessThanOrEqual(UNUSUAL_MAX_YOUR_MOVES)
      if (!early) {
        expect(b.steps.length).toBeGreaterThanOrEqual(UNUSUAL_MIN_YOUR_MOVES)
        expect(b.yourMovesBefore + b.steps.length).toBeGreaterThanOrEqual(Math.min(UNUSUAL_TARGET_TOTAL_MOVES, b.yourMovesBefore + UNUSUAL_MAX_YOUR_MOVES))
      }
      const c = new Chess(b.fen)
      expect(normaliseFen(c.fen())).toBe(b.from)
      c.move(b.san)
      expect(normaliseFen(c.fen())).toBe(b.to)
      b.steps.forEach((s, i) => {
        expect(normaliseFen(c.fen())).toBe(s.key)
        expect(s.main).toBe(s.engineTop[0].san)
        expect(s.accepted[0]).toBe(s.main)
        for (const a of s.accepted) expect(s.engineTop.map((t) => t.san)).toContain(a)
        for (const t of s.engineTop) {
          const best = s.engineTop[0].scoreStm
          if ('cp' in t.scoreStm && 'cp' in best && t.san !== s.main) expect(s.accepted.includes(t.san)).toBe(t.scoreStm.cp >= best.cp - 50)
        }
        c.move(s.main)
        if (s.reply) {
          expect(s.reply.engineOnly).toBe(true)
          c.move(s.reply.san)
        } else expect(i).toBe(b.steps.length - 1)
        expect(Object.keys(s)).not.toContain('name')
        expect(Object.keys(s)).not.toContain('eco')
      })
      expect(Object.keys(b)).not.toContain('name')
    }
  })
})
