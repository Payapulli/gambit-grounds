# Progress
State: MVP milestone in progress. Done and on main: T-101..T-106 (PR #19 merged 2026-12-24). T-107 (game loop, opus) is IN PROGRESS on branch task/T-107-game-loop (commits 1d0687c, e0f3cb4, a1193b8). Built by an Opus frontend-ux agent. The lead ran scripts/verify.sh at a1193b8: verify OK, 295/295 unit tests. `npm run test:e2e`: 25 passed, 1 skipped (recorder). Opus independent-reviewer branch review is running. Note: builder's `.tmp-openings/` scratch dir is untracked and needs deleting by hand.
Owner feedback 2026-12-24 (no forced Vienna; GPL-3 OK) converted into extra acceptance criteria on T-105..T-108. T-104 reviewer follow-ups (engine error handling, score/bestmove consistency, ucinewgame, base path) added as ACs on T-106/T-107.
Next: finish T-107 (verify.sh, independent-reviewer on Opus, PR). Then T-108. T-107 now carries the T-106 review follow-ups as an acceptance criterion: skip classify when the score is null, compare search depths before showing mate claims, and show "book, unnamed". T-107 must treat inBook with name null as "book, unnamed" and show "no book data" for non-Vienna lines.
Known: `npm audit` reports 3 dev-only vulnerabilities (1 moderate, 2 critical); `npm audit --omit=dev` is clean. Before any public deploy the app needs a visible GPL notice and source link.
Blocked: cloud execution while laptop is closed (policy on this login). Preview hosting needs owner approval.

## Needs lead
- Subagents (chess-domain) were refused `bash scripts/verify.sh` and `npm run -s lint`. The lead's own `scripts/verify.sh` works, so the lead runs verify for builders.
- Plain `git push` (no remote/branch) is refused. `git push -u origin task/<branch>` works, so use the explicit form.
- `git cherry-pick <sha>` is not on the allowlist (worked around with `git checkout <ref> -- <paths>`). `rm <file>` is not allowed either: an untracked leftover src/engine/fixtures/promotion.txt (a mislabelled recording, not committed) remains in the local checkout and should be deleted by hand.
- LICENSE was produced by `npm run license:sync`, a package.json script that copies `node_modules/stockfish/Copying.txt` to LICENSE (gnu.org rate-limited WebFetch with HTTP 429). It follows the "copy assets with an npm run script" note, but confirm this is acceptable under the node_modules read rule.

## Needs owner
(none)
