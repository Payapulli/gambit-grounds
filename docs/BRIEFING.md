# Owner briefing: MVP checkpoint (2026-12-24)

## In one line
The board works and you can play both sides of a game on it yourself. The bot, the Vienna book and the move feedback are **not built yet**. They are stuck on two permissions only you can grant (details below).

## What is done (merged to main)
- **T-101 App scaffold**: web app with lint, type checks, unit tests and browser tests.
- **T-102 Chess rules**: all legal moves, castling, en passant, promotion, check/checkmate/stalemate, draws (threefold, 50-move, insufficient material), resign, undo and jump back to any move. Checked against published move-count tables (chessprogramming.org "Perft Results").
- **T-103 Board UI**: a chess.com-style board with click or drag moves, legal-move dots, last-move and check highlights, promotion picker, numbered move list (click a move to go back to it), Undo, captured pieces, Flip, New game as White or Black, Resign, and a game-over banner.

## How to try it
```
cd ~/gambit-grounds
git switch main
git fetch
git merge --ff-only origin/main
npm install --ignore-scripts
npm start
```
Then open **http://localhost:5173**. Right now there is no bot, so you move both sides yourself.

## What was verified
- `scripts/verify.sh`: lint, type checks and 66 unit tests pass on main (T-103 run). This includes 17 move-count (perft) tests and concrete-position tests for castling, en passant, underpromotion, mate, stalemate, threefold and the 50-move rule.
- Browser tests (Playwright, 12 passed): click move, drag move and illegal-drop snap-back, legal-move dots, promotion picker, move-list rewind, undo, flip, new game as Black, resign, and checkmate detection.
- Each of T-101 to T-103 was approved by the independent reviewer, with green CI before merge.
- T-104's partial engine code: 38 unit tests pass and the build works. It has **not** been reviewed or run against the real engine yet.

## Issues: why the rest is blocked
1. **The loop can't look inside installed packages.** Stockfish 19.0.2 (the engine package) is installed, but the sandbox refuses to read its files. So the builder can't see which file starts the engine, and can't read the engine's own list of supported ELO strengths. Guessing either one would break the "no invented facts" rule.
2. **The loop has no web access.** That blocks the GPL-3.0 licence text, the Lichess opening data for the Vienna book (T-105), and the cited Lichess thresholds for book/inaccuracy/mistake/blunder (T-106).
3. **The loop can't update an old branch with the latest main** (`git merge` is denied). That is why this update is in its own small PR.

## Decisions needed from you
- **Allow read-only access to `node_modules/stockfish`** (or allow `npm view`). Either one unblocks most of T-104.
- **Allow WebFetch** for gnu.org, github.com, raw.githubusercontent.com, lichess.org, unpkg.com and stockfishchess.org. Or drop the files into the repo yourself: the GPL-3.0 `LICENSE` text and the lichess-org/chess-openings `c.tsv`.
- **Allow `git merge --no-edit origin/main`** so task branches can catch up with main.
- **Merge the checkpoint PR** (branch `task/T-104-checkpoint`). It contains only backlog and docs changes, no code. It has no reviewer APPROVE, so the runner won't merge it; you need to.
- After that, **say "continue MVP"** and the loop will resume T-104 from branch `task/T-104-stockfish`.

## Recommended next milestone
Finish this MVP first: the bot, the Vienna book and move feedback are the core of the product. After that, the roadmap's strongest next step is **Chess.com game import + personal weakness analysis**. It builds directly on the engine and book work.
