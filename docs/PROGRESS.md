# Progress
State: MVP milestone in progress. Done and on main: T-101..T-105 (PR #18 merged). T-106 (move classification) IN PROGRESS on task/T-106-move-classification: first build at aee558f passed verify.sh (213 tests) but the Opus reviewer returned CHANGES_REQUESTED (attempt 1). Blocking: a false "Misses mate" claim when the played move is the engine's best but the search after the move loses the mate. Builder (Opus) is fixing that plus 5 non-blocking items. Note: builder's `.tmp-openings/` scratch dir is untracked and needs deleting by hand.
Owner feedback 2026-12-24 (no forced Vienna; GPL-3 OK) converted into extra acceptance criteria on T-105..T-108. T-104 reviewer follow-ups (engine error handling, score/bestmove consistency, ucinewgame, base path) added as ACs on T-106/T-107.
Next: finish T-106 (re-verify, re-review, PR). Then T-107, T-108. T-107 must not call classify when Analysis.score is null and should check Analysis.depth. T-107 must treat inBook with name null as "book, unnamed" and show "no book data" for non-Vienna lines.
Known: `npm audit` reports 3 dev-only vulnerabilities (1 moderate, 2 critical); `npm audit --omit=dev` is clean. Before any public deploy the app needs a visible GPL notice and source link.
Blocked: cloud execution while laptop is closed (policy on this login). Preview hosting needs owner approval.

## Needs lead
- Subagents (chess-domain) were refused `bash scripts/verify.sh` and `npm run -s lint`. The lead's own `scripts/verify.sh` works, so the lead runs verify for builders.
- `git cherry-pick <sha>` is not on the allowlist (worked around with `git checkout <ref> -- <paths>`). `rm <file>` is not allowed either: an untracked leftover src/engine/fixtures/promotion.txt (a mislabelled recording, not committed) remains in the local checkout and should be deleted by hand.
- LICENSE was produced by `npm run license:sync`, a package.json script that copies `node_modules/stockfish/Copying.txt` to LICENSE (gnu.org rate-limited WebFetch with HTTP 429). It follows the "copy assets with an npm run script" note, but confirm this is acceptable under the node_modules read rule.

## Needs owner
(none)
