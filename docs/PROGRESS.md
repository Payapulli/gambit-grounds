# Progress
State: MVP accepted by the owner (2026-12-24). Milestone M2 (coach brain) is active: see docs/milestones/M2-coach-brain.md, docs/NORTH_STAR.md (ChessReps as the model) and the 2026-12-24 entry in docs/FEEDBACK.md.
Planned 2026-12-24 (Opus planning pass): M2 split into 14 tasks T-201..T-214 in backlog/tasks.json (arrow keys; engine determinism + error recovery; prod hardening; full ECO names; Lichess explorer snapshot + book depth; deviation-with-frequency; explanation engine v2 with provenance; feedback card + glossary; ideas schema/validator/check-citations; Vienna ideas; KID ideas; plan tag with off-plan safety rule; Ideas panel + line notes; M2 acceptance). Opus: T-202, T-207, T-209, T-210, T-211, T-212.
T-201 (arrow keys) done 2026-12-24: PR #24 merged into main (f7c8176).
T-202 (engine determinism, opus) in_progress on branch task/T-202-engine-determinism: chess-domain builder (Opus) implementing; next: lead runs verify.sh + e2e + stability spec, then independent-reviewer (Opus), PR. Note: three regenerated PNGs under docs/screenshots/ are left uncommitted in the working tree (stray from an e2e run; `git stash` was refused). Note: e2e "Inaccuracy 2.Qh5" is flaky in some full runs (45 cp loss near threshold; T-202 should fix). Plain Left/Right no longer move board square focus (D19).
Blocked: cloud execution while laptop is closed (policy on this login). Preview hosting needs owner approval.

## Needs lead
- Resolved by the lead 2026-12-24: unused `src/engine/fixtures/promotion.txt` and `e2e/probe.spec.ts` deleted; `.tmp-openings/` removed; `npm run license:sync` (copies the GPL text from the stockfish package) is accepted.
- Delegates (qa-tester, chess-domain, reviewer subagent) have had Bash refused for verify/lint; the TPM runs those itself. `git cherry-pick` and backgrounded `npm start` are not allowed.
- Agents cannot `rm` / `git rm`, plain `git push` (use `git push -u origin task/<id>-<slug>`), or amend. Ask the lead for any deletion.

## Needs owner
(none yet; if the Lichess explorer needs a token the TPM will say so here)
