# Gambit Grounds

A personal, interactive chess opening coach. Starts with the Vienna Game / Vienna Gambit.
Non-commercial training tool. It must never be used for live assistance in rated games.

## Run it

```
npm install --ignore-scripts      # one time
npm start                         # serves the app at http://localhost:5173
npm run dev                       # same server, dev mode
npm test                          # unit tests (Vitest)
npx playwright install chromium   # one time, for e2e
npm run test:e2e                  # end-to-end tests (Playwright)
npm run lint && npm run typecheck
```

Status and next steps: see `docs/PROGRESS.md`. Ways of working: `docs/OPERATING_MODEL.md`.
