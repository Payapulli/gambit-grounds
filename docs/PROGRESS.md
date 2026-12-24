# Progress
State: MVP accepted by the owner (2026-12-24). Milestone M2 (coach brain) is active: see docs/milestones/M2-coach-brain.md, docs/NORTH_STAR.md (ChessReps as the model) and the 2026-12-24 entry in docs/FEEDBACK.md.
Next: an Opus planning pass breaks M2 into tasks (arrow keys, explanation layer, ideas layer + data + citation checker, book import, hardening), then the loop builds them.
Blocked: cloud execution while laptop is closed (policy on this login). Preview hosting needs owner approval.

## Needs lead
- Resolved by the lead 2026-12-24: unused `src/engine/fixtures/promotion.txt` and `e2e/probe.spec.ts` deleted; `.tmp-openings/` removed; `npm run license:sync` (copies the GPL text from the stockfish package) is accepted.
- Delegates (qa-tester, chess-domain, reviewer subagent) have had Bash refused for verify/lint; the TPM runs those itself. `git cherry-pick` and backgrounded `npm start` are not allowed.
- Agents cannot `rm` / `git rm`, plain `git push` (use `git push -u origin task/<id>-<slug>`), or amend. Ask the lead for any deletion.

## Needs owner
(none yet; if the Lichess explorer needs a token the TPM will say so here)
