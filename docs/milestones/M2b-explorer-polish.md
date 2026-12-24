# M2b brief: explorer polish (from the owner, 2026-12-24)
Goal: Explorer mode behaves like a normal chess opening explorer and looks like chess.com. Small milestone; keep every M2 behaviour (feedback card, ideas, book messages, latency budgets, label stability from D20/D21) working.

## 1. Eval bar (chess.com style)
- A vertical bar directly beside the board, same visual pattern as chess.com: light segment = White's share from the bottom, dark segment = Black's from the top; the bar flips with board orientation; the evaluation number sits at the end of the winning side (for example "+0.3", "-1.2", "M3"); smooth animated transitions; centred at 0.0 for the start position.
- Source: the engine evaluation of the position currently shown. Reuse the existing analysis results and cache (do NOT add a second always-on search that slows bot replies or changes the feedback labels; labels must not change). Show a neutral bar with "-" while the evaluation is not yet available. While viewing an earlier position (arrow keys) the bar shows that position's evaluation.
- Mapping from centipawns to the bar must be a documented smooth function (clamped, mate = full bar); unit-tested. A small toggle hides/shows the bar and is remembered.
- Original code and styling; do not copy chess.com assets or CSS. Accessible: has an `aria-label` with the value.

## 2. Take back and play a different move
- While viewing an earlier position (after pressing Left or clicking a move), the owner can simply play a different legal move from there. The game continues from that point; the later moves are discarded (simple truncation is fine; no variation tree in this milestone). Also an explicit "Undo" button (one move back, or one full move back vs the bot).
- Edge cases that need tests: a bot reply or analysis for the OLD line arriving after the branch must be ignored (no stale move, no stale feedback or eval); feedback, book/theory state, ideas panel and plan tags must all be recomputed for the new line; branching at the very start; branching while the engine is thinking; arrow keys still work afterwards; Forward/End after branching only go along the new line.

## 3. Who moves: bot or manual
- A clear toggle in Explorer mode (near the settings): "Bot replies" ON/OFF. ON = current behaviour (the bot plays the opponent side). OFF = the owner plays BOTH sides, no bot moves at all, so a specific line can be entered by hand. If the app does not already let the owner choose their colour, add "I play White/Black" for the ON case, with the board flipping for Black.
- In manual mode feedback is still shown for every move, for whichever side moved (the card says which side), plus book/theory, ideas and the eval bar. The Elo slider is disabled/hidden when the bot is off.
- Remember the setting (localStorage). Switching it mid-game must be safe: no stale bot move after switching OFF; switching ON when it is the bot's turn makes the bot move.

## Acceptance (TPM refines into tests; evidence required)
- Unit tests for the centipawn-to-bar mapping and for the branch/truncate game logic.
- Playwright: eval bar visible, updates after a move, flips with the board, shows a mate score; Left then a different move branches and old-line results are ignored; undo button; bot toggle OFF lets White and Black both be moved by hand with feedback each time; toggle persists after reload.
- All earlier e2e and unit tests still pass; latency budgets (feedback <2 s, bot <3 s) unchanged; screenshots of eval bar, a branch and manual mode saved under docs/screenshots/m2b-*.png.
- scripts/verify.sh green, CI green, independent review APPROVE on every task.

## Out of scope
Variation trees / multiple branches, Daily Lines (M3), more openings, hosting.
