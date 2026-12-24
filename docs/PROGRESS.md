# Progress
State: MVP accepted by the owner (2026-12-24). Milestone M2 (coach brain) is active: see docs/milestones/M2-coach-brain.md, docs/NORTH_STAR.md (ChessReps as the model) and the 2026-12-24 entry in docs/FEEDBACK.md.
Planned 2026-12-24 (Opus planning pass): M2 split into 14 tasks T-201..T-214 in backlog/tasks.json (arrow keys; engine determinism + error recovery; prod hardening; full ECO names; Lichess explorer snapshot + book depth; deviation-with-frequency; explanation engine v2 with provenance; feedback card + glossary; ideas schema/validator/check-citations; Vienna ideas; KID ideas; plan tag with off-plan safety rule; Ideas panel + line notes; M2 acceptance). Opus: T-202, T-207, T-209, T-210, T-211, T-212.
T-201 (arrow keys) done 2026-12-24: PR #24 merged into main (f7c8176).
T-202 (engine determinism, opus) done 2026-12-24: PR #26 (branch task/T-202-engine-determinism), reviewer (Opus) APPROVE at 1b1791d, first attempt; awaiting runner merge. Classification analysis is now `go depth 18 movetime 1500` after Clear Hash; labels identical across 3 real-engine runs on 15 cases (9 near a threshold), `npm run test:stability`. Engine crashes/hangs now auto-restart the worker (no New game).
Reviewer follow-ups: new task T-215 (priority 2, opus): out-of-book latency guard (bot reply < 3 s / feedback < 2 s can be exceeded when the user moves during an advance analysis; the timing e2e only uses book moves) and a stale "Restarting the engine" banner. `?testEngineFault` production gating added to T-203.
Next: T-215, from the updated origin/main in the next pass.
Note: three regenerated PNGs under docs/screenshots/ are left uncommitted in the working tree (stray from an earlier e2e run; `git stash` was refused). The lead may discard them. Note: e2e "Inaccuracy 2.Qh5" is flaky in some full runs (45 cp loss near threshold; T-202 should fix). Plain Left/Right no longer move board square focus (D19).
T-215 (opus) done 2026-12-24: PR #27 (branch task/T-215-out-of-book-latency), reviewer (Opus) APPROVE at de2c11a, first attempt; awaiting runner merge. Bot runs on a second engine worker (D21); worst out-of-book feedback 685 ms, bot reply 1228 ms. Reviewer follow-ups (non-blocking, fold into T-203/T-214): stability with parallel bot search, stricter latency assertion (real label), ARCHITECTURE.md line 26 (one engine), needs-action banner wording when the bot lane fails.
Next: T-203 (production hardening) in the next pass, from the updated origin/main. Needs lead: delete untracked `.tmp-pr215.md` in the repo root.
T-203 done 2026-12-24: PR #30 (branch task/T-203-prod-hardening), reviewer APPROVE at 79c8603, first attempt; awaiting runner merge. verify OK 339 tests, e2e 51 passed. npm audit: 3 dev-only vitest/tinypool advisories, breaking fix only (D32); suggest a separate vitest 4.1.12 upgrade task. Delegated builder had Bash refused; TPM ran verify itself.
Next: T-204 (full ECO names) in the next pass, from the updated origin/main. Needs lead: six regenerated PNGs under docs/screenshots/ and `.tmp-pr215.md` are uncommitted strays; discard.
Blocked: cloud execution while laptop is closed (policy on this login). Preview hosting needs owner approval.

## Needs lead
- Resolved by the lead 2026-12-24: unused `src/engine/fixtures/promotion.txt` and `e2e/probe.spec.ts` deleted; `.tmp-openings/` removed; `npm run license:sync` (copies the GPL text from the stockfish package) is accepted.
- Delegates (qa-tester, chess-domain, reviewer subagent) have had Bash refused for verify/lint; the TPM runs those itself. `git cherry-pick` and backgrounded `npm start` are not allowed.
- Agents cannot `rm` / `git rm`, plain `git push` (use `git push -u origin task/<id>-<slug>`), or amend. Ask the lead for any deletion.

## Needs owner
(none yet; if the Lichess explorer needs a token the TPM will say so here)
