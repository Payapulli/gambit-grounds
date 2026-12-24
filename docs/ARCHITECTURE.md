# Architecture (provisional)
Single-user web app, kept simple.
- Frontend: React + TypeScript + Vite. Rules: chess.js. Board UI: to be chosen in M2 (see DECISIONS).
- Engine: Stockfish (WASM) in a Web Worker for analysis. Human-like opponent: Maia-style model evaluated in M4; fall back to Stockfish with a skill limit plus move sampling if Maia is impractical in the browser.
- Data: Lichess Opening Explorer (reference stats), Chess.com public API (the owner's games). Local persistence: SQLite or IndexedDB, decided in M1.
- Rules module: `src/chess/game.ts` (pure TS game state: history, undo, jump to ply, game-end reasons) and `src/chess/perft.ts`, wrapping chess.js 1.4.0 (BSD-2-Clause licence).
- Tests: Vitest (unit), Playwright (end to end). Opening content lives in versioned data files, not code.
