/**
 * Test-only engine fault injection (T-202). Enabled only by the
 * `?testEngineFault=` URL parameter (src/coach/testMode.ts); the default app
 * never wraps its workers.
 *
 * `injectFaults(fault)` returns a wrapper for worker factories: the first
 * `fault.count` wrapped workers that start a search fail on their first `go`
 * command; later ones pass everything through unchanged.
 * - `crash`: after `go` is sent, the worker reports a fatal error (as a
 *   worker `onerror` would) and its output is dropped from then on.
 * - `hang`: after `go` is sent, all worker output is dropped, so no
 *   `bestmove` arrives and the Engine's watchdog fires.
 */
import type { EngineWorker } from './engine'

export interface EngineFault {
  kind: 'crash' | 'hang'
  /** Number of workers (counted from the first one created) that fail. */
  count: number
}

export const INJECTED_CRASH_MESSAGE = 'test fault: injected worker crash'

export function injectFaults(fault: EngineFault): (worker: EngineWorker) => EngineWorker {
  // Counted when a worker starts its first search, not when it is created: a
  // worker disposed before searching (e.g. React StrictMode's mount/unmount/
  // mount) does not use up a fault.
  let used = 0
  return (worker) => {
    let tripped = false
    let checked = false
    let lineHandler: ((line: string) => void) | null = null
    let errorHandler: ((message: string) => void) | null = null
    return {
      send(command) {
        worker.send(command)
        if (checked || !command.startsWith('go')) return
        checked = true
        if (used >= fault.count) return
        used++
        tripped = true
        if (fault.kind === 'crash') setTimeout(() => errorHandler?.(INJECTED_CRASH_MESSAGE), 0)
      },
      onLine(handler) {
        lineHandler = handler
        worker.onLine((line) => {
          if (!tripped) lineHandler?.(line)
        })
      },
      onError(handler) {
        errorHandler = handler
        worker.onError?.(handler)
      },
      terminate() {
        worker.terminate()
      },
    }
  }
}
