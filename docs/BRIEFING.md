# Briefing: M2b (board usability) 2026-12-24

## What is done
- **Eval bar** beside the board (T-216): shows who is ahead, flips with the board, shows mate as M<n>, can be hidden.
- **Take back and branch** (T-217): press Left to go to an earlier position and play a different move; the later moves are replaced. An Undo button takes back your last move and the bot reply. Late engine or bot results from the discarded line are ignored.
- **Bot ON/OFF switch** (T-218): with the bot off you play both sides by hand and still get feedback on every move. The setting survives a reload.
- **Acceptance suite** (T-219): `e2e/m2b-acceptance.spec.ts`, real engine, writes `docs/screenshots/m2b-eval-bar.png`, `m2b-branch.png`, `m2b-manual-mode.png`.

## How to try it
`npm install` then `npm run dev`, open the printed local link (usually http://localhost:5173).
Play 1.e4, watch the bar, press Left and play another move, then flip the "Bot replies" switch off and move both colours.

## Verified
- `scripts/verify.sh`: OK, 655 unit tests.
- `npm run test:e2e`: 93 passed, 4 skipped (the skips are existing specs).
- `npx playwright test e2e/m2b-acceptance.spec.ts`: 5 passed.
- `npm run test:stability`: labels identical across 3 real-engine runs (15 cases, 9 near a threshold).
- Independent review of each of T-216, T-217, T-218: APPROVE (see tasks.json). T-219 review: see its task entry.

## Known issues / reviewer follow-ups not fixed (non-blocking)
- No unit test for the stale-result rejection in `topMoves()`; no epoch check in the `analysis()` catch path.
- Branching after the game has ended is untested.
- Toggling the bot restarts any in-flight analysis; no latency budget covers it.
- After switching the bot back on, previously cached feedback can stay hidden.
- Eval bar's start value is the engine's honest ~+0.2/+0.3, not exactly 0.0.
- The "bar updates after a move" e2e passes if the label or share changes; it would fail only if the engine returned an identical value.

## Decisions needed
- None blocking. Cleanup for the lead: delete `.tmp-pr216.md`, `.tmp-pr218.md`, `.tmp-t210/`.

## Recommended next milestone
Fix the follow-ups above, then continue with deeper opening content (more openings) or the spaced-repetition drills, per the roadmap.
