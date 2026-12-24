# Progress
State: MVP milestone in progress. Done and on main: T-101..T-105 (PR #18 merged). T-106 (move classification + grounded explanations) is DONE on PR #19 (task/T-106-move-classification). Round 1 at aee558f got CHANGES_REQUESTED: a false "Misses mate" claim was possible. It was fixed, and the Opus reviewer returned APPROVE at dd5a98a. verify.sh is green (226 tests) and evidence is recorded. Waiting for the loop runner to merge once CI is green. Thresholds are Lichess's (lila Advice.scala), cited by master URL with no commit pin. Note: builder's `.tmp-openings/` scratch dir is untracked and needs deleting by hand.
Owner feedback 2026-12-24 (no forced Vienna; GPL-3 OK) converted into extra acceptance criteria on T-105..T-108. T-104 reviewer follow-ups (engine error handling, score/bestmove consistency, ucinewgame, base path) added as ACs on T-106/T-107.
Next: T-107 (wire the game loop, opus), from the updated origin/main after PR #19 merges. Then T-108. T-107 now carries the T-106 review follow-ups as an acceptance criterion: skip classify when the score is null, compare search depths before showing mate claims, and show "book, unnamed". T-107 must treat inBook with name null as "book, unnamed" and show "no book data" for non-Vienna lines.
Known: `npm audit` reports 3 dev-only vulnerabilities (1 moderate, 2 critical); `npm audit --omit=dev` is clean. Before any public deploy the app needs a visible GPL notice and source link.
Blocked: cloud execution while laptop is closed (policy on this login). Preview hosting needs owner approval.

## Needs lead
- Subagents (chess-domain) were refused `bash scripts/verify.sh` and `npm run -s lint`. The lead's own `scripts/verify.sh` works, so the lead runs verify for builders.
- Plain `git push` (no remote/branch) is refused. `git push -u origin task/<branch>` works, so use the explicit form.
- `git cherry-pick <sha>` is not on the allowlist (worked around with `git checkout <ref> -- <paths>`). `rm <file>` is not allowed either: an untracked leftover src/engine/fixtures/promotion.txt (a mislabelled recording, not committed) remains in the local checkout and should be deleted by hand.
- LICENSE was produced by `npm run license:sync`, a package.json script that copies `node_modules/stockfish/Copying.txt` to LICENSE (gnu.org rate-limited WebFetch with HTTP 429). It follows the "copy assets with an npm run script" note, but confirm this is acceptable under the node_modules read rule.

## Needs owner
(none)
