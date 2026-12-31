import { readFileSync } from 'node:fs'
import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { normaliseFen } from '../openings/book'
import { InMemoryProgressStore } from '../progress/memory'
import { validateDocument } from '../progress/validation'
import { DEFAULT_UNUSUAL_SETTING, type DailySession } from '../progress/types'
import { drillLength, MIN_PATH_YOUR_MOVES, planDrillLength, targetLength } from './daily'
import { getOrCreateDailySession } from './dailySession'
import { DrillController, type DrillJudge, type JudgeAnswer } from './drill'
import { REPERTOIRE_OPENINGS } from './openings'
import type { LineTree } from './types'
import {
  applyUnusual,
  chooseUnusualBranch,
  graftUnusual,
  planUnusual,
  planUnusualPath,
  treeForPlan,
  UNUSUAL_RATE,
  unusualDraws,
} from './unusualDrill'

/*
 * T-662 tests over the committed trees (real T-661 branches). The opponent's
 * unusual replies and the punishing lines are engine data from the committed
 * trees; nothing here invents chess content.
 */
const loadTree = (id: string): LineTree =>
  JSON.parse(readFileSync(new URL(`../../data/repertoire/${id}.tree.json`, import.meta.url), 'utf8')) as LineTree
const TREES = REPERTOIRE_OPENINGS.map((o) => loadTree(o.id))
const VIENNA = TREES.find((t) => t.opening.id === 'vienna')!

function dates(n: number): string[] {
  const out: string[] = []
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.UTC(2026, 0, 1 + i))
    out.push(d.toISOString().slice(0, 10))
  }
  return out
}
const DATES = dates(300)

describe('the unusual-replies setting', () => {
  it('defaults to Sometimes and the rates are 0, 1/3 and 1/2', () => {
    expect(DEFAULT_UNUSUAL_SETTING).toBe('sometimes')
    expect(UNUSUAL_RATE).toEqual({ off: 0, sometimes: 1 / 3, often: 1 / 2 })
    expect(new InMemoryProgressStore().getSettings()).toEqual({ unusualReplies: 'sometimes' })
  })

  it('Off never plans an unusual reply, over 300 dates and every opening', () => {
    for (const tree of TREES) for (const d of DATES) expect(chooseUnusualBranch(tree, d, 'off')).toBeNull()
  })

  it('Sometimes takes one about a third of the time and Often about a half, over 300 dates (per opening)', () => {
    for (const tree of TREES) {
      const some = DATES.filter((d) => chooseUnusualBranch(tree, d, 'sometimes')).length
      const often = DATES.filter((d) => chooseUnusualBranch(tree, d, 'often')).length
      expect(some / 300, `${tree.opening.id} sometimes`).toBeGreaterThan(0.26)
      expect(some / 300).toBeLessThan(0.41)
      expect(often / 300, `${tree.opening.id} often`).toBeGreaterThan(0.43)
      expect(often / 300).toBeLessThan(0.57)
      // every date that is unusual under Sometimes is also unusual under Often (same draw, higher rate)
      for (const d of DATES) if (chooseUnusualBranch(tree, d, 'sometimes')) expect(chooseUnusualBranch(tree, d, 'often')).not.toBeNull()
    }
  })

  it('is deterministic per date and opening', () => {
    for (const d of DATES.slice(0, 40)) {
      const a = chooseUnusualBranch(VIENNA, d, 'often')
      const b = chooseUnusualBranch(VIENNA, d, 'often')
      expect(a === null ? null : [a.from, a.san]).toEqual(b === null ? null : [b.from, b.san])
      expect(unusualDraws(d, 'vienna')).toEqual(unusualDraws(d, 'vienna'))
    }
  })

  it('prefers branches that reach at least 5 of your moves, and the plan reaches them', () => {
    for (const tree of TREES) {
      for (const d of DATES) {
        const b = chooseUnusualBranch(tree, d, 'often')
        if (!b) continue
        const reach = (tree.unusual ?? []).some((x) => x.yourMovesBefore + x.steps.length >= MIN_PATH_YOUR_MOVES)
        if (reach) expect(b.yourMovesBefore + b.steps.length).toBeGreaterThanOrEqual(MIN_PATH_YOUR_MOVES)
      }
    }
  })

  it('is stored with the progress, survives an export/import round trip, and older documents without it validate', () => {
    const store = new InMemoryProgressStore()
    store.setSettings({ unusualReplies: 'often' })
    const other = new InMemoryProgressStore()
    expect(other.importProgress(store.exportProgress()).ok).toBe(true)
    expect(other.getSettings().unusualReplies).toBe('often')
    const doc = JSON.parse(new InMemoryProgressStore().exportProgress())
    expect('settings' in doc).toBe(false)
    expect(validateDocument(doc).ok).toBe(true)
    doc.settings = { unusualReplies: 'sometimes' }
    expect(validateDocument(doc).ok).toBe(true)
    doc.settings = { unusualReplies: 'always' }
    expect(validateDocument(doc).ok).toBe(false)
  })
})

