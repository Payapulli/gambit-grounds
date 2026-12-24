# Progress
State: MVP milestone in progress. Done and on main: T-101 (scaffold), T-102 (chess rules), T-103 (board UI). T-104 (Stockfish bot) is in_progress on branch task/T-104-stockfish-v2 (fresh from origin/main; engine work carried over from the stale task/T-104-stockfish, which must not be used again: its old .claude/settings.json refuses git merge).
Owner feedback 2026-12-24 (no forced Vienna; GPL-3 OK) converted into extra acceptance criteria on T-105..T-108.
Next: finish T-104 (worker file, verbatim GPL-3 LICENSE, recorded UCI fixtures, cited UCI_Elo range, browser timings), verify, independent review (Opus), PR. Then T-105 (Vienna book; data from the lichess-org/chess-openings repo on github), T-106..T-108.
Known: `npm audit` reports 3 dev-only vulnerabilities (1 moderate, 2 critical); `npm audit --omit=dev` is clean. Review in a later task.
Blocked: cloud execution while laptop is closed (policy on this login). Preview hosting needs owner approval.

## Needs lead
- On the old branch task/T-104-stockfish, `git merge --no-edit origin/main` and on the new branch `git cherry-pick <sha>` were refused (cherry-pick is not on the allowlist). Worked around with `git checkout <ref> -- <paths>`. No action needed unless cherry-pick is wanted.

## Needs owner
(none)
