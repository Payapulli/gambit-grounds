import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import type { AnalyseOptions, Analysis, BotMove, Budget } from '../engine/engine'
import { GameSession, type CoachEngine } from './session'

/*
 * T-414: a topMoves() (MultiPV) result that arrives after the epoch changed, or
 * after a newer request for the same position, must never reach the UI state.
 * Fake engine: MultiPV requests are held until the test settles them; cancel()
 * does not reject, so the old result really arrives late. Scores and top-3
 * lists are TEST DATA. Same Averbakh line as session.plan.test.ts: after
 * 6...e5 (off plan, 50 cp below the best) the top-3 list decides the tag.
 */
const WHITE = ['d4', 'c4', 'Nc3', 'e4', 'Be2', 'Bg5']
const BLACK = ['Nf6', 'g6', 'Bg7', 'd6', 'O-O']

interface Held {
  fen: string
  resolve: (top: string[]) => void
}

class HoldingEngine implements CoachEngine {
  held: Held[] = []
  analyse(fen: string, _budget?: Budget, options?: AnalyseOptions): Promise<Analysis> {
    const c = new Chess(fen)
    const best = c.moves({ verbose: true })[0]
    const cp = fen.startsWith('rnbq1rk1/ppp2pbp/3p1np1/4p1B1') ? 70 : 20
    const base: Analysis = { fen, score: { cp }, bestMove: { uci: best.lan, san: best.san }, pv: [best.san], depth: 18 }
    if (!(options?.multiPv && options.multiPv > 1)) return Promise.resolve(base)
    return new Promise((resolve) => {
      this.held.push({ fen, resolve: (top) => resolve({ ...base, topMoves: top }) })
    })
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

async function playE5(engine: HoldingEngine): Promise<{ s: GameSession; ply: number }> {
  const s = new GameSession({ createEngine: () => engine, mode: { kind: 'script', moves: WHITE, delayMs: 0 } })
  s.newGame('b')
  s.start()
  await flush()
  for (const m of BLACK) {
    expect(s.userMove(m)).not.toBeNull()
    await flush()
  }
  expect(s.userMove('e5')).not.toBeNull()
  await flush()
  const ply = s.game.moves().findIndex((m) => m.color === 'b' && m.san === 'e5') + 1
  return { s, ply }
}

const AGAINST = ['c5', 'Nbd7', 'h6'] // e5 outside the top 3 -> "against"
const SOFT = ['c5', 'e5', 'h6'] // e5 inside the top 3 -> "neutral"

describe('session: stale topMoves() results are rejected (T-414)', () => {
  it('a result from before an epoch change (bot switched off) is dropped; only the new request decides the tag', async () => {
    const engine = new HoldingEngine()
    const { s, ply } = await playE5(engine)
    expect(engine.held).toHaveLength(1)
    expect(s.feedbackFor(ply)?.state).not.toBe('ready')

    s.setBotReplies(false) // epoch bump: the feedback is requested again
    await flush()
    expect(engine.held).toHaveLength(2)

    engine.held[0].resolve(AGAINST) // late result of the old epoch
    await flush()
    expect(s.feedbackFor(ply)?.state).not.toBe('ready') // never reaches the UI state

    engine.held[1].resolve(SOFT)
    await flush()
    const f = s.feedbackFor(ply)
    expect(f?.state).toBe('ready')
    expect(f?.state === 'ready' && f.feedback.plan?.tag).toBe('neutral')
  })

  it('an older request resolving after a newer one never overwrites the newer result', async () => {
    const engine = new HoldingEngine()
    const { s, ply } = await playE5(engine)
    s.setBotReplies(false)
    await flush()
    expect(engine.held).toHaveLength(2)

    engine.held[1].resolve(SOFT) // newer first
    await flush()
    engine.held[0].resolve(AGAINST) // older, late
    await flush()
    const f = s.feedbackFor(ply)
    expect(f?.state === 'ready' && f.feedback.plan?.tag).toBe('neutral')
  })
})