describe('planning an unusual line', () => {
  const plans = TREES.flatMap((tree) =>
    DATES.map((d) => ({ tree, d, u: planUnusual(tree, d, 'often') })).filter((x) => x.u !== null),
  )

  it('plans one for real trees, the plan reaches at least 5 of your moves where the branch allows, and follows the tree', () => {
    expect(plans.length).toBeGreaterThan(100)
    for (const { tree, u, d } of plans) {
      const { plan, branch } = u!
      expect(plan.unusual).toEqual({ from: branch.from, san: branch.san })
      expect(plan.targetLength).toBe(targetLength(d, tree.opening.id))
      expect(plan.itemKeys.length).toBeLessThanOrEqual(plan.targetLength)
      expect(plan.moves).toContain(branch.san)
      const total = Math.min(plan.targetLength, branch.yourMovesBefore + branch.steps.length)
      expect(plan.itemKeys.length).toBe(total)
      const bestReach = Math.max(...(tree.unusual ?? []).map((b) => b.yourMovesBefore + b.steps.length))
      if (bestReach >= MIN_PATH_YOUR_MOVES) expect(plan.itemKeys.length).toBeGreaterThanOrEqual(MIN_PATH_YOUR_MOVES)
      // the plan is a legal game
      const chess = new Chess()
      for (const san of [...tree.opening.start, ...plan.moves]) chess.move(san)
    }
  })

  it('applyUnusual leaves Off sessions untouched and only swaps the plans of openings that drew one', () => {
    const store = new InMemoryProgressStore()
    const base = getOrCreateDailySession(store, TREES, () => new Date(2026, 5, 1, 9))
    expect(applyUnusual(base, TREES, 'off')).toBe(base)
    const often = applyUnusual(base, TREES, 'often')
    for (const id of base.openings) {
      const tree = TREES.find((t) => t.opening.id === id)!
      const expectUnusual = planUnusual(tree, base.date, 'often') !== null
      expect(often.plans[id].unusual !== undefined).toBe(expectUnusual)
      if (!expectUnusual) expect(often.plans[id]).toEqual(base.plans[id])
    }
  })

  it('a session planned under Off has no unusual plan; under Often one appears on some day', () => {
    const planned = (setting: 'off' | 'often', d: Date): DailySession => {
      const store = new InMemoryProgressStore()
      store.setSettings({ unusualReplies: setting })
      return getOrCreateDailySession(store, TREES, () => d)
    }
    let seen = 0
    for (const d of DATES.slice(0, 40)) {
      const day = new Date(`${d}T12:00:00`)
      const off = planned('off', day)
      expect(Object.values(off.plans).every((p) => p.unusual === undefined)).toBe(true)
      seen += Object.values(planned('often', day).plans).filter((p) => p.unusual).length
    }
    expect(seen).toBeGreaterThan(0)
  })

  it('refuses a path that does not lead to the branch', () => {
    const b = VIENNA.unusual![0]
    expect(planUnusualPath(VIENNA, { ...b, from: 'nope' }, 8)).toBeNull()
  })
})

describe('the grafted tree', () => {
  it('adds the reply and the punishing line as engine-only items with their own keys, never touching the original', () => {
    for (const tree of TREES) {
      const before = JSON.stringify(tree)
      for (const b of tree.unusual ?? []) {
        const g = graftUnusual(tree, b)
        expect(g, `${tree.opening.id} ${b.san}`).not.toBeNull()
        expect(JSON.stringify(tree)).toBe(before)
        const reply = g!.nodes[b.from].moves.find((m) => m.san === b.san)!
        expect(reply.weight).toBe(0)
        expect(reply.to).toBe(b.to)
        for (const s of b.steps) {
          expect(tree.items.some((i) => i.key === s.key)).toBe(false)
          const item = g!.items.find((i) => i.key === s.key)!
          expect(item.main).toBe(s.main)
          expect(item.accepted).toEqual(s.accepted)
          expect(g!.nodes[s.key].yours).toBe(true)
        }
      }
    }
  })

  it('treeForPlan returns the original tree for a normal plan and the grafted one for an unusual plan', () => {
    expect(treeForPlan(VIENNA, { unusual: undefined })).toEqual({ tree: VIENNA, branch: null })
    const u = [...DATES].map((d) => planUnusual(VIENNA, d, 'often')).find((x) => x !== null)!
    const r = treeForPlan(VIENNA, u.plan)
    expect(r.branch).toBe(u.branch)
    expect(r.tree.items.length).toBeGreaterThan(VIENNA.items.length)
  })
})

class GoodJudge implements DrillJudge<string> {
  classFor: 'book' | 'good' = 'book'
  judge(): Promise<JudgeAnswer<string>> {
    return Promise.resolve({ engineClass: this.classFor, detail: 'x' })
  }
}

