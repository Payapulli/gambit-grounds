/**
 * Error and Retry state for the Daily Lines actions (T-416). No React: the
 * page subscribes to it (useSyncExternalStore) and unit tests drive it.
 *
 * `run(label, op)` runs an action (starting a drill, playing a drill move)
 * that may throw or return a rejected promise. It never throws and its
 * promise never rejects: a failure is kept as `failure` (shown with a Retry
 * button) instead of becoming an unhandled rejection. `retry()` runs the SAME
 * operation again; a success clears the failure.
 */

export interface ActionFailure {
  /** What failed, for the visible message (e.g. "Your move could not be checked"). */
  label: string
  /** The error message. */
  message: string
}

export class ActionGuard {
  private failed: (ActionFailure & { op: () => unknown }) | null = null
  private version = 0
  private readonly listeners = new Set<() => void>()

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getVersion(): number {
    return this.version
  }

  /** The last failed action, or null. */
  get failure(): ActionFailure | null {
    return this.failed && { label: this.failed.label, message: this.failed.message }
  }

  /** Runs `op`; resolves true on success, false on failure (never rejects). */
  run(label: string, op: () => unknown): Promise<boolean> {
    if (this.failed) {
      this.failed = null
      this.notify()
    }
    let result: unknown
    try {
      result = op()
    } catch (e) {
      this.fail(label, op, e)
      return Promise.resolve(false)
    }
    return Promise.resolve(result).then(
      () => true,
      (e: unknown) => {
        this.fail(label, op, e)
        return false
      },
    )
  }

  /** Runs the failed operation again; resolves false when nothing failed or it failed again. */
  retry(): Promise<boolean> {
    const f = this.failed
    if (!f) return Promise.resolve(false)
    return this.run(f.label, f.op)
  }

  /** Forgets the failure without retrying. */
  dismiss(): void {
    if (!this.failed) return
    this.failed = null
    this.notify()
  }

  private fail(label: string, op: () => unknown, e: unknown): void {
    this.failed = { label, message: e instanceof Error ? e.message : String(e), op }
    this.notify()
  }

  private notify(): void {
    this.version++
    for (const l of [...this.listeners]) l()
  }
}

/** The part of a DrillController a drill move needs (src/repertoire/drill.ts). */
export interface MoveTarget {
  play(uci: string): Promise<unknown>
  readonly finishPending: boolean
  retryFinish(): void
}

/**
 * The operation of playing `uci` in a drill, for ActionGuard.run: plays the
 * move; on a retry after the move was recorded but the drill-end bookkeeping
 * failed, runs that bookkeeping again instead (a failed move is rolled back by
 * the controller, so retrying plays it again).
 */
export function drillMoveOp(drill: MoveTarget, uci: string): () => unknown {
  return () => (drill.finishPending ? drill.retryFinish() : drill.play(uci))
}
