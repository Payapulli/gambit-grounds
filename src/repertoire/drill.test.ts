import { readFileSync } from 'node:fs'
import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import type { MoveClass } from '../coach/classify'
import { normaliseFen } from '../openings/book'
import { InMemoryProgressStore } from '../progress/memory'
import { getOrCreateDailySession } from './dailySession'
import { DrillController, expectedMoves, type DrillJudge, type JudgeAnswer, type JudgeRequest } from './drill'
import { addDays, initialRating, scheduleAttempt, updateOverallRating, updateRating } from './strength'
import type { LineTree } from './types'

const loadTree = (id: string): LineTree =>
  JSON.parse(readFileSync(new URL(`../../data/repertoire/${id}.tree.json`, import.meta.url), 'utf8')) as LineTree
const VIENNA = loadTree('vienna')
const KID = loadTree('kings-indian')
const TREES = [VIENNA, KID]
const NOW = new Date(2026, 11, 25, 10, 0, 0) // local 2026-12-25
const TODAY = '2026-12-25'
const clock = () => NOW

/** Fake engine judge: class per UCI (default 'good'), records requests and prefetches. */
class FakeJudge implements DrillJudge<string> {
  requests: JudgeRequest[] = []
  prefetched: string[] = []
  classes = new Map<string, MoveClass | null>()
  hold: ((a: JudgeAnswer<string>) => void) | null = null
  holdNext = false
  fail = false
  judge(req: JudgeRequest): Promise<JudgeAnswer<string>> {
    this.requests.push(req)
    if (this.fail) return Promise.reject(new Error('engine down'))
    const cls = this.classes.has(req.uci) ? (this.classes.get(req.uci) as MoveClass | null) : 'good'
    const answer = { engineClass: cls, detail: `explanation of ${req.san}` }
    if (this.holdNext) {
      this.holdNext = false
      return new Promise((r) => (this.hold = r))
    }
    return Promise.resolve(answer)
  }
  prefetch(fen: string): void {
    this.prefetched.push(fen)
  }
}

function setup() {
  const store = new InMemoryProgressStore()
  store.setSettings({ unusualReplies: 'off' }) // these tests drill the ungrafted trees; unusual drills: unusualDrill.test.ts (T-662)
  const session = getOrCreateDailySession(store, TREES, clock)
  const judge = new FakeJudge()
  const begin = (tree: LineTree) => DrillController.begin(tree.opening.id, { store, tree, judge, clock })
  return { store, session, judge, begin }
}

const itemAt = (tree: LineTree, fen: string) => tree.items.find((i) => i.key === normaliseFen(fen))!

function uciOfSan(fen: string, san: string): string {
  const m = new Chess(fen).move(san)
  return `${m.from}${m.to}${m.promotion ?? ''}`
}

/** A legal move that is not accepted at the position (not a capture, to keep it quiet). */
function nonAccepted(tree: LineTree, fen: string): string {
  const item = itemAt(tree, fen)
  const m = new Chess(fen).moves({ verbose: true }).find((x) => !item.accepted.includes(x.san) && x.san !== item.main)
  if (!m) throw new Error('no non-accepted move')
  return `${m.from}${m.to}${m.promotion ?? ''}`
}

async function playMainToEnd(d: DrillController<string>, tree: LineTree): Promise<void> {
  while (d.phase === 'your-turn') {
    const item = itemAt(tree, d.fen)
    expect(await d.play(uciOfSan(d.fen, item.main))).not.toBeNull()
  }
}

