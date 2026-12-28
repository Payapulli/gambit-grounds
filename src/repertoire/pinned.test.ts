import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LocalStorageProgressStore } from '../progress/localStorage'
import { InMemoryProgressStore } from '../progress/memory'
import type { ProgressStore } from '../progress/store'
import { FakeStorage } from '../progress/testSupport'
import { parseProgress } from '../progress/exportImport'
import { planPath, planSession } from './daily'
import { getOrCreateDailySession, progressSnapshot, type Clock } from './dailySession'
import type { LineTree } from './types'

/** T-702: the pinned focus line (store section + planner). Synthetic pins on the committed trees. */

const loadTree = (id: string): LineTree =>
  JSON.parse(readFileSync(new URL(`../../data/repertoire/${id}.tree.json`, import.meta.url), 'utf8')) as LineTree
const VIENNA = loadTree('vienna')
const KID = loadTree('kings-indian')
const TREES = [VIENNA, KID]
const at = (y: number, mo: number, d: number): Clock => () => new Date(y, mo - 1, d, 12, 0)

/** A path from the root through the tree, following the first move at each node, as SAN from the initial position. */
function walk(tree: LineTree, plies: number): string[] {
  const out = [...tree.nodes[tree.rootKey].line]
  let n = tree.nodes[tree.rootKey]
  for (let i = 0; i < plies; i++) {
    const m = n.moves.find((x) => !x.repeats)
    if (!m) break
    out.push(m.san)
    n = tree.nodes[m.to]
  }
  return out
}

const impls: [string, () => ProgressStore][] = [
  ['InMemoryProgressStore', () => new InMemoryProgressStore()],
  ['LocalStorageProgressStore', () => new LocalStorageProgressStore(new FakeStorage())],
]

for (const [name, make] of impls) {
  describe(`pinned lines (${name})`, () => {
    it('starts empty with no section, stores, copies, undoes and round-trips', () => {
      const s = make()
      expect(s.getPinnedLines()).toEqual({})
      expect('pinnedLines' in JSON.parse(s.exportProgress())).toBe(false)
      s.setPinnedLine('vienna', ['e4', 'e5', 'Nc3'])
      const got = s.getPinnedLines()
      got.vienna.push('x')
      expect(s.getPinnedLines()).toEqual({ vienna: ['e4', 'e5', 'Nc3'] })
      const parsed = parseProgress(s.exportProgress())
      expect(parsed.ok && parsed.doc.pinnedLines).toEqual({ vienna: ['e4', 'e5', 'Nc3'] })
      s.setPinnedLine('vienna', null)
      expect(s.getPinnedLines()).toEqual({})
      expect('pinnedLines' in JSON.parse(s.exportProgress())).toBe(false)
    })

    it('rejects a malformed line and changes nothing', () => {
      const s = make()
      s.setPinnedLine('vienna', ['e4'])
      expect(() => s.setPinnedLine('vienna', [])).toThrow()
      expect(() => s.setPinnedLine('vienna', ['e4 e5'])).toThrow()
      expect(s.getPinnedLines()).toEqual({ vienna: ['e4'] })
    })
  })
}

describe('planner follows a pinned line', () => {
  it('planPath follows the pinned plies first and keeps the plan valid', () => {
    const line = walk(VIENNA, 6)
    const root = VIENNA.nodes[VIENNA.rootKey]
    const plan = planPath(VIENNA, {}, '2026-12-25', 5, () => 0.5, {}, line)
    expect(plan.moves.slice(0, 6)).toEqual(line.slice(root.line.length))
    expect(plan.targetLength).toBeGreaterThanOrEqual(5)
    expect(plan.itemKeys.length).toBeLessThanOrEqual(plan.targetLength)
  })

  it('without a pin the plan is unchanged', () => {
    const a = planPath(VIENNA, {}, '2026-12-25', 6, () => 0.3)
    const b = planPath(VIENNA, {}, '2026-12-25', 6, () => 0.3, {}, [])
    expect(b).toEqual(a)
  })

  it('a pinned opening is always in the session, in the normal order position', () => {
    for (const day of ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23']) {
      const s = planSession(TREES, progressSnapshot(new InMemoryProgressStore(), TREES), day, {}, { [KID.opening.id]: walk(KID, 4) })
      expect(s.openings).toContain(KID.opening.id)
      expect(Object.keys(s.plans).sort()).toEqual([...s.openings].sort())
    }
  })

  it('getOrCreateDailySession uses the pin once and consumes it', () => {
    const store = new InMemoryProgressStore()
    store.setSettings({ unusualReplies: 'off' })
    const line = walk(KID, 6)
    store.setPinnedLine(KID.opening.id, line)
    const s = getOrCreateDailySession(store, TREES, at(2026, 12, 25))
    const root = KID.nodes[KID.rootKey]
    expect(s.openings).toContain(KID.opening.id)
    expect(s.plans[KID.opening.id].moves.slice(0, 6)).toEqual(line.slice(root.line.length))
    expect(store.getPinnedLines()).toEqual({})
  })

  it('a pin for an unknown opening is ignored and kept', () => {
    const store = new InMemoryProgressStore()
    store.setSettings({ unusualReplies: 'off' })
    store.setPinnedLine('not-an-opening', ['e4'])
    getOrCreateDailySession(store, TREES, at(2026, 12, 25))
    expect(store.getPinnedLines()).toEqual({ 'not-an-opening': ['e4'] })
  })
})
