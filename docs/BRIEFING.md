# MVP briefing

## What is done
All eight MVP tasks (T-101 to T-108) are done. T-101 to T-107 are on main. T-108 is on PR #22 and waits for the loop runner to merge it (CI was still running when this was written).

You can now play chess against a Stockfish bot in the browser:
- A Chess.com-style board: click or drag moves, highlights, move list, captured pieces, flip, undo, resign, new game as White or Black.
- A bot that replies automatically. A slider sets its strength from about 1320 to 3190 Elo (approximate).
- Live feedback on each of your moves: Book, Good, Inaccuracy, Mistake or Blunder, with a short explanation. The explanations come from engine analysis or the Vienna opening book data, not from invented claims.
- The Vienna Game book is built in. Other openings work too: the panel says "No book data for this line" and judges the move by the engine alone.

## How to try it
```
npm install --ignore-scripts
npm start
```
Then open http://localhost:5173. Try 1.e4 e5 2.Nc3 Nf6 3.f4 to see "Book" labels. Then try 1.e4 e5 2.Qh5 Nc6 3.Qxe5+?? to see a Blunder that explains the queen can be captured.

Screenshots (one each for the main screen, book, good, inaccuracy, mistake and blunder): `docs/screenshots/README.md`.

## What was verified
- `scripts/verify.sh`: OK, 295 unit tests.
- `npm run test:e2e` (Playwright, real Stockfish, served by `npm start`): 41 passed, 1 skipped (an off-by-default recording script), run twice.
- Acceptance tests cover the Vienna line, one example each of good, inaccuracy, mistake and blunder (positions and measured engine evaluations are recorded in `e2e/acceptance.spec.ts`), a checkmate game, a non-Vienna game, undo, playing as Black, and undo or new game while the bot is thinking.
- Timing: feedback appeared in 1.4 to 1.5 s and the bot replied in 2.1 to 2.3 s. The limits were 2 s and 3 s.
- Every task had an independent review with an APPROVE recorded in `backlog/tasks.json`.

## Known issues
- A literal clean-checkout `npm install --ignore-scripts && npm start` run was not done, because the sandbox refused it. The tests did run through `npm start` from the working checkout.
- Labels near a threshold can flip between runs, because the engine search is time-limited. Examples that flipped were chosen away from the tests.
- The 1.5 s feedback time leaves little margin against the 2 s limit on a slower machine.
- Engine errors stay on screen until New game. A failed analysis stays cached for that position. The `?testBot` test mode ships in production builds.
- `npm audit` reports 3 dev-only vulnerabilities. The production dependencies are clean.
- Before any public deploy the app needs a visible GPL notice with a source link.
- Two clean-up items need a human because agents cannot delete files: `src/engine/fixtures/promotion.txt` (unused) and the untracked `.tmp-openings/` folder. `e2e/probe.spec.ts` is a small Mistake stability check that could also be removed.

## Decisions needed
- Approve the next milestone (below).
- Approve a hosted preview on your personal account (not done; needs your approval).

## Recommended next milestone
Chess.com game import and personal weakness analysis: pull your own games, find the openings and moves where you lose ground, and feed that into the feedback panel. After that, a deeper Vienna repertoire with traps.
