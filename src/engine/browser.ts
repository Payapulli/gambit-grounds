/**
 * Browser wiring: run Stockfish in a dedicated Web Worker and wrap it in the
 * typed Engine API.
 *
 * The worker script is `bin/stockfish-19-lite-single.js` from the pinned
 * `stockfish@19.0.2` npm package (single-threaded lite build: no
 * SharedArrayBuffer / COOP+COEP needed). It is not copied into src/: the
 * `stockfish-engine` plugin in vite.config.ts serves it (and the matching
 * .wasm, which the script loads from next to itself) under `<base>engine/` in
 * dev and emits both into dist/engine/ on build. The URL is built from Vite's
 * base path (`import.meta.env.BASE_URL`), so the app also works when it is
 * served from a sub-path.
 */
import { Engine, fromWebWorker, type EngineOptions, type EngineWorker } from './engine'

export const STOCKFISH_WORKER_FILE = 'stockfish-19-lite-single.js'

/** Worker URL under Vite's base path (`/` by default, e.g. `/gambit-grounds/`). */
export function engineWorkerUrl(base: string): string {
  const prefix = base.endsWith('/') ? base : `${base}/`
  return `${prefix}engine/${STOCKFISH_WORKER_FILE}`
}

export const STOCKFISH_WORKER_URL = engineWorkerUrl(import.meta.env.BASE_URL)

/**
 * `wrapWorker` is for test-only fault injection (src/engine/faults.ts,
 * enabled by `?testEngineFault=`); the app passes nothing by default.
 */
export function createBrowserEngine(
  workerUrl: string | URL = STOCKFISH_WORKER_URL,
  options?: EngineOptions,
  wrapWorker?: (worker: EngineWorker) => EngineWorker,
): Engine {
  return new Engine(() => {
    const w = fromWebWorker(new Worker(workerUrl))
    return wrapWorker ? wrapWorker(w) : w
  }, options)
}
