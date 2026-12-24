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

## Test mode (for end-to-end tests only)

Off by default. Opening the app with no URL parameters plays the real Stockfish bot.

- `/?testBot=e5,Nf6,Bc5` makes the bot play these SAN moves in order. Its first move is the first entry, and an undo replays the same moves. No engine is used for the bot's moves, but move feedback still comes from the engine and the book. When the list runs out, the bot stops and the page says "Test script finished".
- `&testBotDelayMs=1500` waits before each scripted reply (0 to 10000 ms), so a test can undo or start a new game while a reply is pending.
- `/?testBot=off` turns off the bot and the coach. One person moves both sides. The board-mechanics tests use this mode.
- `&testEngineFault=crash` or `&testEngineFault=hang` (optionally `&testEngineFaultCount=N`, 1 to 5) makes the first N engine workers that start a search crash or stop answering. The engine-recovery tests use this to check that the app restarts the engine by itself.

Status and next steps: see `docs/PROGRESS.md`. Ways of working: `docs/OPERATING_MODEL.md`.
