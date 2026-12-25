import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import type { Analysis, BotMove } from '../engine/engine'
import { GameSession, type CoachEngine } from './session'

/*
 * T-414 / D43: feedback computed while the bot was OFF (manual mode, both
 * colours get feedback) is kept in the session cache. After switching the
 * bot back ON the user's own moves show their cached feedback again with no
 * new engine request (the cache is by position), while the bot colour's moves
 * show no feedback card (feedbackFor is null) but the cache is not lost: it
 * reappears when the bot is switched off again. Scores are TEST DATA.
 */
class CountingEngine implements CoachEngine {
  analyseCalls = 0
  analyse(fen: string): Promise<Analysis> {
    this.analyseCalls++
    const best = new Chess(fen).moves({ verbose: true })[0]
    return Promise.resolve({ fen, score: { cp: 20 }, bestMove: { uci: best.lan, san: best.san }, pv: [best.san], depth: 18 })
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

describe('session: feedback cached while the bot was off (T-414, D43)', () => {
  it('after switching the bot back on, the user move keeps its cached feedback with no new analysis; the bot-colour move is hidden but kept', async () => {
    const engine = new CountingEngine()
    const s = new GameSession({ createEngine: () => engine, mode: { kind: 'script', moves: ['d4'], delayMs: 0 } })
    s.newGame('b') // user is Black; the bot (White) plays 1.d4 from its script
    s.start()
    await flush()
    s.setBotReplies(false)
    await flush()
    expect(s.userMove('Nf6')).not.toBeNull() // user move 1...Nf6 (ply 2) in manual mode
    await flush()
    const whitePly = 1
    const blackPly = 2
    expect(s.feedbackFor(blackPly)?.state).toBe('ready')
    expect(s.feedbackFor(whitePly)?.state).toBe('ready') // manual mode: both colours

    s.setBotReplies(true)
    await flush()
    const callsAfterOn = engine.analyseCalls
    await flush()
    expect(engine.analyseCalls).toBe(callsAfterOn) // nothing re-analysed after the switch

    expect(s.feedbackFor(blackPly)?.state).toBe('ready') // the user's own move: cached feedback shown again
    expect(s.feedbackFor(whitePly)).toBeNull() // the bot colour's move: no card (D43)

    s.setBotReplies(false)
    await flush()
    expect(s.feedbackFor(whitePly)?.state).toBe('ready') // kept in the cache, shown again in manual mode
  })
})
