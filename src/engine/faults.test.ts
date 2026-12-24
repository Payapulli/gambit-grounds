import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseEngineFault } from '../coach/testMode'
import { Engine, EngineFailedError, type EngineWorker } from './engine'
import { INJECTED_CRASH_MESSAGE, injectFaults } from './faults'

/* Test-only fault injection (T-202). Engine output here is TEST DATA. */
class W implements EngineWorker {
  sent: string[] = []
  terminated = false
  line: ((l: string) => void) | null = null
  send(c: string): void {
    this.sent.push(c)
  }
  onLine(h: (l: string) => void): void {
    this.line = h
  }
  onError(): void {}
  terminate(): void {
    this.terminated = true
  }
  emit(...ls: string[]): void {
    for (const l of ls) this.line?.(l)
  }
}

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

async function boot(w: W, engine: Engine): Promise<void> {
  w.emit('uciok')
  w.emit('readyok')
  await engine.whenReady()
}

describe('parseEngineFault (URL test hook)', () => {
  it('is off by default and only enabled by ?testEngineFault=crash|hang', () => {
    expect(parseEngineFault('')).toBeNull()
    expect(parseEngineFault('?testBot=e5')).toBeNull()
    expect(parseEngineFault('?testEngineFault=nonsense')).toBeNull()
    expect(parseEngineFault('?testEngineFault=crash')).toEqual({ kind: 'crash', count: 1 })
    expect(parseEngineFault('?testEngineFault=hang&testEngineFaultCount=2')).toEqual({ kind: 'hang', count: 2 })
    expect(parseEngineFault('?testEngineFault=crash&testEngineFaultCount=99')).toEqual({ kind: 'crash', count: 5 })
    expect(parseEngineFault('?testEngineFault=crash&testEngineFaultCount=abc')).toEqual({ kind: 'crash', count: 1 })
  })
})

describe('injectFaults', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('crash: the first worker fails on its first search; the next worker is untouched', async () => {
    const wrap = injectFaults({ kind: 'crash', count: 1 })
    const w1 = new W()
    const e1 = new Engine(() => wrap(w1))
    await boot(w1, e1)
    const p = e1.analyse(START, { depth: 10 })
    await expect(p).rejects.toBeInstanceOf(EngineFailedError)
    await expect(p).rejects.toThrow(INJECTED_CRASH_MESSAGE)
    expect(w1.terminated).toBe(true)

    const w2 = new W()
    const e2 = new Engine(() => wrap(w2))
    await boot(w2, e2)
    const q = e2.analyse(START, { depth: 10 })
    w2.emit('info depth 10 multipv 1 score cp 20 pv e2e4', 'bestmove e2e4')
    await expect(q).resolves.toMatchObject({ score: { cp: 20 }, depth: 10 })
  })

  it('hang: output after the first search starts is dropped, so the watchdog fires', async () => {
    const wrap = injectFaults({ kind: 'hang', count: 1 })
    const w = new W()
    const e = new Engine(() => wrap(w))
    await boot(w, e)
    vi.useFakeTimers()
    const p = e.analyse(START, { depth: 18, maxTimeMs: 1500 })
    p.catch(() => {})
    w.emit('info depth 18 multipv 1 score cp 20 pv e2e4', 'bestmove e2e4') // dropped
    vi.advanceTimersByTime(3500)
    await expect(p).rejects.toThrow(/no bestmove within 3500 ms/)
  })
})
