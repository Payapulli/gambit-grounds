import { afterEach, describe, expect, it } from 'vitest'
import { Engine, type EngineWorker } from '../engine/engine'
import { FALLBACK_ELO_RANGE } from '../engine/strength'
import { GameSession } from './session'

/*
 * T-203: the slider range comes from the engine's reported UCI_Elo option; a
 * fake UCI handshake reports a different range than the recorded 1320..3190.
 */
function fakeWorker(eloLine: string | null): EngineWorker {
  let handler: (line: string) => void = () => {}
  return {
    onLine(h) {
      handler = h
    },
    send(command) {
      if (command === 'uci') {
        handler('id name FakeFish')
        handler('option name UCI_LimitStrength type check default false')
        if (eloLine) handler(eloLine)
        handler('uciok')
      } else if (command === 'isready') {
        handler('readyok')
      } else if (command.startsWith('go')) {
        // Answer with a real-looking search so nothing fails.
        handler('info depth 1 score cp 20 pv e2e4')
        handler('bestmove e2e4')
      }
    },
    terminate() {},
  }
}

const sessions: GameSession[] = []
function makeSession(eloLine: string | null, elo?: number): GameSession {
  const s = new GameSession({
    createEngine: () => new Engine(() => fakeWorker(eloLine)),
    elo,
  })
  sessions.push(s)
  return s
}
afterEach(() => {
  for (const s of sessions.splice(0)) s.stop()
})

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5))
}

describe('GameSession slider range from the engine handshake', () => {
  it('starts with the recorded fallback before any handshake', () => {
    const s = makeSession('option name UCI_Elo type spin default 1000 min 800 max 2800')
    expect(s.eloRange).toEqual(FALLBACK_ELO_RANGE)
  })

  it('adopts the UCI_Elo range reported by the engine (800..2800, not 1320..3190)', async () => {
    const s = makeSession('option name UCI_Elo type spin default 1000 min 800 max 2800')
    s.start()
    await until(() => s.eloRange.min === 800)
    expect(s.eloRange).toEqual({ min: 800, max: 2800 })
    expect(s.elo).toBe(1500) // inside the new range: unchanged
    s.setElo(5000)
    expect(s.elo).toBe(2800)
    s.setElo(100)
    expect(s.elo).toBe(800)
  })

  it('moves the current Elo into a narrower reported range', async () => {
    const s = makeSession('option name UCI_Elo type spin default 1700 min 1600 max 2000', 1500)
    s.start()
    await until(() => s.eloRange.min === 1600)
    expect(s.eloRange).toEqual({ min: 1600, max: 2000 })
    expect(s.elo).toBe(1600)
  })

  it('keeps the fallback when the engine reports no UCI_Elo option', async () => {
    const s = makeSession(null)
    s.start()
    await new Promise((r) => setTimeout(r, 50))
    expect(s.eloRange).toEqual(FALLBACK_ELO_RANGE)
  })
})
