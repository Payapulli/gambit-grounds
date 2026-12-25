# Briefing: M2c (chess.com-style analysis screen) 2026-12-25

## What is done
- **Bot replies switch** (T-220): a real on/off switch; the eval bar is always shown (its hide control is gone).
- **Move list** (T-221): compact two-column White/Black table with move-quality icons, a first/previous/next/last row under it, current move highlighted. "Back to latest" is gone.
- **Top 3 engine lines** (T-222): deterministic search per position (depth 16 / 1.5M nodes), cached, never changes move labels or slows replies.
- **Layout** (T-223): board + eval bar left, one right column, player strips ("You" / "Bot (Elo)"), flip button, gear menu for secondary controls. Works at 1280x720 and on mobile width; contrast check passes.
- **Engine suggestions box and board arrows** (T-224): three rows with evals; click a row to play it (branches from earlier positions); worse moves dimmed; best arrow prominent, others subtle; Arrows switch in the gear menu.
- **Acceptance suite** (T-225): `e2e/m2c-acceptance.spec.ts`; screenshots `docs/screenshots/m2c-layout-1280.png`, `m2c-layout-mobile.png`, `m2c-engine-lines.png`, `m2c-gear-menu.png`.

## How to try it
`npm install`, then `npm run dev`, and open http://localhost:5173. Turn "Bot replies" off to see engine lines for both sides, click a line to play it, use the gear for arrows, flip the board, and use the buttons under the move list.

## Verified
- `scripts/verify.sh`: OK, 715 unit tests.
- Full Playwright run: 112 passed, 6 skipped (existing skips).
- `npm run test:stability`: 3 passed; labels identical with top-3 search on and off; top-3 results identical across runs.
- Latency with top-3 active: worst feedback 740 ms (< 2 s), worst bot reply 753 ms (< 3 s).
- Earlier e2e files edited during M2c, only for removed or moved UI: acceptance, arrow-nav, board, branch, eval-bar, game-loop, m2-acceptance, m2b-acceptance, manual-mode, out-of-book-latency, plan-tag, production.
- Independent review of T-220..T-225: APPROVE (see tasks.json).

## Known issues / follow-ups not fixed (non-blocking)
- Session header / D44 wording should refer to `cancelRequest` (T-222).
- Script-mode `kick()` after `scriptFinished` (T-222).
- No engine test for cancelling with a queued request (T-222).
- The bot-turn sampling e2e in `lines-box.spec.ts` can pass vacuously if the bot replies between samples (T-224). Arrows draw under a pending promotion dialog.
- Reviewer polish notes (T-225): in bot-mode layout screenshots the lines box is empty because they were captured before the search finished; the On/Off text by the switch looks misaligned; move-list columns are wider than "compact"; the switch test does not check that the bot stops replying.
- Housekeeping: delete `.tmp-pr223*.md`, `.tmp-pr224.md`; discard regenerated PNGs under docs/screenshots (other than m2c-*).

## Decisions needed
- None blocking. Approve polishing the items above as a small M2d, or move on.

## Recommended next milestone
M3 (Daily Lines / spaced repetition), after an optional small polish pass on the follow-ups above.
