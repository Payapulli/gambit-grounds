# Progress
State: MVP milestone planned (T-101..T-108; see docs/ROADMAP.md and docs/milestones/MVP.md). Free-play amendment merged (2026-12-24).
The first build passes were refused at the shell (the allowlist had no npm); this change adds build commands and makes the runner stop after 2 no-progress passes.
In progress (2026-12-24 pass): T-101 scaffold on branch task/T-101-scaffold-v2 (old stale branch task/T-101-scaffold left alone). Builder could not run Bash, so the lead wrote the scaffold. verify.sh and e2e pass locally; branch pushed (commit on task/T-101-scaffold-v2). independent-reviewer is running. Still to do: record verdict, remove accidentally committed tsconfig.tsbuildinfo (git rm --cached was denied), open PR, merge on APPROVE + green CI.
T-101 built, verified and approved; waiting on merge of PR #9. Next: T-102 (chess rules module, Opus), then T-103 onward in dependency order.
Blocked: cloud execution while laptop is closed (policy on this login). Preview hosting needs owner approval.

## Decisions already answered by the owner
- Licence: GPL-3 is fine (Stockfish is GPL-3).
- "Black repertoire" means Black's replies to the Vienna; the game itself is free play from the standard starting position (see FEEDBACK.md 2026-12-24).
- T-000 (old harness check) is left untouched.

## Needs owner
- Sandbox denies `git rm`, `git rm --cached` and `git restore --staged`, so tsconfig.tsbuildinfo (committed by mistake in T-101, PR #9) stays tracked. Please run `git rm --cached tsconfig.tsbuildinfo` once, or allow it.
- PR #9 (T-101): branch and PR reviews APPROVE (recorded as a PR comment), CI green, but NOT merged: the sandbox denied `gh pr merge 9 --squash --delete-branch --match-head-commit <sha>` (also with a literal sha). Please merge PR #9 (or allow that command); tasks.json on the branch already marks T-101 done, so main only reflects it after the merge. Do not start T-102 until PR #9 is merged. The reviewer agent has no Bash in this sandbox, so it reviews by reading files.
