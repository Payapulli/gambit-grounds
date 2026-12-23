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
