import { readFileSync } from 'node:fs'
import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { normaliseFen } from '../openings/book'
import { InMemoryProgressStore } from '../progress/memory'
import { getOrCreateDailySession } from './dailySession'
import { DrillController, type DrillJudge, type JudgeAnswer, type JudgeRequest } from './drill'
import type { LineTree } from './types'

/** T-653: a practice replay changes nothing in the stored progress. */
const loadTree = (id: string): LineTree =>
  JSON.parse(readFileSync(new URL(`../../data/repertoire/${id}.tree.json`, import.meta.url), 'utf8')) as LineTree
const VIENNA = loadTree('vienna')
const KID = loadTree('kings-indian')
const NOW = new Date(2026, 11, 25, 10, 0, 0)
const clock = () => NOW

class Judge implements DrillJudge<string> {
  judge(req: JudgeRequest): Promise<JudgeAnswer<string>> {
    return Promise.resolve({ engineClass: 'good', detail: req.san })
  }
}

const uciOfSan = (fen: string, san: string) => {
  const m = new Chess(fen).move(san)
  return `${m.from}${m.to}${m.promotion ?? ''}`
}
const itemAt = (tree: LineTree, fen: string) => tree.items.find((i) => i.key === normaliseFen(fen))!

function wrongMove(tree: LineTree, fen: string): string {
  const item = itemAt(tree, fen)
  const m = new Chess(fen).moves({ verbose: true }).find((x) => !item.accepted.includes(x.san) && x.san !== item.main)!
  return `${m.from}${m.to}${m.promotion ?? ''}`
}

/** Plays to the end; on every second move plays a wrong one (then continues after the miss). */
async function playOut(d: DrillController<string>, tree: LineTree, mistakes: boolean): Promise<void> {
  let n = 0
  for (let guard = 0; guard < 200 && d.phase !== 'done'; guard++) {
    if (d.phase === 'correcting') {
      d.continueAfterMiss()
      continue
    }
    if (d.phase !== 'your-turn') break
    const uci = mistakes && n % 2 === 0 ? wrongMove(tree, d.fen) : uciOfSan(d.fen, itemAt(tree, d.fen).main)
    n++
    await d.play(uci)
  }
}

describe('practice replay (T-653)', () => {
  for (const tree of [VIENNA, KID]) {
    it(`${tree.opening.id}: stored progress is byte-identical after a practice drill with mistakes`, async () => {
      const store = new InMemoryProgressStore()
      getOrCreateDailySession(store, [VIENNA, KID], clock)
      // a real drill first, so a finished day exists
      const real = DrillController.begin(tree.opening.id, { store, tree, judge: new Judge(), clock })
      await playOut(real, tree, false)
      expect(real.summary).not.toBeNull()
      const before = store.exportProgress()

      const p = DrillController.begin(tree.opening.id, { store, tree, judge: new Judge(), clock, practice: true })
      expect(p.practice).toBe(true)
      expect(p.line.map((x) => x.san)).toEqual(real.line.slice(0, p.line.length).map((x) => x.san))
      await playOut(p, tree, true)
      expect(p.phase).toBe('done')
      expect(p.summary).toBeNull()
      expect(p.finishPending).toBe(false)
      expect(p.practiceResult).not.toBeNull()
      expect(p.practiceResult!.total).toBeGreaterThan(0)
      expect(store.exportProgress()).toBe(before)
    })

    it(`${tree.opening.id}: abandoned mid-practice, and a reload, leave the store untouched and never resume the practice`, async () => {
      const store = new InMemoryProgressStore()
      getOrCreateDailySession(store, [VIENNA, KID], clock)
      const before = store.exportProgress()
      const p = DrillController.begin(tree.opening.id, { store, tree, judge: new Judge(), clock, practice: true })
      await p.play(wrongMove(tree, p.fen))
      p.dispose()
      expect(store.exportProgress()).toBe(before)
      // a reload: a new practice controller starts from the beginning, a normal one is unaffected
      const again = DrillController.begin(tree.opening.id, { store, tree, judge: new Judge(), clock, practice: true })
      expect(again.yourMoves).toBe(0)
      const real = DrillController.begin(tree.opening.id, { store, tree, judge: new Judge(), clock })
      expect(real.yourMoves).toBe(0)
    })
  }
})
