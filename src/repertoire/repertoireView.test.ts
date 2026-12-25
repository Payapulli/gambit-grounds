import { describe, expect, it } from 'vitest'
import kidTreeData from '../../data/repertoire/kings-indian.tree.json'
import viennaTreeData from '../../data/repertoire/vienna.tree.json'
import { lookupEcoName } from '../openings/eco'
import { InMemoryProgressStore } from '../progress/memory'
import type { ItemState } from '../progress/types'
import { formatSanLine, openingView, repertoireView } from './repertoireView'
import { addDays, displayRating, itemStrength, openingStrength } from './strength'
import type { LineTree } from './types'

const vienna = viennaTreeData as unknown as LineTree
const kid = kidTreeData as unknown as LineTree
const TODAY = '2026-12-25'

/** A store with a mix of box levels, overdue items and unattempted ones (the rest stay new). */
function seeded(): InMemoryProgressStore {
  const store = new InMemoryProgressStore()
  const items = vienna.items
  const plan: [number, ItemState][] = [
    [0, { box: 5, lastSeen: addDays(TODAY, -3), nextDue: addDays(TODAY, 27) }],
    [1, { box: 3, lastSeen: addDays(TODAY, -20), nextDue: addDays(TODAY, -13) }], // 13 days overdue
    [2, { box: 1, lastSeen: addDays(TODAY, -1), nextDue: TODAY }],
    [3, { box: 2, lastSeen: addDays(TODAY, -4), nextDue: addDays(TODAY, -1) }],
    [4, { box: 4, lastSeen: addDays(TODAY, -100), nextDue: addDays(TODAY, -86) }], // floored at half
  ]
  for (const [i, s] of plan) store.setItemState(vienna.opening.id, items[i].key, s)
  store.setOpeningRating(vienna.opening.id, { rating: 1234.6, attempted: 12 })
  return store
}

describe('repertoireView', () => {
  it('lists every opening of the trees in order with colour', () => {
    const v = repertoireView([vienna, kid], new InMemoryProgressStore(), TODAY)
    expect(v.map((o) => [o.id, o.colour])).toEqual([
      ['vienna', 'white'],
      ['kings-indian', 'black'],
    ])
  })

  it('opening strength and rating equal the T-404 functions for a seeded store', () => {
    const store = seeded()
    const v = openingView(vienna, store, TODAY)
    const states = store.getItemStates('vienna')
    expect(v.strength).toBe(Math.round(openingStrength(vienna.items, states, TODAY)))
    expect(v.rating).toBe(displayRating(1234.6))
    expect(v.rating).toBe(1235)
    // an opening with no progress: strength 0 and the starting rating
    const fresh = openingView(kid, store, TODAY)
    expect(fresh.strength).toBe(0)
    expect(fresh.rating).toBe(1000)
  })

  it('every line row equals itemStrength, lastSeen and nextDue of its item', () => {
    const store = seeded()
    const states = store.getItemStates('vienna')
    const v = openingView(vienna, store, TODAY)
    expect(v.lines).toHaveLength(vienna.items.length)
    const byKey = new Map(vienna.items.map((i) => [i.key, i]))
    for (const row of v.lines) {
      const s = states[row.key]
      expect(row.strength).toBe(Math.round(itemStrength(s, TODAY)))
      expect(row.lastSeen).toBe(s ? s.lastSeen : null)
      expect(row.nextDue).toBe(s ? s.nextDue : null)
      expect(row.w).toBe(byKey.get(row.key)!.w)
    }
    // spot values: box 5 not overdue, box 3 13 days overdue (60 - 65 floored to 30), box 4 far overdue (floor 40)
    const row = (i: number) => v.lines.find((r) => r.key === vienna.items[i].key)!
    expect(row(0).strength).toBe(100)
    expect(row(1).strength).toBe(30)
    expect(row(4).strength).toBe(40)
    expect(row(2).strength).toBe(20)
    expect(row(5).lastSeen).toBeNull() // new
    expect(row(5).strength).toBe(0)
  })

  it('sorts weakest first, ties by higher reach weight', () => {
    const v = openingView(vienna, seeded(), TODAY)
    for (let i = 1; i < v.lines.length; i++) {
      const a = v.lines[i - 1]
      const b = v.lines[i]
      expect(a.strength <= b.strength).toBe(true)
      if (a.strength === b.strength) expect(a.w >= b.w).toBe(true)
    }
    // new items (strength 0) come first, the strongest item last
    expect(v.lines[0].strength).toBe(0)
    expect(v.lines[v.lines.length - 1].strength).toBe(100)
    // unrounded order is respected: two items that round alike are not swapped by rounding
    const store = new InMemoryProgressStore()
    const [a, b] = vienna.items
    store.setItemState('vienna', a.key, { box: 2, lastSeen: addDays(TODAY, -3), nextDue: addDays(TODAY, -1) }) // 40 - 5 = 35
    store.setItemState('vienna', b.key, { box: 2, lastSeen: addDays(TODAY, -3), nextDue: addDays(TODAY, -1) })
    const w = openingView(vienna, store, TODAY).lines.filter((r) => r.strength === 35)
    expect(w.map((r) => r.key).sort()).toEqual([a.key, b.key].sort())
    expect(w[0].w).toBeGreaterThanOrEqual(w[1].w)
  })

  it('names a line by the ECO/book name where one exists, else by the moves in SAN', () => {
    const v = openingView(vienna, new InMemoryProgressStore(), TODAY)
    let named = 0
    let unnamed = 0
    for (const row of v.lines) {
      const item = vienna.items.find((i) => i.key === row.key)!
      const eco = lookupEcoName(item.fen)
      expect(row.moves).toBe(formatSanLine(item.line))
      if (eco) {
        expect(row.name).toBe(eco.name)
        expect(row.named).toBe(true)
        named++
      } else {
        expect(row.name).toBe(formatSanLine(item.line))
        expect(row.named).toBe(false)
        unnamed++
      }
    }
    expect(named).toBeGreaterThan(0)
    expect(unnamed).toBeGreaterThan(0)
  })

  it('accepts an injected name lookup', () => {
    const v = openingView(vienna, new InMemoryProgressStore(), TODAY, (fen) => (fen === vienna.items[0].fen ? 'Test name' : null))
    expect(v.lines.find((r) => r.key === vienna.items[0].key)!.name).toBe('Test name')
  })

  it('formats SAN lines', () => {
    expect(formatSanLine([])).toBe('Starting position')
    expect(formatSanLine(['e4', 'e5', 'Nc3'])).toBe('1. e4 e5 2. Nc3')
  })
})
