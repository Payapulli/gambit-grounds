import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { EngineFailedError, type Analysis, type Budget } from '../engine/engine'
import { OpeningBook, viennaBook } from '../openings/book'
import { DrillFeedback } from './drillFeedback'
import type { CoachEngine } from './session'

const fenAfter = (sans: string[]) => {
  const c = new Chess()
  for (const s of sans) c.move(s)
  return c.fen()
}

/** Fake engine: White-view cp per FEN (default 20); counts requests; can fail the first N. */
class FakeEngine implements CoachEngine {
  calls: string[] = []
  constructor(
    private readonly cp: Map<string, number>,
    private failFirst = 0,
  ) {}
  analyse(fen: string, _b?: Budget, o?: { multiPv?: number }): Promise<Analysis> {
    this.calls.push(o?.multiPv ? `multipv:${fen}` : fen)
    if (this.failFirst > 0) {
      this.failFirst--
      return Promise.reject(new EngineFailedError('test crash'))
    }
    const c = new Chess(fen)
    const m = c.moves({ verbose: true })[0]
    return Promise.resolve({
      fen,
      score: { cp: this.cp.get(fen) ?? 20 },
      bestMove: { uci: `${m.from}${m.to}`, san: m.san },
      pv: [m.san],
      depth: 18,
      topMoves: o?.multiPv ? c.moves().slice(0, 3) : undefined,
    })
  }
  botMove(): never {
    throw new Error('the drill never asks the bot')
  }
  cancel(): void {}
  newGame(): void {}
  dispose(): void {}
}

const KID_ROOT = fenAfter(['d4', 'Nf6', 'c4', 'g6'])

