# Progress
Latest: T-103 is `done` (PR #14, APPROVE at 565881e, verify OK, e2e 12/12). The runner merges it once CI is green. Next action: T-104 (Stockfish, Opus) from updated origin/main; it needs web/package access for cited data (see Needs owner). T-105 and T-106 are also open. T-107 must make Undo take back the bot reply too.
Update (2026-12-24, later pass): PRs #9 and #11/#12 are merged, so main now has the scaffold and T-102. T-103 (board UI) is `in_progress` on branch task/T-103-board-ui with the frontend-ux builder (Sonnet) still running. Builder finished and committed df6ecaf; verify.sh OK (66 unit tests) and e2e 12/12 pass. Branch review APPROVE at df6ecaf. PR #14 first review: CHANGES_REQUESTED (procedural: evidence missing; attempt 1). Evidence recorded in 565881e and pushed; re-review running. Next action: on APPROVE, record verdict, sha and evidence in tasks.json, and mark done; on CHANGES_REQUESTED, fix (attempt 2, Opus). Note: `git pull` is denied in this sandbox; use `git fetch` and `git switch -c ... origin/main`.
State (2026-12-24, pass ~03:00Z): MVP milestone in progress (T-101..T-108; see docs/ROADMAP.md and docs/milestones/MVP.md). Free-play amendment merged.
- T-101 scaffold: approved, CI green, PR #9 still OPEN. The merge is refused by the sandbox (see Needs owner).
- T-102 chess rules module: built on branch task/T-102-chess-rules, stacked on T-101 because main has no scaffold yet. PR #11 has base task/T-101-scaffold-v2; GitHub retargets it to main when #9 is merged and its branch deleted. verify.sh passes (55 tests) and CI is green. Attempt 1 got CHANGES_REQUESTED (a stale resignation after jump-back + undo); attempt 2 fixed it. Branch review and PR #11 review (Opus) both APPROVE. Marked done on the branch, but it is NOT on main until #9 and #11 are merged.
- Next action: owner merges #9, then #11 (after it retargets to main). After that, T-103 (board UI, Sonnet), T-104 (Stockfish, Opus) and T-105 (Vienna book) can start from main.
Blocked: cloud execution while the laptop is closed (policy on this login). Preview hosting needs owner approval.

## Decisions already answered by the owner
- Licence: GPL-3 is fine (Stockfish is GPL-3).
- "Black repertoire" means Black's replies to the Vienna; the game itself is free play from the standard starting position (see FEEDBACK.md 2026-12-24).
- T-000 (old harness check) is left untouched.

## Needs owner
- Merge is still denied: `gh pr merge 9 --squash --delete-branch --match-head-commit 0bb9b67345d58021c442342e2ee391e119e25f4a` (also with `$(git rev-parse HEAD)`) was refused again on 2026-12-24. Please merge PR #9 (APPROVE + green CI), or allow `gh pr merge` in the allowlist. Then merge PR #11 the same way once it shows base `main` and CI is green. If GitHub does not retarget it, change the base to main and rebase. Until merges work, every later task has to be stacked, so the loop cannot get far.
- Web access (WebFetch, WebSearch, curl) is denied in the loop. Chess facts therefore cannot be checked against cited sources during a pass. T-102's perft counts are cited, but this pass could not re-fetch them. T-104 (Stockfish ELO range, licence) and T-105 (Lichess opening data) **need** web or package access to get cited data. Please allow WebFetch for chessprogramming.org, github.com, lichess.org and stockfishchess.org, or decide how cited data should reach the repo.
- `git rm --cached`, `git restore` and `git checkout -- <file>` are denied, so tsconfig.tsbuildinfo (committed by mistake in T-101) stays tracked. Please run `git rm --cached tsconfig.tsbuildinfo` once.
- `npm install chess.js` reported 3 known vulnerabilities (1 moderate, 2 critical) in the dependency tree, not yet investigated (`npm audit` not run).
- Reviewer and builder subagents cannot run Bash in this sandbox. They review by reading files, and the lead runs verify.sh.
