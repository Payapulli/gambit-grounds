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
