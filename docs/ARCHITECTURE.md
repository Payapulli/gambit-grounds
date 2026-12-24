# Architecture (provisional)
Single-user web app, kept simple.
- Frontend: React + TypeScript + Vite. Rules: chess.js. Board UI: to be chosen in M2 (see DECISIONS).
- Engine: Stockfish (WASM) in a Web Worker for analysis. Human-like opponent: Maia-style model evaluated in M4; fall back to Stockfish with a skill limit plus move sampling if Maia is impractical in the browser.
- Data: Lichess Opening Explorer (reference stats), Chess.com public API (the owner's games). Local persistence: SQLite or IndexedDB, decided in M1.
- Rules module: `src/chess/game.ts` (pure TS game state: history, undo, jump to ply, game-end reasons) and `src/chess/perft.ts`, wrapping chess.js 1.4.0 (BSD-2-Clause licence).
- Engine module (T-104, in progress): `src/engine/uci.ts` (pure UCI output parsing, scores normalised to White's view), `src/engine/engine.ts` (typed `analyse(fen, budget)` / `botMove(fen, elo)` over an injectable worker; one search at a time, a new request or `cancel()` sends `stop` and the stopped search's `bestmove` is discarded), `src/engine/browser.ts` (Web Worker factory).
  - Package: `stockfish` 19.0.2 from npm, tarball https://registry.npmjs.org/stockfish/-/stockfish-19.0.2.tgz, licence `GPL-3.0` (from the package-lock.json entry). Upstream project as reported by the lead: nmrugg/stockfish.js (not independently checked by the T-104 builder).
  - Still to confirm: the worker entry file inside the package (single-threaded lite build preferred) and the `UCI_Elo` min/max from the pinned engine's own `uci` output. Until then the ELO range is read at runtime from the engine (`Engine.eloRange()`); no range is assumed.
- Tests: Vitest (unit), Playwright (end to end). Opening content lives in versioned data files, not code.
