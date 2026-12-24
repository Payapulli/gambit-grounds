# M2c brief: chess.com-style analysis UI (from the owner, 2026-12-24)
Goal: Explorer mode looks and feels like the chess.com game analysis screen: clean, uncluttered, everything where a chess.com user expects it. Keep every existing behaviour (feedback card, ideas, book messages, eval bar, branching, bot/manual play, latency budgets, stable labels per D20/D21).

Reference (owner's ask: "as similar as possible to the chess.com game analysis"). From chess.com's public help/news pages: the Game Review/analysis screen has the board with an evaluation bar beside it and player strips above and below the board; the engine's suggested best move(s) shown as an arrow and as a line above the move list; the move list as a compact two-column table (White / Black) with coloured move-quality icons; a row of first / previous / next / last buttons under the move list; a flip-board control; a small gear for settings in the corner outside the board; and a calm neutral dark theme with few controls. Sources: https://www.chess.com/news/view/game-review-design-update and https://support.chess.com/en/articles/8583825. The TPM/frontend agent may look at the live site only through allowed fetch domains; if it cannot, follow this description. Use ORIGINAL code, CSS, icons and wording; do not copy chess.com assets, fonts, logos or CSS.

## 1. Top 3 engine moves
- In Explorer mode show the engine's top 3 moves for the position currently on the board, each as a row: evaluation (for example "+0.4", "M5"), the move, and a short line (the first few moves of its principal variation). Chess.com-style: the best line also drawn as an arrow on the board (best = prominent, the others subtle); a setting under the gear toggles arrows.
- Clicking a row (or its first move) plays that move (branching from the current position if needed).
- Implementation constraints: multi-line (MultiPV 3) search at a fixed depth/node budget so results are deterministic and cached per position; it must NOT slow bot replies or change the move labels (the existing feedback analysis and its budget stay as they are); show a quiet placeholder while it computes; stale results from another position or discarded line are ignored (same epoch rule as eval/bot results). Shown for both sides in manual mode; in bot mode shown when it is the owner's turn.
- Honest labelling: lines are "engine suggestions"; a move within about 50 cp of the best is playable, others are visibly worse (eval shown).

## 2. Controls and layout
- "Bot replies" becomes a toggle switch (iOS/Material-style on/off switch with a label, keyboard accessible, `role="switch"`, `aria-checked`). Same behaviour and persistence as now.
- Remove the eval bar show/hide control; the eval bar is always shown. Remove its stored setting and tests that hid it (replace with tests that it is always visible; do not weaken other tests).
- Remove the "Back to latest" banner/button. Instead, under the move list put the standard navigation row: first | previous | next | last (icons with `aria-label`s and tooltips; they are disabled at the ends; keyboard arrows/Home/End unchanged). When viewing an earlier position the current move is simply highlighted in the move list; no warning banner. Playing a move from an earlier position branches as already specified in M2b.
- Move list: compact two-column (White / Black) table with move numbers, the current move highlighted, click any move to jump, auto-scroll to the current move; the move-quality icon/colour (Book, Good, Inaccuracy, Mistake, Blunder) shown beside each of the owner's moves.
- Layout: board + eval bar on the left; on the right one column: the engine-lines box on top, move list, navigation row, then the feedback card and the ideas panel. Player strips above and below the board (names "You"/"Bot (Elo)" or "White"/"Black" in manual mode). A flip-board button and a gear menu hold secondary controls (Elo slider, arrows on/off, new game, undo). Remove other clutter: nothing permanent on screen that is not in this list.
- Responsive: usable at 1280x720 and on a narrow (mobile-width) screen where the right column goes under the board.
- Keep a neutral, calm dark theme; contrast must remain accessible (WCAG AA for text).

## Acceptance (TPM refines into tests; evidence required)
- Unit tests for any new pure logic (top-3 result handling/formatting, stale-result rejection, move-list pairing).
- Playwright: three engine lines appear with evals for the start position and after a move; clicking a line plays the move; the lines update after branching; Bot replies is a switch with role=switch and works; no hide control for the eval bar and the bar is always visible; there is no "Back to latest" element anywhere and the navigation row works (first/prev/next/last, disabled at the ends); the move list highlights the current move and jumps on click; flip board works; layout screenshots at 1280x720 and mobile width saved to docs/screenshots/m2c-*.png.
- All earlier e2e and unit tests still pass (update only the ones that test removed UI, and say so in the evidence); latency budgets (feedback <2 s, bot <3 s) unchanged; label stability test (`npm run test:stability`) unchanged and passing.
- scripts/verify.sh green, CI green, independent review APPROVE on every task. The reviewer compares screenshots to the description above.

## Out of scope
Variation trees, Daily Lines (M3), new openings, hosting, a full evaluation graph and accuracy scores (possible later).