describe('DrillController (T-406)', () => {
  it('starts at the initial position, auto-plays the start moves and the planned replies, oriented to your colour', () => {
    const { session, judge, begin } = setup()
    for (const tree of TREES) {
      const d = begin(tree)
      expect(d.colour).toBe(tree.opening.colour)
      expect(d.attempt).toBe(0)
      const start = tree.opening.start
      expect(d.line.slice(0, start.length).map((p) => [p.san, p.by])).toEqual(start.map((s) => [s, 'start']))
      expect(d.line[0].before).toBe(new Chess().fen())
      // after the start moves, only opponent replies until your turn, and they follow the plan
      const after = d.line.slice(start.length)
      expect(after.every((p) => p.by === 'opponent')).toBe(true)
      expect(after.map((p) => p.san)).toEqual(session.plans[tree.opening.id].moves.slice(0, after.length))
      expect(d.phase).toBe('your-turn')
      expect(new Chess(d.fen).turn()).toBe(tree.opening.colour === 'white' ? 'w' : 'b')
      expect(judge.prefetched).toContain(d.fen)
    }
  })

  it('a drill of main moves: all correct, ends at N or the tree end, saves attempts, schedules items and updates the opening rating once', async () => {
    const { store, session, judge, begin } = setup()
    const d = begin(VIENNA)
    await playMainToEnd(d, VIENNA)
    expect(d.phase).toBe('done')
    const plan = session.plans.vienna
    expect(d.yourMoves).toBe(plan.itemKeys.length)
    expect(d.yourMoves).toBeLessThanOrEqual(plan.targetLength)
    expect(d.line.map((p) => p.san)).toEqual([...VIENNA.opening.start, ...plan.moves])
    expect(d.results.every((r) => r.result === 'correct' && r.detail === `explanation of ${r.playedSan}`)).toBe(true)
    expect(judge.requests).toHaveLength(d.yourMoves)
    const attempts = store.getAttempts('vienna')
    expect(attempts).toHaveLength(d.yourMoves)
    attempts.forEach((a, i) => {
      expect(a).toEqual({
        openingId: 'vienna',
        itemKey: plan.itemKeys[i],
        movePlayed: d.results[i].playedSan,
        expected: expectedMoves(d.results[i].item),
        result: 'correct',
        timestamp: NOW.getTime(),
      })
    })
    for (const k of plan.itemKeys) expect(store.getItemState('vienna', k)).toEqual(scheduleAttempt(null, 'correct', TODAY))
    expect(store.getItemState('vienna', plan.itemKeys[0])).toEqual({ box: 1, lastSeen: TODAY, nextDue: addDays(TODAY, 1) })
    const want = updateRating(initialRating(), d.results.map((r) => ({ difficulty: r.difficulty, score: 1 })))
    expect(store.getRatings().openings.vienna).toEqual(want)
    const s = store.getSession()!
    expect(s.completedOpenings).toEqual(['vienna'])
    expect(s.completed).toBe(false)
    expect(s.drills).toHaveLength(1)
    expect(s.drills![0]).toMatchObject({ openingId: 'vienna', attempt: 0, ratingBefore: 1000, ratingAfter: want.rating })
    expect(s.drills![0].moves.map((m) => m.itemKey)).toEqual(plan.itemKeys)
    // overall is updated only when the session completes
    expect(store.getRatings().overall).toEqual(initialRating())
    expect(d.summary?.overallChange).toBeNull()
  })

  it('scheduling and ratings change only at drill end; attempts are saved at once', async () => {
    const { store, begin } = setup()
    const d = begin(VIENNA)
    const item = itemAt(VIENNA, d.fen)
    await d.play(uciOfSan(d.fen, item.main))
    expect(store.getAttempts()).toHaveLength(1)
    expect(store.getItemStates('vienna')).toEqual({})
    expect(store.getRatings().openings.vienna).toBeUndefined()
  })

  // T-609 (supersedes T-601 "the line stops"): a missed move stays on the board until Continue, then it is taken back and the correct line goes on.
  for (const cls of ['mistake', 'good'] as const) {
    const want = cls === 'mistake' ? 'mistake' : 'playable'
    it(`a ${want} move stays on the board, then Continue takes it back and the correct line is played to its end (T-609)`, async () => {
      const { store, judge, begin } = setup()
      const d = begin(VIENNA)
      const fen = d.fen
      const item = itemAt(VIENNA, fen)
      const bad = nonAccepted(VIENNA, fen)
      judge.classes.set(bad, cls)
      const plies = d.line.length
      const r = (await d.play(bad))!
      expect(r.result).toBe(want)
      expect(r.expected).toEqual(item.accepted)
      expect(r.expected[0]).toBe(item.main)
      expect(r.continuedWith).toBeNull()
      expect(r.stopped).toBe(true)
      // your move is the last ply on the board; nothing was played after it
      expect(d.line).toHaveLength(plies + 1)
      expect(d.line[plies]).toMatchObject({ uci: bad, san: r.playedSan, by: 'you', before: fen })
      expect(d.line.filter((p) => p.before === fen).map((p) => p.by)).toEqual(['you'])
      expect(d.fen).toBe(d.line[plies].after)
      // T-609: the drill waits for Continue; the board takes no more moves meanwhile
      expect(d.phase).toBe('correcting')
      expect(d.correctionSan).toBe(item.main)
      expect(d.yourMoves).toBe(1)
      expect(await d.play(uciOfSan(d.fen, new Chess(d.fen).moves()[0]))).toBeNull()
      expect(store.getAttempts()).toHaveLength(1)
      expect(store.getAttempts()[0]).toMatchObject({ result: want, expected: item.accepted, movePlayed: r.playedSan })
      expect(store.getSession()!.completedOpenings).toEqual([])
      // Continue: the move is taken back (visibly), the main move is played as a correction, then the opponent replies
      d.continueAfterMiss()
      expect(d.takeBack).toEqual({ wrongSan: r.playedSan, correctSan: item.main })
      expect(d.line[plies]).toMatchObject({ san: item.main, by: 'correction', before: fen })
      expect(d.line.filter((p) => p.before === fen).map((p) => p.san)).toEqual([item.main])
      expect(d.line.some((p) => p.san === r.playedSan && p.before === fen)).toBe(false)
      expect(d.yourMoves).toBe(1) // the correction is not counted as your move
      expect(store.getAttempts()).toHaveLength(1)
      // the rest of the correct line is played to its end; the missed item keeps its result, once
      await playMainToEnd(d, VIENNA)
      expect(d.phase).toBe('done')
      expect(d.results[0]).toMatchObject({ result: want, stopped: true })
      expect(d.results.slice(1).every((x) => x.result === 'correct')).toBe(true)
      const s = store.getSession()!
      expect(s.completedOpenings).toEqual(['vienna'])
      expect(s.drills![0].moves[0]).toMatchObject({ itemKey: item.key, result: want })
      // the recorded line is the corrected one: the taken-back move is not in it
      expect(s.drills![0].line[plies]).toBe(item.main)
      expect(store.getItemState('vienna', item.key)).toEqual(scheduleAttempt(null, want, TODAY))
      expect(store.getRatings().openings.vienna).toBeDefined()
    })
  }

  it('a miss on the last move of the line is corrected and then the drill ends (T-609)', async () => {
    const { store, begin } = setup()
    const d = begin(VIENNA)
    // play main moves until the last move of the plan, then miss it
    while (d.phase === 'your-turn') {
      if (d.yourMoves === d.targetLength - 1) break
      await d.play(uciOfSan(d.fen, itemAt(VIENNA, d.fen).main))
    }
    if (d.phase !== 'your-turn') return // the tree ended before the target: nothing to miss at the end
    await d.play(nonAccepted(VIENNA, d.fen))
    expect(d.phase).toBe('correcting')
    d.continueAfterMiss()
    expect(d.phase).toBe('done')
    expect(d.takeBack).not.toBeNull()
    expect(store.getSession()!.completedOpenings).toEqual(['vienna'])
  })

  it('reloading mid-correction resumes with the missed move on the board, and a reload after Continue repeats the correction (T-609)', async () => {
    const { store, judge, begin } = setup()
    const d = begin(VIENNA)
    const bad = nonAccepted(VIENNA, d.fen)
    judge.classes.set(bad, 'blunder')
    const r = (await d.play(bad))!
    const reloaded = begin(VIENNA)
    expect(reloaded.phase).toBe('correcting')
    expect(reloaded.line.at(-1)).toMatchObject({ san: r.playedSan, by: 'you' })
    expect(store.getAttempts()).toHaveLength(1)
    reloaded.continueAfterMiss()
    const item = itemAt(VIENNA, r.fenBefore)
    expect(reloaded.line.some((p) => p.by === 'correction' && p.san === item.main)).toBe(true)
    // reload after the correction: the line shows the correction, not the wrong move, and the same replies
    const again = begin(VIENNA)
    expect(again.phase).toBe('your-turn')
    expect(again.line.map((p) => p.san)).toEqual(reloaded.line.map((p) => p.san))
    expect(again.line.some((p) => p.san === r.playedSan && p.before === r.fenBefore)).toBe(false)
    expect(store.getAttempts()).toHaveLength(1)
  })

  it('a missed move lists the correct moves (main first) and the other playable moves from engine and explorer data (T-601)', async () => {
    const store = new InMemoryProgressStore()
    getOrCreateDailySession(store, TREES, clock)
    const judge = new FakeJudge()
    // the first position you face (same day, same plan), for a fake recorded engine search there
    const first = (() => {
      const s2 = new InMemoryProgressStore()
      getOrCreateDailySession(s2, TREES, clock)
      return DrillController.begin('vienna', { store: s2, tree: VIENNA, judge: new FakeJudge(), clock }).fen
    })()
    const item = itemAt(VIENNA, first)
    const node = VIENNA.nodes[item.key]
    const legal = new Chess(first).moves({ verbose: true })
    const notCand = legal.filter((m) => !node.candidates.some((c) => c.san === m.san))
    const [e1, e2, e3] = notCand
    const cp = (n: number) => ({ cp: n })
    const sign = VIENNA.opening.colour === 'white' ? 1 : -1
    const line = (m: (typeof legal)[number], stm: number) => ({ uci: `${m.from}${m.to}`, san: m.san, scoreStm: cp(stm), score: cp(sign * stm), pv: [m.san] })
    const mainMove = legal.find((m) => m.san === item.main)!
    const engine = {
      positions: {
        [item.key]: { fen: first, depth: 16, lines: [line(mainMove, 40), line(e1, 0), line(e2, -11), line(e3, -30)] },
      },
    }
    const d = DrillController.begin('vienna', { store, tree: VIENNA, judge, clock, engine })
    expect(d.fen).toBe(first)
    // play a move that is neither accepted, a candidate nor an engine line
    const bad = notCand.find((m) => ![e1, e2, e3].includes(m))!
    judge.classes.set(`${bad.from}${bad.to}`, 'blunder')
    const r = (await d.play(`${bad.from}${bad.to}`))!
    expect(r.result).toBe('mistake')
    expect(r.expected[0]).toBe(item.main)
    const sans = r.alternatives.map((a) => a.san)
    // engine lines within 50 cp of the best (40): e1 (0, loss 40) yes; e2 (-11, loss 51) no; e3 no; the main move is already listed
    expect(sans[0]).toBe(e1.san)
    expect(sans).not.toContain(e2.san)
    expect(sans).not.toContain(e3.san)
    expect(sans).not.toContain(item.main)
    // explorer candidates not accepted follow, most played first, each with its share
    const others = node.candidates.filter((c) => !item.accepted.includes(c.san))
    expect(sans.slice(1)).toEqual([...others].sort((a, b) => b.share - a.share || b.games - a.games).map((c) => c.san))
    for (const a of r.alternatives.slice(1)) {
      const c = node.candidates.find((x) => x.san === a.san)!
      expect(a.sharePct).toBe(Math.round(c.share * 1000) / 10)
    }
    expect(r.alternatives[0]).toMatchObject({ evalLabel: '0.0', sharePct: null, source: 'engine' })
    // no duplicates, never the played move, never a correct move
    expect(new Set(sans).size).toBe(sans.length)
    expect(sans).not.toContain(r.playedSan)
    for (const c of r.expected) expect(sans).not.toContain(c)
  })

  it('a correct move has no alternatives list and continues (T-601)', async () => {
    const { begin } = setup()
    const d = begin(VIENNA)
    const r = (await d.play(uciOfSan(d.fen, itemAt(VIENNA, d.fen).main)))!
    expect(r.result).toBe('correct')
    expect(r.stopped).toBe(false)
    expect(r.alternatives).toEqual([])
  })

  // T-607 (D51): inaccuracy is playable ("a little worse"); only mistake and blunder are mistakes.
  it('a non-accepted move the engine rates good, book or inaccuracy is playable; mistake/blunder are mistakes; unevaluated is playable', async () => {
    const cases: [MoveClass | null, string][] = [
      ['good', 'playable'],
      ['book', 'playable'],
      [null, 'playable'],
      ['inaccuracy', 'playable'],
      ['mistake', 'mistake'],
      ['blunder', 'mistake'],
    ]
    for (const [cls, want] of cases) {
      const { store, judge, begin } = setup()
      const d = begin(VIENNA)
      const bad = nonAccepted(VIENNA, d.fen)
      judge.classes.set(bad, cls)
      const r = (await d.play(bad))!
      expect(r.result, String(cls)).toBe(want)
      // the stored attempt and the drill record carry the same result, scored with the unchanged M4 values
      expect(r.score).toBe(want === 'playable' ? 0.5 : 0)
      expect(store.getAttempts()[0].result).toBe(want)
      d.continueAfterMiss()
      await playMainToEnd(d, VIENNA)
      expect(store.getSession()!.drills![0].moves[0].result).toBe(want)
      expect(store.getItemState('vienna', r.item.key)).toEqual(scheduleAttempt(null, want as 'playable' | 'mistake', TODAY))
    }
  })

  it('an inaccuracy updates the opening rating as playable (score 0.5), a blunder as mistake (score 0) (T-607)', async () => {
    for (const [cls, score] of [
      ['inaccuracy', 0.5],
      ['blunder', 0],
    ] as const) {
      const { store, judge, begin } = setup()
      const d = begin(VIENNA)
      const bad = nonAccepted(VIENNA, d.fen)
      judge.classes.set(bad, cls)
      const r = (await d.play(bad))!
      d.continueAfterMiss()
      await playMainToEnd(d, VIENNA)
      expect(r.score).toBe(score)
      expect(store.getRatings().openings.vienna).toEqual(updateRating(initialRating(), d.results.map((x) => ({ difficulty: x.difficulty, score: x.score }))))
    }
  })

  it('a non-accepted explorer move with share >= 5 % is playable even when the engine calls it a mistake; below 5 % it stays a mistake (T-607)', async () => {
    // SYNTHETIC tree copy: one quiet non-candidate move of the first position is given exactly 5 % (and, in a second copy,
    // one game less than 5 %) of the node's games as a non-accepted candidate. Test data for the rule, not a chess claim.
    const first = setup().begin(VIENNA).fen
    const item = itemAt(VIENNA, first)
    const node = VIENNA.nodes[item.key]
    const legal = new Chess(first).moves({ verbose: true })
    const quiet = legal.find((m) => !m.captured && !node.candidates.some((c) => c.san === m.san) && !item.accepted.includes(m.san))!
    const uci = `${quiet.from}${quiet.to}`
    const atFive = Math.ceil((node.total * 5) / 100)
    for (const [games, want] of [
      [atFive, 'playable'],
      [atFive - 1, 'mistake'],
    ] as const) {
      const tree = structuredClone(VIENNA)
      tree.nodes[item.key].candidates.push({ san: quiet.san, uci, games, share: games / node.total, engineRank: null, scoreStm: null, accepted: false })
      const store = new InMemoryProgressStore()
      getOrCreateDailySession(store, [tree, KID], clock)
      const judge = new FakeJudge()
      judge.classes.set(uci, 'mistake')
      const d = DrillController.begin('vienna', { store, tree, judge, clock })
      expect(d.fen).toBe(first)
      const r = (await d.play(uci))!
      expect(r.engineClass).toBe('mistake')
      expect(r.result, `${games} of ${node.total} games`).toBe(want)
    }
  })

  it('an accepted move is correct whatever the engine class, and an accepted non-main move continues in its branch', async () => {
    const { judge, begin } = setup()
    const d = begin(VIENNA)
    const item = itemAt(VIENNA, d.fen)
    const other = item.accepted.find((s) => s !== item.main)
    expect(other).toBeDefined()
    const uci = uciOfSan(d.fen, other!)
    judge.classes.set(uci, 'inaccuracy')
    const r = (await d.play(uci))!
    expect(r.result).toBe('correct')
    expect(r.continuedWith).toBe(other)
    expect(d.line.find((p) => p.by === 'you')?.san).toBe(other)
  })

  it('a judge failure counts as not evaluated (playable unless accepted)', async () => {
    const { judge, begin } = setup()
    judge.fail = true
    const d = begin(VIENNA)
    const r = (await d.play(nonAccepted(VIENNA, d.fen)))!
    expect(r.engineClass).toBeNull()
    expect(r.result).toBe('playable')
  })

  it('ignores illegal moves and moves while judging; shows the pending move on the board', async () => {
    const { judge, begin } = setup()
    const d = begin(VIENNA)
    const fen = d.fen
    expect(await d.play('e2e5')).toBeNull()
    expect(d.phase).toBe('your-turn')
    judge.holdNext = true
    const item = itemAt(VIENNA, fen)
    const uci = uciOfSan(fen, item.main)
    const p = d.play(uci)
    expect(d.phase).toBe('judging')
    expect(d.pending?.uci).toBe(uci)
    expect(d.fen).not.toBe(fen)
    expect(await d.play(uci)).toBeNull()
    judge.hold!({ engineClass: 'good', detail: 'x' })
    expect((await p)?.result).toBe('correct')
    expect(d.pending).toBeNull()
  })

  it('a move whose recording throws rejects, returns to your turn with nothing saved, and can be played again (T-416)', async () => {
    const store = new InMemoryProgressStore()
    let failIn = 0
    const flaky = () => {
      if (failIn > 0 && --failIn === 0) throw new Error('clock failed')
      return NOW
    }
    getOrCreateDailySession(store, TREES, flaky)
    const d = DrillController.begin('vienna', { store, tree: VIENNA, judge: new FakeJudge(), clock: flaky })
    const fen = d.fen
    const uci = uciOfSan(fen, itemAt(VIENNA, fen).main)
    const plies = d.line.length
    failIn = 1 // the timestamp of this move
    await expect(d.play(uci)).rejects.toThrow('clock failed')
    expect(d.phase).toBe('your-turn')
    expect(d.pending).toBeNull()
    expect(d.fen).toBe(fen)
    expect(d.line).toHaveLength(plies)
    expect(d.yourMoves).toBe(0)
    expect(store.getAttempts()).toEqual([])
    // the retry plays the same move again, once
    expect((await d.play(uci))?.result).toBe('correct')
    expect(store.getAttempts()).toHaveLength(1)
  })

  it('a failed drill end (rolled back) can be retried with retryFinish (T-416)', async () => {
    const store = new InMemoryProgressStore()
    // This test drills the ungrafted tree, so the plan must be a tree path (as in setup()). With unusual
    // replies on, the 2026-12-25 plan takes 2...h5, the walker leaves the plan and the drill length no
    // longer equals the planned item count (exposed by the T-705 deeper tree).
    store.setSettings({ unusualReplies: 'off' })
    let failIn = 0
    const flaky = () => {
      if (failIn > 0 && --failIn === 0) throw new Error('clock failed')
      return NOW
    }
    getOrCreateDailySession(store, TREES, flaky)
    const d = DrillController.begin('vienna', { store, tree: VIENNA, judge: new FakeJudge(), clock: flaky })
    expect(d.finishPending).toBe(false)
    d.retryFinish() // a no-op while the drill runs
    expect(d.phase).toBe('your-turn')
    let last: Promise<unknown> | null = null
    while (d.phase === 'your-turn') {
      const uci = uciOfSan(d.fen, itemAt(VIENNA, d.fen).main)
      // fail the drill end only: the move's own timestamp (call 1) works, the end (call 2) throws
      const ending = d.yourMoves + 1 === store.getSession()!.plans.vienna.itemKeys.length
      if (ending) failIn = 2
      last = d.play(uci)
      if (ending) await expect(last).rejects.toThrow('clock failed')
      else await last
    }
    expect(d.phase).toBe('done')
    expect(d.summary).toBeNull()
    expect(d.finishPending).toBe(true)
    expect(store.getSession()!.completedOpenings).toEqual([])
    const attempts = store.getAttempts().length
    d.retryFinish()
    expect(d.finishPending).toBe(false)
    expect(d.summary?.record.openingId).toBe('vienna')
    expect(store.getSession()!.completedOpenings).toEqual(['vienna'])
    expect(store.getAttempts()).toHaveLength(attempts)
  })

  it('a verdict arriving after the drill was left is ignored: nothing saved', async () => {
    const { store, judge, begin } = setup()
    const d = begin(VIENNA)
    judge.holdNext = true
    const p = d.play(uciOfSan(d.fen, itemAt(VIENNA, d.fen).main))
    d.dispose()
    judge.hold!({ engineClass: 'good', detail: 'x' })
    expect(await p).toBeNull()
    expect(store.getAttempts()).toEqual([])
  })

  it('a reload mid-drill resumes the same board with the same replies, and saves nothing twice (T-602)', async () => {
    const { store, judge, begin } = setup()
    const d = begin(VIENNA)
    await d.play(uciOfSan(d.fen, itemAt(VIENNA, d.fen).main))
    const fen = d.fen
    const attempts = store.getAttempts().length
    expect(attempts).toBeGreaterThan(0)
    d.dispose()
    const r = begin(VIENNA) // the page was reloaded
    expect(r.attempt).toBe(0)
    expect(r.fen).toBe(fen)
    expect(store.getAttempts()).toHaveLength(attempts)
    expect(judge).toBeDefined()
  })

  it('ratings change once (T-603): reload mid-drill, reload after the end, a double end event and a new day', async () => {
    const { store, begin } = setup()
    const d = begin(VIENNA)
    await d.play(uciOfSan(d.fen, itemAt(VIENNA, d.fen).main))
    const initial = JSON.stringify(store.getRatings())
    d.dispose()
    const mid = begin(VIENNA) // reload mid-drill
    expect(JSON.stringify(store.getRatings())).toBe(initial)
    await playMainToEnd(mid, VIENNA)
    expect(mid.phase).toBe('done')
    const rated = JSON.stringify(store.getRatings())
    expect(rated).not.toBe(initial)
    const drills = store.getSession()!.drills!.length
    // a double end event: retryFinish after a finished drill does nothing
    mid.retryFinish()
    expect(JSON.stringify(store.getRatings())).toBe(rated)
    expect(store.getSession()!.drills).toHaveLength(drills)
    // reload after the end: shows the stored result, rates nothing
    for (let i = 0; i < 3; i++) {
      const again = begin(VIENNA)
      expect(again.restored).toBe(true)
      expect(JSON.stringify(store.getRatings())).toBe(rated)
    }
    // a new day: a new session, and that day's first drill end moves the rating once
    const tomorrow = () => new Date(2026, 11, 28, 10, 0, 0) // 3 days on: an unfinished session no longer carries over
    getOrCreateDailySession(store, TREES, tomorrow)
    const next = DrillController.begin('vienna', { store, tree: VIENNA, judge: new FakeJudge(), clock: tomorrow })
    expect(next.restored).toBe(false)
    expect(JSON.stringify(store.getRatings())).toBe(rated)
    await playMainToEnd(next, VIENNA)
    const after = JSON.stringify(store.getRatings())
    expect(after).not.toBe(rated)
    next.retryFinish()
    expect(JSON.stringify(store.getRatings())).toBe(after)
  })

  it('two controllers for the same opening (two tabs) rate once (T-603)', async () => {
    const { store, begin } = setup()
    const a = begin(VIENNA)
    const b = begin(VIENNA)
    await playMainToEnd(a, VIENNA)
    const rated = JSON.stringify(store.getRatings())
    const drills = store.getSession()!.drills!.length
    await playMainToEnd(b, VIENNA)
    expect(b.phase).toBe('done')
    expect(JSON.stringify(store.getRatings())).toBe(rated)
    expect(store.getSession()!.drills).toHaveLength(drills)
  })

  it('the drill completing the session updates the overall rating once with every drill pooled; practise again does not', async () => {
    const { store, judge, begin } = setup()
    const v = begin(VIENNA)
    // one mistake in the Vienna drill
    const bad = nonAccepted(VIENNA, v.fen)
    judge.classes.set(bad, 'mistake')
    await v.play(bad)
    v.continueAfterMiss()
    await playMainToEnd(v, VIENNA)
    const k = begin(KID)
    await playMainToEnd(k, KID)
    const s = store.getSession()!
    expect(s.completed).toBe(true)
    const pooled = [v, k].map((d) => d.results.map((r) => ({ difficulty: r.difficulty, score: r.score })))
    const want = updateOverallRating(initialRating(), pooled)
    expect(store.getRatings().overall).toEqual(want)
    expect(s.overallChange).toEqual({ before: 1000, after: want.rating })
    expect(k.summary?.overallChange).toEqual({ before: 1000, after: want.rating })
    expect(k.summary?.sessionCompleted).toBe(true)
    // the mistake item is in box 1, due tomorrow
    expect(store.getItemState('vienna', v.results[0].item.key)).toMatchObject({ box: 1, nextDue: addDays(TODAY, 1) })

    // reopening a finished opening (T-602): attempt 0, its result shown again, nothing rated or saved twice
    const ratingsBefore = JSON.stringify(store.getRatings())
    const attemptsBefore = store.getAttempts().length
    const again = begin(VIENNA)
    expect(again.attempt).toBe(0)
    expect(again.restored).toBe(true)
    expect(JSON.stringify(store.getRatings())).toBe(ratingsBefore)
    expect(store.getAttempts()).toHaveLength(attemptsBefore)
    expect(store.getSession()!.drills).toHaveLength(2)
  })
})
