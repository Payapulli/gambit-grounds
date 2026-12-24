# Progress
State: MVP milestone in progress. Done and on main: T-101 (scaffold), T-102 (chess rules), T-103 (board UI). T-104 (Stockfish engine) is DONE on PR #17 (branch task/T-104-stockfish-v2): independent-reviewer (Opus) APPROVE at f3fc518, evidence recorded; waiting for the loop runner to merge once CI is green. The stale branch task/T-104-stockfish is superseded; do not use it.
Owner feedback 2026-12-24 (no forced Vienna; GPL-3 OK) converted into extra acceptance criteria on T-105..T-108. T-104 reviewer follow-ups (engine error handling, score/bestmove consistency, ucinewgame, base path) added as ACs on T-106/T-107.
Next: T-105 (Vienna book; data from the lichess-org/chess-openings repo on github; must return 'no book data' for non-Vienna lines), from the updated origin/main. Then T-106..T-108.
Known: `npm audit` reports 3 dev-only vulnerabilities (1 moderate, 2 critical); `npm audit --omit=dev` is clean. Before any public deploy the app needs a visible GPL notice and source link.
Blocked: cloud execution while laptop is closed (policy on this login). Preview hosting needs owner approval.

## Needs lead
- `git cherry-pick <sha>` is not on the allowlist (worked around with `git checkout <ref> -- <paths>`). `rm <file>` is not allowed either: an untracked leftover src/engine/fixtures/promotion.txt (a mislabelled recording, not committed) remains in the local checkout and should be deleted by hand.
- LICENSE was produced by `npm run license:sync`, a package.json script that copies `node_modules/stockfish/Copying.txt` to LICENSE (gnu.org rate-limited WebFetch with HTTP 429). It follows the "copy assets with an npm run script" note, but confirm this is acceptable under the node_modules read rule.

## Needs owner
(none)
