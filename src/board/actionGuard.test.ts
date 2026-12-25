import { describe, expect, it, vi } from 'vitest'
import { ActionGuard, drillMoveOp, type MoveTarget } from './actionGuard'

describe('ActionGuard (T-416): a failed Daily Lines action shows an error with Retry', () => {
  it('a rejected promise becomes a visible failure, not a rejection; Retry runs the same operation again', async () => {
    const g = new ActionGuard()
    const seen = vi.fn()
    g.subscribe(seen)
    let calls = 0
    const op = () => {
      calls++
      return calls === 1 ? Promise.reject(new Error('engine worker failed')) : Promise.resolve('ok')
    }
    await expect(g.run('Your move could not be checked', op)).resolves.toBe(false)
    expect(g.failure).toEqual({ label: 'Your move could not be checked', message: 'engine worker failed' })
    expect(seen).toHaveBeenCalled()
    await expect(g.retry()).resolves.toBe(true)
    expect(calls).toBe(2)
    expect(g.failure).toBeNull()
  })

  it('a synchronous throw (starting a drill) is caught the same way, and Retry calls it again', async () => {
    const g = new ActionGuard()
    const begin = vi.fn().mockImplementationOnce(() => {
      throw new Error('bad tree')
    })
    await expect(g.run('Vienna could not start', begin)).resolves.toBe(false)
    expect(g.failure?.message).toBe('bad tree')
    await expect(g.retry()).resolves.toBe(true)
    expect(begin).toHaveBeenCalledTimes(2)
    expect(g.failure).toBeNull()
  })

  it('a retry that fails again keeps the error; non-Error values are shown as text; dismiss clears it', async () => {
    const g = new ActionGuard()
    const op = vi.fn(() => Promise.reject('down'))
    await g.run('x', op)
    await expect(g.retry()).resolves.toBe(false)
    expect(op).toHaveBeenCalledTimes(2)
    expect(g.failure).toEqual({ label: 'x', message: 'down' })
    g.dismiss()
    expect(g.failure).toBeNull()
    await expect(g.retry()).resolves.toBe(false)
    expect(op).toHaveBeenCalledTimes(2)
  })

  it('a new successful action clears an earlier failure', async () => {
    const g = new ActionGuard()
    await g.run('x', () => Promise.reject(new Error('no')))
    await g.run('y', () => undefined)
    expect(g.failure).toBeNull()
  })

  it('drillMoveOp plays the move, or re-runs the failed drill end once the move was recorded', async () => {
    const drill: MoveTarget & { pending: boolean } = {
      pending: false,
      get finishPending() {
        return this.pending
      },
      play: vi.fn(() => Promise.resolve(null)),
      retryFinish: vi.fn(),
    }
    const op = drillMoveOp(drill, 'g1f3')
    await op()
    expect(drill.play).toHaveBeenCalledWith('g1f3')
    drill.pending = true
    await op()
    expect(drill.retryFinish).toHaveBeenCalledTimes(1)
    expect(drill.play).toHaveBeenCalledTimes(1)
  })
})
