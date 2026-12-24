/**
 * Browser wiring: run Stockfish in a dedicated Web Worker and wrap it in the
 * typed Engine API.
 *
 * The worker script is `bin/stockfish-19-lite-single.js` from the pinned
 * `stockfish@19.0.2` npm package (single-threaded lite build: no
 * SharedArrayBuffer / COOP+COEP needed). It is not copied into src/: the
 * `stockfish-engine` plugin in vite.config.ts serves it (and the matching
 * .wasm, which the script loads from next to itself) under /engine/ in dev and
 * emits both into dist/engine/ on build.
 */
import { Engine, fromWebWorker } from './engine'

export const STOCKFISH_WORKER_URL = '/engine/stockfish-19-lite-single.js'

export function createBrowserEngine(workerUrl: string | URL = STOCKFISH_WORKER_URL): Engine {
  return new Engine(() => fromWebWorker(new Worker(workerUrl)))
}
