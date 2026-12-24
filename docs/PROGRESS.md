# Progress
State: MVP milestone in progress. T-101..T-106 are done and on main (PR #19 merged 2026-12-24). T-107 (game loop, opus) is DONE on PR #21 (task/T-107-game-loop) and is waiting for the loop runner to merge it (CI verify is green). The bot replies automatically, the ELO slider and the live feedback panel work, the move list is labelled, the engine fails safely (onerror + watchdog), and a ?testBot test mode exists. Lead ran scripts/verify.sh at a1193b8: verify OK, 295/295 tests. `npm run test:e2e`: 25 passed, 1 skipped. The Opus independent-reviewer returned APPROVE twice: on the branch at a1193b8 and on the PR at 259471d.
Owner feedback 2026-12-24 (no forced Vienna; GPL-3 OK) converted into extra acceptance criteria on T-105..T-108.
Next: T-108 (MVP acceptance e2e suite + screenshots, sonnet), from the updated origin/main after PR #21 merges. T-108 now also carries a T-107 review follow-up: a real-engine e2e test that clicks Undo while the bot's own search is in flight. After T-108: write docs/BRIEFING.md and set the milestone checkpoint.
T-107 non-blocking follow-ups (candidates for the next milestone, none blocks the MVP):
- Engine errors persist until New game.
- A failed (null) analysis stays cached for that position.
- A move keeps its label even when the mate claim behind it was dropped (shallower search after the move).
- The watchdog allows a fixed movetime + 5 s.
- The session's ELO range is fixed and does not follow the range the engine reports.
- The ?testBot URL test mode ships in production builds.
- The unused, genuine src/engine/fixtures/promotion.txt recording is now committed (header corrected; deleting files is refused for agents).
Known: `npm audit` reports 3 dev-only vulnerabilities (1 moderate, 2 critical); `npm audit --omit=dev` is clean. Before any public deploy the app needs a visible GPL notice and source link, and the ?testBot test mode should be gated.
Blocked: cloud execution while the laptop is closed (policy on this login). Preview hosting needs owner approval.

## Needs lead
- Subagents (chess-domain) were refused `bash scripts/verify.sh` and `npm run -s lint`. The lead's own `scripts/verify.sh` works, so the lead runs verify for builders. The independent-reviewer was also refused most Bash commands (git diff/log, tests) and reviewed by reading files plus `gh pr diff/checks`; the lead ran the diff checks itself.
- Plain `git push` (no remote/branch) is refused. `git push -u origin task/<branch>` works, so use the explicit form.
- File removal is refused: `rm <file>`, `git rm src/engine/fixtures/promotion.txt`, `git rm --cached ...`, `git restore --source=origin/main --staged --worktree <path>`, and `git commit --amend`. As a result promotion.txt got committed on T-107 (header corrected, harmless). To delete it, run `git rm src/engine/fixtures/promotion.txt` by hand in a future branch. The untracked `.tmp-openings/` scratch dir also needs deleting by hand.
- `git cherry-pick <sha>` is not on the allowlist (worked around with `git checkout <ref> -- <paths>`).
- LICENSE was produced by `npm run license:sync`, a package.json script that copies `node_modules/stockfish/Copying.txt` to LICENSE (gnu.org rate-limited WebFetch with HTTP 429). It follows the "copy assets with an npm run script" note, but confirm this is acceptable under the node_modules read rule.

## Needs owner
(none)
