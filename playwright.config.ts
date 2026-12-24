import { defineConfig } from '@playwright/test'

/**
 * Two servers: the dev server (`npm start`, port 5173) is what the e2e suite
 * normally runs against; it honours the test-only URL parameters (?testBot,
 * ?testEngineFault). The production preview (port 4173: `npm run build`, then
 * `vite preview`) is used only by e2e/production.spec.ts, which checks that a
 * production build ignores those parameters (T-203).
 */
export const PREVIEW_URL = 'http://localhost:4173'

export default defineConfig({
  testDir: 'e2e',
  use: { baseURL: 'http://localhost:5173' },
  webServer: [
    {
      command: 'npm start',
      url: 'http://localhost:5173',
      reuseExistingServer: true,
    },
    {
      command: 'npm run build && npx vite preview --port 4173 --strictPort',
      url: PREVIEW_URL,
      reuseExistingServer: true,
      timeout: 180_000,
    },
  ],
})
