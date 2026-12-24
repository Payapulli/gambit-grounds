/**
 * Browser wiring: run Stockfish in a dedicated Web Worker and wrap it in the
 * typed Engine API.
 *
 * The worker script must be loaded as a separate file from the `stockfish`
 * npm package (not copied into src/), e.g. via Vite:
 *
 *   new URL('stockfish/<engine-file>.js', import.meta.url)
 *
 * TODO(T-104): the exact entry file inside node_modules/stockfish@19.0.2 has
 * not been confirmed (the builder could not read the package), so the URL is
 * a parameter here instead of a guessed path.
 */
import { Engine, fromWebWorker } from './engine'

export function createBrowserEngine(workerUrl: string | URL): Engine {
  return new Engine(() => fromWebWorker(new Worker(workerUrl)))
}
