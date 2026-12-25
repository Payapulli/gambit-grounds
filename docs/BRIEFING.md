# Briefing: M4 Daily Lines

## What is done
Gambit Grounds now opens on **Daily Lines**: a short daily drill of lines from your repertoire (Vienna Game, King's Indian Defence, Caro-Kann Defence). You play your moves on the board, the bot plays drawn replies, and each move is judged against the accepted moves. At the end a Review screen shows every move as right or wrong, the move you should have played, an explanation, and your rating change. A Repertoire screen shows strength and rating per opening, with a drill-down to lines (weakest first, last seen, next due). Spaced repetition (Leitner boxes) decides what comes back and when. Progress is saved in your browser, with export, import and clear. Explorer mode is still there and unchanged.

## How to try it
1. `cd /Users/payapullijoshua/gambit-grounds && npm run start`
2. Open http://localhost:5173 (Daily Lines is the home screen). Repertoire and Explorer are in the navigation. Direct links: `/?repertoire`, `/?daily`.
3. Press Start on an opening, play the line, then read the Review. Reload to check that progress stays. Settings has export, import and clear.

## What was verified
- `scripts/verify.sh` passes: 1408 unit tests, lint, typecheck, build.
- Full e2e with the real engine: 161 passed, 8 skipped (the stability specs, which run only with `STABILITY=1`).
- New `e2e/m4-acceptance.spec.ts` (5 tests): for each of the three openings, a full drill with accepted moves and one deliberate mistake; Review shows the mistake and expected move; Repertoire shows changed strength and rating; reload keeps progress; export, clear and import restore it exactly; Explorer labels (Book, Good, Inaccuracy) unchanged. Run at 1280x720 and 390x844.
- `npm run test:stability` passed (Explorer labels unchanged), though against a stale dev server, see issues.
- Screenshots in `docs/screenshots/`: `m4-home`, `m4-drill`, `m4-review`, `m4-repertoire`, `m4-drilldown`, each with a `-mobile` twin.
- No earlier test was changed or weakened in T-411.

## Known issues and reviewer follow-ups
- A stale vite server on port 5173 (serving the old `.claude/worktrees/play` checkout) made the default Playwright config see only 2 openings; the acceptance suite was run on a port-5273 config. CI starts its own server and is unaffected. Stop the stale server and re-run `npm run test:stability` once to confirm.
- Coach notes are all status `draft` (reviewed but not flipped to approved); a decision is below.
- Leftover untracked scratch files (`.tmp-*`, `src/ideas/scratch-fens.test.ts`) and regenerated PNGs outside `m4-*` need cleaning up by the lead.
- Per-task reviewer follow-ups are in each task's `review.notes` in `backlog/tasks.json`.

## Decisions needed
- Flip the 55 reviewed `draft` coach notes to `approved`?
- Confirm the queue continues as set: M4b (polish and more openings), then M5 (repertoire intelligence).

## Recommended next milestone
M4b (`docs/milestones/M4b-polish-and-openings.md`), then M5.
