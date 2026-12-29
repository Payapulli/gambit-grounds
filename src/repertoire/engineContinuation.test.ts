/**
 * T-707 (D57): engine continuation past the end of the explorer data.
 *
 * Part 1 uses a HAND-MADE fixture (testFixtures.ts): the scores are invented
 * test inputs that exercise the rules, not engine analysis. Part 2 checks the
 * committed trees built with the real Stockfish searches (npm run
 * repertoire:build).
 */
import { readFileSync, statSync } from 'node:fs'
import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { InMemoryProgressStore } from '../progress/memory'
import { getOrCreateDailySession } from './dailySession'
import { DrillController, type DrillJudge, type JudgeAnswer, type JudgeRequest } from './drill'
import type { Score } from '../engine/uci'
import { normaliseFen } from '../openings/book'
import { CONTINUE_DECIDED_CP, CONTINUE_TARGET_YOUR_MOVES, TREE_FILE_MAX_BYTES } from './continuation'
import { buildLineTree, engineFensNeeded } from './tree'
import { configOf, engineOf, fenAfter, snapshotOf, type FixtureEngine } from './testFixtures'
import type { LineTree, RepertoireEngineRecord } from './types'

const cp = (n: number): Score => ({ cp: n })
const START = ['e4', 'e5']
const LINE = ['Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'd6', 'c3', 'O-O', 'h3']
/** Fixture lines per position along LINE (index = plies played after START): best first. */
const LINES: [string, Score][][] = [
  [['Nf3', cp(30)], ['Nc3', cp(20)], ['d4', cp(10)]],
  [['Nc6', cp(-30)], ['Nf6', cp(-40)], ['d6', cp(-60)]],
  [['Bb5', cp(30)], ['Bc4', cp(10)], ['d4', cp(-40)]],
  [['a6', cp(-30)], ['Nf6', cp(-35)], ['d6', cp(-50)]],
  [['Ba4', cp(30)], ['Bxc6', cp(10)], ['Bc4', cp(-40)]],
  [['Nf6', cp(-30)], ['d6', cp(-40)], ['b5', cp(-50)]],
  [['O-O', cp(30)], ['d3', cp(10)], ['Nc3', cp(-40)]],
  [['Be7', cp(-30)], ['b5', cp(-40)], ['Nxe4', cp(-45)]],
  [['Re1', cp(30)], ['Nc3', cp(10)], ['d3', cp(-40)]],
  [['b5', cp(-30)], ['d6', cp(-40)], ['O-O', cp(-50)]],
  [['Bb3', cp(30)], ['d3', cp(10)], ['Nc3', cp(-40)]],
  [['d6', cp(-30)], ['O-O', cp(-35)], ['Bb7', cp(-60)]],
  [['c3', cp(30)], ['a4', cp(10)], ['d3', cp(-40)]],
  [['O-O', cp(-30)], ['Na5', cp(-40)], ['Bg4', cp(-50)]],
  [['h3', cp(30)], ['d4', cp(10)], ['d3', cp(-40)]],
]

function record(override: Record<number, [string, Score][]> = {}, continuation = true): RepertoireEngineRecord {
  const entries: FixtureEngine[] = LINES.map((l, i) => [[...START, ...LINE.slice(0, i)], override[i] ?? l])
  const r = engineOf(entries)
  if (continuation) r.continuation = { targetYourMoves: CONTINUE_TARGET_YOUR_MOVES }
  return r
}
// The snapshot knows only the root (1.e4 e5, white to move): the book line ends after 2.Nf3.
const SNAPSHOT = snapshotOf(START, [[START, 1000, [['Nf3', 1000]]]])
const CONFIG = configOf('white', START)

describe('engine continuation rules (fixture)', () => {
  it('without the record opt-in the tree is unchanged: the line ends where the snapshot ends', () => {
    const t = buildLineTree(CONFIG, SNAPSHOT, null, record({}, false))
    const leaf = t.nodes[normaliseFen(fenAfter([...START, 'Nf3']))]
    expect(leaf.end).toBe('not-in-snapshot')
    expect(leaf.engine).toBeUndefined()
    expect(t.items).toHaveLength(1)
  })

  it('continues the leaf with Stockfish until 8 of your moves: your move = best, accepted = top 3 within 50 cp, reply = best', () => {
    const t = buildLineTree(CONFIG, SNAPSHOT, null, record())
    let key = t.rootKey
    const played: string[] = []
    let yours = 0
    while (t.nodes[key].moves.length > 0) {
      const n = t.nodes[key]
      expect(n.moves).toHaveLength(1)
      const m = n.moves[0]
      played.push(m.san)
      if (n.yours) yours++
      if (played.length > 1) {
        expect(m.engine).toBe(true)
        expect(n.engine).toBe(true)
        expect([m.games, m.share]).toEqual([0, 0])
        expect(n.name).toBeNull()
        expect(n.candidates).toEqual([])
      }
      key = m.to
    }
    expect(played).toEqual(LINE)
    expect(yours).toBe(CONTINUE_TARGET_YOUR_MOVES)
    expect(t.nodes[key].end).toBe('engine-length')
    // items: the book root plus 7 engine items with their own keys, accepted = within 50 cp, main first
    expect(t.items).toHaveLength(8)
    const engineItems = t.items.filter((i) => i.engine)
    expect(engineItems).toHaveLength(7)
    expect(t.items[0].engine).toBeUndefined()
    expect(engineItems.map((i) => i.main)).toEqual(['Bb5', 'Ba4', 'O-O', 'Re1', 'Bb3', 'c3', 'h3'])
    expect(engineItems[0].accepted).toEqual(['Bb5', 'Bc4'])
    expect(engineItems.every((i) => i.name === null && i.eco === null && !i.engineDisagrees)).toBe(true)
    expect(new Set(t.items.map((i) => i.key)).size).toBe(t.items.length)
    // reach weights follow the continuation (only path): every engine item has w 1
    expect(engineItems.every((i) => i.w === 1)).toBe(true)
  })

  it('stops on a decided position (beyond 400 cp, or mate)', () => {
    // after 5...Be7 6.Re1 the fixture says black is lost by 401 cp
    const t = buildLineTree(CONFIG, SNAPSHOT, null, record({ 9: [['b5', cp(-(CONTINUE_DECIDED_CP + 1))], ['d6', cp(-450)], ['O-O', cp(-500)]] }))
    const n = t.nodes[normaliseFen(fenAfter([...START, ...LINE.slice(0, 9)]))]
    expect(n.end).toBe('decided')
    expect(n.engine).toBe(true)
    expect(n.moves).toEqual([])
    const m = buildLineTree(CONFIG, SNAPSHOT, null, record({ 9: [['b5', { mate: -5 }], ['d6', { mate: -4 }], ['O-O', { mate: -3 }]] }))
    expect(m.nodes[n.key].end).toBe('decided')
    // exactly 400 cp is not decided
    const k = buildLineTree(CONFIG, SNAPSHOT, null, record({ 9: [['b5', cp(-CONTINUE_DECIDED_CP)], ['d6', cp(-450)], ['O-O', cp(-500)]] }))
    expect(k.nodes[n.key].end).toBeNull()
  })

  it('engineFensNeeded asks for the continuation positions one step at a time and never guesses; buildLineTree throws on missing data', () => {
    const full = record()
    const partial: RepertoireEngineRecord = { ...full, positions: {} }
    const rootKey = normaliseFen(fenAfter(START))
    partial.positions[rootKey] = full.positions[rootKey]
    let rounds = 0
    for (;;) {
      const need = engineFensNeeded(CONFIG, SNAPSHOT, partial)
      if (need.length === 0) break
      expect(need).toHaveLength(1)
      for (const f of need) partial.positions[normaliseFen(f)] = full.positions[normaliseFen(f)]
      rounds++
    }
    expect(rounds).toBe(LINE.length - 1)
    const { [normaliseFen(fenAfter([...START, ...LINE.slice(0, 5)]))]: _gone, ...rest } = full.positions
    void _gone
    expect(() => buildLineTree(CONFIG, SNAPSHOT, null, { ...full, positions: rest })).toThrow(/engine continuation, T-707/)
  })

  it('is deterministic: the same record always gives the same tree', () => {
    expect(JSON.stringify(buildLineTree(CONFIG, SNAPSHOT, null, record()))).toBe(JSON.stringify(buildLineTree(CONFIG, SNAPSHOT, null, record())))
  })
})

// ---------------------------------------------------------------------------
// The drill on an engine continuation (fixture tree): engineSwap / swapToEngineMain
// ---------------------------------------------------------------------------

class GoodJudge implements DrillJudge<string> {
  judge(req: JudgeRequest): Promise<JudgeAnswer<string>> {
    return Promise.resolve({ engineClass: 'good', detail: `about ${req.san}` })
  }
}

describe('drilling the engine continuation (fixture): another accepted engine move', () => {
  const NOW = new Date(2026, 11, 25, 10, 0, 0)
  const clock = () => NOW
  // Override at index 2 (3.Bb5 position): three moves within 50 cp, so accepted = Bb5 (main), Bc4, d4.
  const TREE = buildLineTree(CONFIG, SNAPSHOT, null, record({ 2: [['Bb5', cp(30)], ['Bc4', cp(10)], ['d4', cp(-10)]] }))
  const uciOf = (fen: string, san: string) => {
    const m = new Chess(fen).move(san)
    return `${m.from}${m.to}${m.promotion ?? ''}`
  }
  const itemAt = (fen: string) => TREE.items.find((i) => i.key === normaliseFen(fen))!

  function begin(store = new InMemoryProgressStore()) {
    getOrCreateDailySession(store, [TREE], clock)
    return { store, d: DrillController.begin(TREE.opening.id, { store, tree: TREE, judge: new GoodJudge(), clock }) }
  }

  it('the fixture item has three accepted engine moves and only the main move is an edge', () => {
    const item = TREE.items.find((i) => i.engine && i.main === 'Bb5')!
    expect(item.accepted).toEqual(['Bb5', 'Bc4', 'd4'])
    expect(TREE.nodes[item.key].moves.map((m) => m.san)).toEqual(['Bb5'])
  })

  for (const choice of ['Bc4', 'd4'] as const) {
    it(`playing the engine's ${choice === 'Bc4' ? '2nd' : '3rd'} choice (${choice}) is correct, scored on the engine item, taken back visibly, and the line goes on with the main move`, async () => {
      const { store, d } = begin()
      // 2.Nf3 (book), the opponent's 2...Nc6 (engine reply) follows.
      expect(await d.play(uciOf(d.fen, 'Nf3'))).not.toBeNull()
      expect(d.phase).toBe('your-turn')
      const item = itemAt(d.fen)
      expect(item.engine).toBe(true)
      expect(item.main).toBe('Bb5')
      const before = d.line.length
      const r = (await d.play(uciOf(d.fen, choice)))!
      expect(r.result).toBe('correct')
      expect(r.engineSwap).toBe(true)
      expect(r.stopped).toBe(false)
      expect(r.continuedWith).toBe('Bb5')
      expect(r.item.key).toBe(item.key)
      expect(r.engineClass).toBe('good')
      // scored against the engine item's own key, as a correct answer
      const attempts = store.getAttempts(TREE.opening.id)
      expect(attempts[attempts.length - 1]).toMatchObject({ itemKey: item.key, movePlayed: choice, result: 'correct' })
      // taken back visibly: your move is off the board, the main move is played as a correction, then the reply
      expect(d.takeBack).toEqual({ wrongSan: choice, correctSan: 'Bb5' })
      expect(d.line.slice(before).map((p) => [p.san, p.by])).toEqual([
        ['Bb5', 'correction'],
        ['a6', 'opponent'],
      ])
      expect(d.line.some((p) => p.san === choice)).toBe(false)
      // never the miss flow
      expect(d.phase).toBe('your-turn')
      expect(d.correctionSan).toBeNull()
      expect(itemAt(d.fen).main).toBe('Ba4')
      expect(d.outOfBook).toBe(true)
      // the next move clears the label and the line continues normally
      const next = (await d.play(uciOf(d.fen, 'Ba4')))!
      expect(next.engineSwap).toBeUndefined()
      expect(d.takeBack).toBeNull()
    })
  }

  it('continueAfterMiss does nothing after an engine swap, and a reload rebuilds the same board', async () => {
    const { store, d } = begin()
    await d.play(uciOf(d.fen, 'Nf3'))
    await d.play(uciOf(d.fen, 'Bc4'))
    const line = d.line.map((p) => [p.san, p.by])
    d.continueAfterMiss()
    expect(d.line.map((p) => [p.san, p.by])).toEqual(line)
    expect(d.results.every((r) => r.result === 'correct')).toBe(true)
    const again = DrillController.begin(TREE.opening.id, { store, tree: TREE, judge: new GoodJudge(), clock })
    expect(again.line.map((p) => [p.san, p.by])).toEqual(line)
    expect(again.results.map((r) => r.engineSwap === true)).toEqual([false, true])
  })

  it("Stockfish's main move itself is a plain correct move (no swap, no take-back)", async () => {
    const { d } = begin()
    await d.play(uciOf(d.fen, 'Nf3'))
    const r = (await d.play(uciOf(d.fen, 'Bb5')))!
    expect(r.result).toBe('correct')
    expect(r.engineSwap).toBeUndefined()
    expect(d.takeBack).toBeNull()
    expect(d.line[d.line.length - 2]).toMatchObject({ san: 'Bb5', by: 'you' })
  })
})

// ---------------------------------------------------------------------------
// The committed trees (real Stockfish data)
// ---------------------------------------------------------------------------

const IDS = ['vienna', 'kings-indian', 'caro-kann']
const treeUrl = (id: string) => new URL(`../../data/repertoire/${id}.tree.json`, import.meta.url)
const load = (id: string) => JSON.parse(readFileSync(treeUrl(id), 'utf8')) as LineTree
const engineFile = (id: string) => JSON.parse(readFileSync(new URL(`../../data/repertoire/${id}.engine.json`, import.meta.url), 'utf8')) as RepertoireEngineRecord

describe.each(IDS)('committed engine continuation: %s', (id) => {
  const tree = load(id)

  it('the tree file stays within 2.5 MB', () => {
    expect(statSync(treeUrl(id)).size).toBeLessThanOrEqual(TREE_FILE_MAX_BYTES)
  })

  it('the engine record opts in with target 8 and every engine node, edge and item is flagged, nameless and never book', () => {
    expect(engineFile(id).continuation).toEqual({ targetYourMoves: 8 })
    const nodes = Object.values(tree.nodes)
    const engineNodes = nodes.filter((n) => n.engine)
    expect(engineNodes.length).toBeGreaterThan(0)
    // positions reached by a Stockfish move (the former leaf itself was reached by a book move)
    const byEngine = new Set<string>()
    const byBook = new Set<string>([tree.rootKey])
    for (const n of nodes) {
      for (const m of n.moves) {
        if (m.engine) {
          expect(n.engine, n.key).toBe(true)
          expect([m.games, m.share]).toEqual([0, 0])
          byEngine.add(m.to)
        } else byBook.add(m.to)
      }
    }
    for (const n of nodes) {
      if (byEngine.has(n.key) && !byBook.has(n.key)) {
        expect(n.name).toBeNull()
        expect(n.eco).toBeNull()
        expect(n.candidates).toEqual([])
        expect(n.moves.every((m) => m.engine)).toBe(true)
      }
      if (n.end === 'decided' || n.end === 'engine-length') expect(n.engine).toBe(true)
    }
    const items = tree.items.filter((i) => i.engine)
    expect(items.length).toBeGreaterThan(0)
    for (const it of items) {
      const n = tree.nodes[it.key]
      expect(n.engine).toBe(true)
      expect(it.name).toBeNull()
      expect(it.main).toBe(n.engineTop![0].san)
      expect(it.accepted[0]).toBe(it.main)
      expect(it.accepted.length).toBeLessThanOrEqual(3)
    }
  })
})
