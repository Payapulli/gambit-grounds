import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import type { AnalyseOptions, Analysis, BotMove, Budget } from '../engine/engine'
import { GameSession, type CoachEngine } from './session'

/*
 * Session wiring of the plan tag (T-212). An auto-answering fake engine;
 * every score, best move and top-3 list is TEST DATA (not Stockfish output).
 * The user plays Black in the King's Indian Averbakh line cited in
 * data/ideas/kings-indian.json (kid-averbakh-c5); the bot's moves are scripted.
 */
const WHITE = ['d4', 'c4', 'Nc3', 'e4', 'Be2', 'Bg5']
const BLACK = ['Nf6', 'g6', 'Bg7', 'd6', 'O-O']

class AutoEngine implements CoachEngine {
  multiPvCalls: string[] = []
  constructor(
    private readonly score: (fen: string) => number,
    private readonly top: string[] | null,
  ) {}
  analyse(fen: string, _budget?: Budget, options?: AnalyseOptions): Promise<Analysis> {
    const c = new Chess(fen)
    const best = c.moves({ verbose: true })[0]
    const a: Analysis = { fen, score: { cp: this.score(fen) }, bestMove: { uci: best.lan, san: best.san }, pv: [best.san], depth: 18 }
    if (options?.multiPv && options.multiPv > 1) {
      this.multiPvCalls.push(fen)
      a.topMoves = this.top
    }
    return Promise.resolve(a)
  }
  botMove(): Promise<BotMove> {
    return Promise.reject(new Error('not used'))
  }
  cancel(): void {}
  newGame(): void {}
  dispose(): void {}
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0))
}

async function playAverbakh(engine: AutoEngine, last: string): Promise<GameSession> {
  const s = new GameSession({ createEngine: () => engine, mode: { kind: 'script', moves: WHITE, delayMs: 0 } })
  s.newGame('b')
  s.start()
  await flush()
  for (const m of [...BLACK, last]) {
    expect(s.userMove(m)).not.toBeNull()
    await flush()
  }
  return s
}

/** White-view cp: 20 everywhere, except `afterE5` after 6...e5 (test data). */
const scores = (afterE5: number) => (fen: string) => (fen.startsWith('rnbq1rk1/ppp2pbp/3p1np1/4p1B1') ? afterE5 : 20)

describe('session: plan tag and the top-3 search (T-212)', () => {
  it('off-plan ...e5 50 cp below the best, outside the top 3: one MultiPV search, "against" tag', async () => {
    const engine = new AutoEngine(scores(70), ['c5', 'Nbd7', 'h6'])
    const s = await playAverbakh(engine, 'e5')
    expect(engine.multiPvCalls).toHaveLength(1)
    const ply = s.game.moves().findIndex((m) => m.color === 'b' && m.san === 'e5') + 1
    const f = s.feedbackFor(ply)
    expect(f?.state).toBe('ready')
    if (f?.state !== 'ready') return
    expect(f.feedback.plan?.tag).toBe('against')
    expect(f.feedback.plan?.ideaId).toBe('kid-averbakh-c5')
  })

  it('off-plan ...e5 in the engine top 3: soft wording', async () => {
    const engine = new AutoEngine(scores(70), ['c5', 'e5', 'h6'])
    const s = await playAverbakh(engine, 'e5')
    const ply = s.game.moves().findIndex((m) => m.color === 'b' && m.san === 'e5') + 1
    const f = s.feedbackFor(ply)
    expect(f?.state === 'ready' && f.feedback.plan?.tag).toBe('neutral')
    expect(engine.multiPvCalls).toHaveLength(1)
  })

  it('off-plan ...e5 only 30 cp below the best: no MultiPV search, soft wording', async () => {
    const engine = new AutoEngine(scores(50), ['c5', 'Nbd7', 'h6'])
    const s = await playAverbakh(engine, 'e5')
    expect(engine.multiPvCalls).toHaveLength(0)
    const ply = s.game.moves().findIndex((m) => m.color === 'b' && m.san === 'e5') + 1
    const f = s.feedbackFor(ply)
    expect(f?.state === 'ready' && f.feedback.plan?.tag).toBe('neutral')
  })

  it('on-plan ...c5: no MultiPV search, "on plan" tag', async () => {
    const engine = new AutoEngine(() => 20, ['c5', 'Nbd7', 'h6'])
    const s = await playAverbakh(engine, 'c5')
    expect(engine.multiPvCalls).toHaveLength(0)
    const ply = s.game.moves().findIndex((m) => m.color === 'b' && m.san === 'c5') + 1
    const f = s.feedbackFor(ply)
    expect(f?.state === 'ready' && f.feedback.plan?.tag).toBe('on-plan')
  })
})
