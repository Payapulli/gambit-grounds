import { readFileSync } from 'node:fs'
import { it } from 'vitest'
import { maxYourMoves } from './daily'
import type { LineTree } from './types'

const load = (id: string) => JSON.parse(readFileSync(new URL(`../../data/repertoire/${id}.tree.json`, import.meta.url), 'utf8')) as LineTree

it('explore', () => {
  for (const id of ['vienna', 'kings-indian', 'caro-kann']) {
    const tree = load(id)
    const T = 8
    const memo = new Map<string, number>()
    const cost = (key: string, y: number): number => {
      if (y >= T) return 0
      const mk = `${key}|${y}`
      if (memo.has(mk)) return memo.get(mk)!
      const n = tree.nodes[key]
      let v: number
      if (!n) v = 1e9
      else if (n.end === 'not-in-snapshot') v = T - y
      else if (n.end) v = 1e9
      else if (n.yours) v = n.moves.reduce((s, m) => s + (m.repeats ? 0 : cost(m.to, y + 1)), 0)
      else {
        const reach = n.moves.map((r) => (r.repeats ? y : y + maxYourMoves(tree, r.to)))
        const forced = n.moves.filter((_, i) => reach[i] >= T)
        if (forced.length > 0) v = forced.reduce((s, r) => s + cost(r.to, y), 0)
        else v = Math.min(...n.moves.map((r) => (r.repeats ? 1e9 : cost(r.to, y))))
      }
      memo.set(mk, v)
      return v
    }
    // all-leaves cost
    const start = tree.opening.start.length
    const root = tree.nodes[tree.rootKey]
    const yoursOf = (line: string[]) => {
      const p = line.length - start
      return root.yours ? Math.ceil(p / 2) : Math.floor(p / 2)
    }
    let all = 0
    for (const n of Object.values(tree.nodes)) if (n.end === 'not-in-snapshot' && yoursOf(n.line) < T) all += T - yoursOf(n.line)
    const size = readFileSync(new URL(`../../data/repertoire/${id}.tree.json`, import.meta.url), 'utf8').length
    console.log(id, 'mandatory own moves', cost(tree.rootKey, 0), 'all leaves own moves', all, 'size', size, 'compact', JSON.stringify(tree).length)
  }
})
