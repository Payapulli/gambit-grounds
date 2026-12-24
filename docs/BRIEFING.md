# Briefing: Milestone M2 (coach brain)

## What is done
All 15 M2 tasks (T-201 to T-215) are done, each with an independent reviewer APPROVE. T-214 (the acceptance suite) is PR #42; the runner merges it once CI is green.
- Arrow-key navigation through the game (Left/Right/Home/End), read-only review mode.
- Deterministic engine analysis, automatic recovery from engine crashes, and a second engine worker so the bot reply stays fast.
- Production hardening (test hooks gated, GPL footer, audit reviewed).
- Full Lichess opening names; deeper theory from a Lichess masters explorer snapshot. Median book depth went from 2 to 12 plies (Vienna 4 to 10, King's Indian 0 to 12.5; `docs/BOOK_DEPTH.md`).
- Book deviation message with how often theory plays the alternative.
- Explanation engine v2: board-fact detectors, template-only sentences, no runtime LLM text.
- Feedback card (badge, reason, idea, one alternative, collapsed engine details) and a sourced glossary.
- Vienna / Vienna Gambit and King's Indian ideas and line notes, each quoting Wikipedia verbatim with a permalink.
- Plan tag (On plan / Neutral / Against the plan) with a safety rule so engine-good moves are never called bad.
- "Ideas in this position" panel and Line note strip.

## How to try it
Run `npm start`, then open http://localhost:5173. Play the Vienna as White (1.e4 e5 2.Nc3) or a King's Indian as Black, and use the arrow keys to review. Screenshots are in `docs/screenshots/` (m2-*.png).

## What was verified
- `scripts/verify.sh`: OK, 622 tests.
- `npm run test:e2e`: 71 passed, 4 skipped (`e2e/m2-acceptance.spec.ts` covers each M2 acceptance bullet).
- `npm run check:citations`: 60/60 quotes match the local snapshots (`docs/CITATIONS_CHECK.md`).
- Test diff against main is additions only; no test was removed or weakened.
- Ideas engine sanity checks passed for earlier tasks (Vienna 13/13, KID 25/25).

## Issues and notes
- The reviewer could not run `ideas:sanity` on the final T-214 commit (its Bash was denied); the lead run of verify and e2e covers it.
- Stray local files need deleting by hand: `.tmp-pr206.md`, `.tmp-t210/`; regenerated PNGs under `docs/screenshots/` are uncommitted noise.
- The npm audit shows 3 dev-only vitest advisories; the fix is a breaking upgrade (suggest a separate task).
- Known wording nits left for later: repeated out-of-book text, "No book data" line placement.
- Preview hosting and cloud execution while the laptop is closed need owner approval.

## Decisions needed
- Approve starting the next milestone.
- Allow a vitest major upgrade task?

## Recommended next milestone
M3: spaced-repetition drills built from the ideas and the user's own game mistakes, plus more openings (Caro-Kann, French) using the same sourced-ideas pipeline.
