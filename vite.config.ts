import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { defineConfig, type Plugin } from 'vitest/config'
import react from '@vitejs/plugin-react'

/*
 * Stockfish engine files are loaded straight from the pinned `stockfish` npm
 * package (stockfish@19.0.2, GPL-3.0); they are never copied into src/ or
 * committed. The single-threaded lite build is used because it runs without
 * SharedArrayBuffer / COOP+COEP headers (package README). Its .js expects the
 * matching .wasm next to it, so both are served under the same URL prefix:
 * by middleware in dev/preview and as emitted assets in `vite build`.
 */
const ENGINE_FILES = ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm'] as const
/** Engine files live under `<base>engine/` (base = Vite `base`, default `/`). */
export const ENGINE_URL_PREFIX = '/engine/'

function stockfishEngine(): Plugin {
  const require = createRequire(import.meta.url)
  const resolve = (file: string) => require.resolve(`stockfish/bin/${file}`)
  const mime = (file: string) => (file.endsWith('.wasm') ? 'application/wasm' : 'text/javascript')
  // Prefixes the middleware answers on: `/engine/` and `<base>engine/` (the
  // app builds its worker URL from import.meta.env.BASE_URL, src/engine/browser.ts).
  let prefixes: string[] = [ENGINE_URL_PREFIX]
  const serve = (
    req: { url?: string },
    res: { setHeader(k: string, v: string): void; end(b: Buffer): void },
    next: () => void,
  ) => {
    const path = (req.url ?? '').split('?')[0]
    const file = ENGINE_FILES.find((f) => prefixes.some((p) => path === p + f))
    if (!file) return next()
    res.setHeader('Content-Type', mime(file))
    res.end(readFileSync(resolve(file)))
  }
  return {
    name: 'stockfish-engine',
    configResolved(config) {
      const base = config.base.endsWith('/') ? config.base : `${config.base}/`
      prefixes = [...new Set([ENGINE_URL_PREFIX, `${base}engine/`])]
    },
    configureServer(server) {
      server.middlewares.use(serve)
    },
    configurePreviewServer(server) {
      server.middlewares.use(serve)
    },
    generateBundle() {
      for (const file of ENGINE_FILES) {
        this.emitFile({
          type: 'asset',
          fileName: ENGINE_URL_PREFIX.slice(1) + file,
          source: readFileSync(resolve(file)),
        })
      }
    },
  }
}

export default defineConfig({
  plugins: [react(), stockfishEngine()],
  // 60 s: the real-data tests (tree rebuilds, gap scans over the deeper snapshots) take 5-30 s on a loaded CI runner.
  test: { include: ['src/**/*.test.{ts,tsx}'], exclude: ['e2e/**', 'node_modules/**'], testTimeout: 60_000, hookTimeout: 60_000 },
})