describe('an unusual drill played to the end', () => {
  const when = new Date(2026, 5, 1, 9)
  const today = '2026-06-01'
  void today

  function unusualStart(tree: LineTree) {
    // find a date on which this opening draws an unusual line under Often
    for (const d of DATES) {
      const u = planUnusual(tree, d, 'often')
      if (u) return { d, u }
    }
    throw new Error('no unusual date')
  }

  it('plays the unusual reply, scores its items like any other under their own keys, never reports book, and resumes the same line', async () => {
    const { d, u } = unusualStart(VIENNA)
    const day = new Date(`${d}T12:00:00`)
    const store = new InMemoryProgressStore()
    store.setSettings({ unusualReplies: 'often' })
    const session = getOrCreateDailySession(store, TREES, () => day)
    // force this opening's unusual plan into the stored session (the day may not have drawn Vienna)
    store.setSession({ ...session, openings: ['vienna'], plans: { vienna: u.plan }, attemptCounters: {}, completedOpenings: [], completed: false })
    const { tree, branch } = treeForPlan(VIENNA, u.plan)
    const judge = new GoodJudge()
    const begin = () => DrillController.begin('vienna', { store, tree, judge, clock: () => day, unusual: branch })
    const drill = begin()
    let guard = 0
    while (drill.phase === 'your-turn' && guard++ < 20) {
      const item = tree.items.find((i) => i.key === normaliseFen(drill.fen))!
      const m = new Chess(drill.fen).move(item.main)
      const res = await drill.play(`${m.from}${m.to}${m.promotion ?? ''}`)
      expect(res!.result).toBe('correct')
      // never "book" for an unusual item, even when the judge says so (items before the reply are ordinary)
      if (branch!.steps.some((s) => s.key === res!.item.key)) expect(res!.engineClass).toBe('good')
      else expect(res!.engineClass).toBe('book')
    }
    expect(drill.phase).toBe('done')
    expect(drill.unusualReply).toBe(branch)
    expect(drill.line.some((p) => p.san === branch!.san && p.by === 'opponent')).toBe(true)
    expect(drill.yourMoves).toBe(u.plan.itemKeys.length)
    const keys = store.getAttempts('vienna').map((a) => a.itemKey)
    expect(keys).toEqual(u.plan.itemKeys)
    for (const s of branch!.steps.slice(0, drill.yourMoves)) {
      if (u.plan.itemKeys.includes(s.key)) expect(store.getItemState('vienna', s.key)).toBeDefined()
    }
    // a reload shows the same finished line
    const again = begin()
    expect(again.restored).toBe(true)
    expect(again.line.map((p) => p.san)).toEqual(drill.line.map((p) => p.san))
    void when
  })

  it('T-707: the counter of an unusual drill shows its own N (the punishing line is built for 5), never 8; a practise-again try is a book line (max(N, 8))', async () => {
    for (const t of TREES) {
      if (!(t.unusual ?? []).length) continue
      const { d, u } = unusualStart(t)
      const id = t.opening.id
      const day = new Date(`${d}T12:00:00`)
      const store = new InMemoryProgressStore()
      store.setSettings({ unusualReplies: 'often' })
      const session = getOrCreateDailySession(store, TREES, () => day)
      store.setSession({ ...session, openings: [id], plans: { [id]: u.plan }, attemptCounters: {}, completedOpenings: [], completed: false })
      const { tree, branch } = treeForPlan(t, u.plan)
      const drill = DrillController.begin(id, { store, tree, judge: new GoodJudge(), clock: () => day, unusual: branch })
      expect(drill.targetLength, id).toBe(u.plan.targetLength)
      let guard = 0
      while (drill.phase === 'your-turn' && guard++ < 20) {
        const item = tree.items.find((i) => i.key === normaliseFen(drill.fen))!
        const m = new Chess(drill.fen).move(item.main)
        await drill.play(`${m.from}${m.to}${m.promotion ?? ''}`)
      }
      expect(drill.phase).toBe('done')
      // "Your moves: X of up to N": the line never runs past the counter, and it ends where the plan ends.
      expect(drill.yourMoves).toBe(u.plan.itemKeys.length)
      expect(drill.yourMoves).toBeLessThanOrEqual(drill.targetLength)
      // Practise again (attempt >= 1): replies are drawn by weight (the unusual reply has weight 0), so a book line.
      expect(planDrillLength(tree, u.plan, 0)).toBe(u.plan.targetLength)
      expect(planDrillLength(tree, u.plan, 1)).toBe(drillLength(u.plan.targetLength))
      // On the plain tree (branch not grafted) the walker cannot take the reply: a book line, max(N, 8).
      expect(planDrillLength(t, u.plan, 0)).toBe(drillLength(u.plan.targetLength))
      // A book plan always runs to max(N, 8).
      expect(planDrillLength(t, { targetLength: 5 }, 0)).toBe(8)
      expect(planDrillLength(t, { targetLength: 9 }, 0)).toBe(9)
    }
  })

  it('a normal drill on the same tree is not marked unusual', async () => {
    const store = new InMemoryProgressStore()
    const session = getOrCreateDailySession(store, TREES, () => new Date(2026, 5, 1, 9))
    const d = DrillController.begin(session.openings[0], {
      store,
      tree: TREES.find((t) => t.opening.id === session.openings[0])!,
      judge: new GoodJudge(),
      clock: () => new Date(2026, 5, 1, 9),
    })
    expect(d.unusualReply).toBeNull()
  })
})