describe('DrillFeedback (T-406)', () => {
  it('a Vienna book move is judged from the book: class book whatever the engine says; the engine is asked only for the card evals (T-607)', async () => {
    const fen = fenAfter(['e4', 'e5', 'Nc3', 'Nf6'])
    const after = fenAfter(['e4', 'e5', 'Nc3', 'Nf6', 'Bc4'])
    // the fake engine would call Bc4 a blunder; the book verdict stands
    const engines: FakeEngine[] = []
    const f = new DrillFeedback({ createEngine: () => (engines.push(new FakeEngine(new Map([[fen, 30], [after, -400]]))), engines[engines.length - 1]) })
    const a = await f.judge({ fenBefore: fen, uci: 'f1c4', san: 'Bc4' })
    expect(a.engineClass).toBe('book')
    expect(a.detail.feedback.kind).toBe('evaluated')
    expect(a.detail.feedback.sentences.length).toBeGreaterThan(0)
    expect(engines).toHaveLength(1)
    // the two searches of the card evals, then the top-3 search of the side panel (T-706)
    expect(engines[0].calls).toEqual([fen, after, `multipv:${fen}`])
    expect(a.detail.evals).toEqual({ mover: 'w', best: { cp: 30 }, played: { cp: -400 }, bestSan: new Chess(fen).moves()[0] })
  })

  it('the card evals of an engine-judged move are the two searches of the verdict (no extra search) (T-607)', async () => {
    const after = fenAfter(['d4', 'Nf6', 'c4', 'g6', 'a3'])
    const e = new FakeEngine(new Map([[KID_ROOT, 25], [after, -80]]))
    const f = new DrillFeedback({ createEngine: () => e })
    const a = await f.judge({ fenBefore: KID_ROOT, uci: 'a2a3', san: 'a3' })
    expect(a.detail.evals).toEqual({ mover: 'w', best: { cp: 25 }, played: { cp: -80 }, bestSan: new Chess(KID_ROOT).moves()[0] })
    expect(e.calls.filter((c) => !c.startsWith('multipv:'))).toEqual([KID_ROOT, after])
  })

  it('no evals when the engine gives no result (shown as not available, never guessed) (T-607)', async () => {
    const dead = new DrillFeedback({ createEngine: () => new FakeEngine(new Map(), 99) })
    const a = await dead.judge({ fenBefore: fenAfter(['e4', 'e5', 'Nc3', 'Nf6']), uci: 'f1c4', san: 'Bc4' })
    expect(a.engineClass).toBe('book')
    expect(a.detail.evals).toBeNull()
  })

  it('out of book: the existing classification and explanation; prefetch shares the search of the position', async () => {
    const after = fenAfter(['d4', 'Nf6', 'c4', 'g6', 'a3'])
    const e = new FakeEngine(new Map([[after, -400]]))
    const f = new DrillFeedback({ createEngine: () => e })
    f.prefetch(KID_ROOT)
    const a = await f.judge({ fenBefore: KID_ROOT, uci: 'a2a3', san: 'a3' })
    expect(a.engineClass).toBe('blunder')
    expect(a.detail.feedback.text.length).toBeGreaterThan(0)
    expect(e.calls.filter((c) => c === KID_ROOT)).toHaveLength(1)
    const good = await f.judge({ fenBefore: KID_ROOT, uci: 'b1c3', san: 'Nc3' })
    expect(good.engineClass).toBe('good')
  })

  it('an engine failure is retried once with a fresh engine; a second failure gives not evaluated (class null)', async () => {
    let made = 0
    // only the first engine crashes (on its first search); the replacement works
    const f = new DrillFeedback({ createEngine: () => new FakeEngine(new Map(), made++ === 0 ? 1 : 0) })
    const a = await f.judge({ fenBefore: KID_ROOT, uci: 'b1c3', san: 'Nc3' })
    expect(made).toBe(2)
    expect(a.engineClass).toBe('good')
    const dead = new DrillFeedback({ createEngine: () => new FakeEngine(new Map(), 99) })
    const b = await dead.judge({ fenBefore: KID_ROOT, uci: 'b1c3', san: 'Nc3' })
    expect(b.engineClass).toBeNull()
    expect(b.detail.feedback.kind).toBe('not-evaluated')
  })

  it('two requests waiting on a failed engine dispose only that engine; the restarted one survives (T-416)', async () => {
    const engines: { e: FakeEngine; disposed: number }[] = []
    const f = new DrillFeedback({
      createEngine: () => {
        // only the first engine crashes (on its first search); later ones work
        const e = new FakeEngine(new Map(), engines.length === 0 ? 1 : 0)
        const rec = { e, disposed: 0 }
        e.dispose = () => {
          rec.disposed++
        }
        engines.push(rec)
        return e
      },
    })
    // prefetch and judge both wait on the same search of KID_ROOT, which fails
    f.prefetch(KID_ROOT)
    const a = await f.judge({ fenBefore: KID_ROOT, uci: 'b1c3', san: 'Nc3' })
    expect(a.engineClass).toBe('good')
    expect(engines[0].disposed).toBe(1)
    // the replacement engine was not disposed, and no third engine was needed
    expect(engines.slice(1).map((r) => r.disposed)).toEqual([0])
    // the KID_ROOT search is shared after the restart too: one request on the replacement
    expect(engines[1].e.calls.filter((c) => c === KID_ROOT)).toHaveLength(1)
    f.dispose()
    expect(engines[1].disposed).toBe(1)
  })

  it('T-606: a move on a preferred repertoire line is a book move even without book data, never Mistake/Blunder', async () => {
    // A book with no lines: no move is in it, so only the preferred-line rule can make a move book.
    const empty = new OpeningBook({ ...viennaBook.data, lines: [] })
    const preferredFen = fenAfter(['e4', 'e5', 'Nc3', 'Nf6', 'f4', 'd5', 'fxe5', 'Nxe4'])
    // the fake engine would call 5.d3 a blunder (-400 after it)
    const e = new FakeEngine(
      new Map([
        [fenAfter(['e4', 'e5', 'Nc3', 'Nf6', 'f4', 'd5', 'fxe5', 'Nxe4', 'd3']), -400],
        [fenAfter(['d4', 'Nf6', 'c4', 'g6', 'a3']), -400],
      ]),
    )
    const f = new DrillFeedback({ createEngine: () => e, book: empty })
    const a = await f.judge({ fenBefore: preferredFen, uci: 'd2d3', san: 'd3' })
    expect(a.engineClass).toBe('book')
    // T-607: the engine IS asked now (for the card evals) and says -400, yet the class stays book
    expect(a.detail.evals?.played).toEqual({ cp: -400 })
    // the same drop on a move that is not on a preferred line keeps the engine verdict
    const b = await f.judge({ fenBefore: KID_ROOT, uci: 'a2a3', san: 'a3' })
    expect(b.engineClass).toBe('blunder')
  })
})

describe('DrillFeedback eval for the Daily eval bar (T-608)', () => {
  it("evalFor reads the cache only, returns the position score from White's view, and onAnalysis fires on arrival", async () => {
    const eng = new FakeEngine(new Map([[KID_ROOT, -135]]))
    const f = new DrillFeedback({ createEngine: () => eng })
    expect(f.evalFor(KID_ROOT)).toBeNull()
    let ticks = 0
    const off = f.onAnalysis(() => ticks++)
    f.prefetch(KID_ROOT)
    await new Promise((r) => setTimeout(r, 0))
    expect(f.evalFor(KID_ROOT)).toEqual({ cp: -135 })
    expect(ticks).toBe(1)
    off()
    expect(eng.calls).toEqual([KID_ROOT])
  })
})
