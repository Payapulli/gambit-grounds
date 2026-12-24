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
Why: the loop halts after two passes with no progress, and every real stall so far had a cause a program could have fixed or at least reported (dirty tree from regenerated screenshots, stale PR branch, a data file nobody had downloaded, a command the builder may not run). `scripts/supervise.sh` wraps the loop:
1. **Self-heal before every start:** discard regenerated screenshots and scratch files, return to `main` and fast-forward, run `gh pr update-branch` on stale task PRs.
2. **Preflight:** a task may declare `"requires": ["path", ...]`; if a todo task needs a file that does not exist the supervisor says so immediately instead of burning passes. The TPM must add `requires` whenever a task depends on a file it cannot create itself (downloads, snapshots).
3. **Diagnose** why the loop ended from the last pass output (permission wall, missing input, CI failure, merge conflict, unclassified) and restart, up to MAX_RESTARTS (8).
4. **Same blocker twice with no task progress:** stop spinning, write `logs/needs-lead.txt` (shown as "NEEDS LEAD" on the status screen) and send a macOS notification.
It never merges, never edits protected files, never widens permissions, and stops on the STOP file. The lead (interactive Claude session) clears `needs-lead.txt` after fixing the cause.
Lead rule: when the builder asks for something it cannot do (download, delete, restore), the lead does it in the SAME turn it is noticed, and checks `logs/needs-lead.txt` and the status screen at the start of every turn.
