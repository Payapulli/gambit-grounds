# Architecture (provisional)
Single-user web app, kept simple.
- Frontend: React + TypeScript + Vite. Rules: chess.js. Board UI: to be chosen in M2 (see DECISIONS).
- Engine: Stockfish (WASM) in a Web Worker for analysis. Human-like opponent: Maia-style model evaluated in M4; fall back to Stockfish with a skill limit plus move sampling if Maia is impractical in the browser.
- Data: Lichess Opening Explorer (reference stats), Chess.com public API (the owner's games). Local persistence: SQLite or IndexedDB, decided in M1.
- Rules module: `src/chess/game.ts` (pure TS game state: history, undo, jump to ply, game-end reasons) and `src/chess/perft.ts`, wrapping chess.js 1.4.0 (BSD-2-Clause licence).
- Board UI (T-103): own React components in `src/board/` (no board library, so no extra dependency or licence). Drag and drop uses Pointer Events; click-click and keyboard (arrow keys, Enter/Space) share one code path. Pieces are the standard Unicode chess glyphs (U+2654 to U+265F, character codes, not artwork) drawn with the system font and tinted with CSS; no piece image files are bundled, so there is no piece-set licence to track. Pure helpers (`src/board/view.ts`) are unit tested; behaviour is covered by Playwright (`e2e/board.spec.ts`). Until the bot exists (T-107) one human plays both sides; "Undo" takes back one ply and "Resign" resigns for the colour chosen in New game.
- Tests: Vitest (unit), Playwright (end to end). Opening content lives in versioned data files, not code.
