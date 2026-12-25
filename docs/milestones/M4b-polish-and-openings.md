# M4b: polish, follow-ups and coach notes for all three openings

Runs automatically after M4 (D48, owner: "work overnight on my feedback and whatever is left in the backlog"). The briefing is still written, but when the queue `auto_continue_to` names a next milestone (D49: M5) the loop rolls on instead of stopping; otherwise it ends at an owner checkpoint. Nothing here needs a product decision; if a task would need one, mark it blocked with the question and carry on with the others (do not stop the milestone).

## Part A: fix the known follow-ups (small tasks, one PR each)
Collect the list yourself from: the "Known issues and reviewer follow-ups" of docs/BRIEFING-M3.md, the M4 briefing and the `review.notes` of T-401..T-411 in backlog/tasks.json, and the items below; skip anything already fixed. Do not widen scope beyond what is listed or found there.
- Mistake reasons (T-313): lint the eval-swing sentence; reword "allows mate" to "can answer with" style when the mate is not the engine's reply; do not show an only-defender or pinned-defender reason when the engine's best reply to the move is quiet and unrelated; fix the card showing "Reason ... not determined" next to "Not evaluated".
- Rename "Common mistakes" to "Weaker tries" where the margin is low, or label each entry with its eval margin (pick one, record it).
- Known M2b/M2c gaps: unit test for stale-result rejection in `topMoves()`; branching after game end; hidden cached feedback after switching the bot back on.
- Daily Lines polish found while reading the M4 code and tests: empty and error states (no repertoire data, corrupted saved progress, storage full), keyboard accessibility of drill, review and repertoire screens, mobile layout screenshots at 390x844, and the Home screen copy.
- Dev tooling: the three dev-only `npm audit` advisories on vitest: upgrade vitest (and its plugins) to the patched major in its own task; all tests and e2e must pass unchanged except genuine API changes (listed in the evidence).

## Part B: coach notes for King's Indian and Caro-Kann
Reuse the M3 pipeline exactly (D46; src/coach/notes, scripts for packets and scope, voice guide docs/COACH_VOICE.md, validator, review of EVERY note by the independent-reviewer, audit file per opening). Per opening: set config entry, scope doc generated from its explorer snapshot (total >= 2000 games, share >= 10%; for KID with its 300-game snapshot use total >= 1000 so the scope is not empty; record the rule in docs/COACH_SCOPE.md), fact packets with the real engine (`notes:packets -- --check`), notes (lineIdea per position, why, watchFor, ifDeviates, commonMistakes for the top 20 positions), validation, full review, app wiring (the Coach section and the Daily Lines review screen show the note for the expected move when one exists). The sides are fixed by the repertoire: write notes for the side the owner plays (KID and Caro-Kann as Black) and the opponent's main moves as the position; do not invent new claims about other openings. Sources only from the pinned snapshots under the M2 Source rules. If a note fails review twice, drop that note (the app falls back to the fact templates) and list it; never ship an unreviewed note. Update docs/COACH_SAMPLES.md with 5 KID and 5 Caro-Kann notes.

## Acceptance
- Each Part A task has tests (a failing test first where it is a bug) and passes `scripts/verify.sh` and e2e.
- Part B: `npm run notes:validate` passes for all three sets; docs/COACH_AUDIT.md has a verdict per note; counts per opening recorded in docs/COACH_SCOPE.md; e2e shows a KID and a Caro-Kann noted move with the Coach section.
- Latency budgets and the stability suite unchanged. docs/BRIEFING.md summarises the milestone and lists items for the owner to judge (strategic-advice flags).

## Out of scope
New openings, hosting, accounts, Chess.com import, live LLM.
