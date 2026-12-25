# Harness
- `CLAUDE.md`: persistent rules, loaded each session.
- `.claude/agents/`: engineering-lead notes live in CLAUDE.md; specialists are frontend, backend, chess-domain, qa, reviewer. The reviewer is read-only.
- `.claude/skills/verify-task`: checklist for proving a task is done.
- `.claude/settings.json`: permissions (allow routine dev, deny secrets and force-push), hooks.
- Hooks: `guard.sh` (PreToolUse: blocks edits to tests/acceptance criteria deletions and secret files); `stop-check.sh` (Stop: warns if tasks.json has an in_progress task with failing verify; uses stop_hook_active so it can never loop).
- `scripts/verify.sh`: single gate (lint, typecheck, unit tests, secret scan). CI runs the same script.
- `backlog/tasks.json`: task status, acceptance criteria and evidence.
- `logs/`: structured run logs (JSONL) for each session.
- Not used: agent teams (experimental), Ralph plugin (third party), cloud sessions and routines (blocked by employer policy on this login).

## Autonomous milestone loop
- `tpm` agent (`.claude/agents/tpm.md`) leads each pass: plans the active milestone into tasks, delegates, verifies, opens PRs, writes `docs/BRIEFING.md` at the checkpoint.
- `scripts/milestone-loop.sh` runs fresh headless passes (`claude -p --agent tpm --permission-mode dontAsk`) until the milestone checkpoint. Caps: 6 passes, 2h, 25 min per pass, stops after 2 failed passes, `touch STOP` halts it. Lock file prevents double runs.
- The owner approves a milestone by setting `active_milestone` in `backlog/tasks.json` (the lead does this on request) and merges PRs at the checkpoint.
- Runs locally only: the machine must be awake (the script uses `caffeinate`). Closed-laptop execution is blocked by employer policy on this login (see D2).
- Untested until the first real milestone; the harness smoke test T-000 covers the gate and hooks only.

## Model routing
Default Sonnet. Each task carries `model` and `why` (set by the TPM when planning). Opus is used for complex orchestration/logic, for planning a milestone, and automatically after a task's first failed attempt (the loop runner picks `--model` per pass; the TPM sets the model per delegated subagent). Cost note: Opus uses the usage allowance faster, so it is reserved for work that needs it.

## Supervisor: keeping the loop alive (added 2026-12-24)
Why: the loop halts after two passes with no progress, and every real stall so far had a cause a program could have fixed or at least reported (dirty tree from regenerated screenshots, a data file nobody had downloaded, a command the builder may not run, a stale or conflicting PR). `scripts/supervise.sh` wraps the loop (one supervisor at a time via `logs/supervise.pid`; it waits while a loop is running and touches nothing in the tree then):
1. **Self-heal before every start (no loop running):** discard regenerated screenshots (count logged), delete scratch files, return to `main` and fast-forward. Uncommitted work that blocks the switch is kept in a named stash and recorded in `logs/supervisor-stashes.txt` and `runs.log`; nothing is dropped. Stale PR branches are left to the loop's own `try_merge` (`gh pr update-branch`); the supervisor does not push.
2. **Preflight:** a task may declare `"requires": ["path", ...]`. If an unfinished task needs a file that does not exist the supervisor writes `logs/needs-lead.txt` and notifies at once (the loop still starts so any other runnable task proceeds; if nothing else is runnable the same-blocker rule below stops it). The TPM adds `requires` to any task that depends on a file it cannot create itself.
3. **Diagnose** why the loop ended (category: permission, missing-input, ci, conflict, verify-failed, checkpoint, unclassified) from `logs/loop-run.out` and the tail of the last pass log, then restart.
4. **Limits:** the loop keeps its own per-run limits (6 passes, 2 h). The supervisor adds an OVERALL cap: 4 restarts and 6 h (`MAX_RESTARTS`, `MAX_TOTAL_SECONDS`), see D40. After `verify failed after pass` (usually a pass that ended mid-task) it commits the half-done work as a WIP commit on its task branch (never a stash) and restarts so the next pass can finish it; the third failure in a row stops and writes `logs/needs-lead.txt`. If the same category recurs with no task status change it stops, writes `logs/needs-lead.txt` (shown as NEEDS LEAD on the status screen) and sends a macOS notification.
It never merges PRs, never edits protected files, never widens permissions, and stops on the STOP file. The lead (interactive session) clears `needs-lead.txt` after fixing the cause.
Lead rule: when the builder asks for something it cannot do (download, delete, restore), the lead does it in the SAME turn it is noticed, and checks `logs/needs-lead.txt` and the status screen at the start of every turn.
Do not run the supervisor while you are editing in the same checkout: its cleanup keeps uncommitted work in a named stash (logged), but that is surprising mid-edit.
