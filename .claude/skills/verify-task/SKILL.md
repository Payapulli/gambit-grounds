---
name: verify-task
description: Prove a backlog task is done with objective evidence before marking it complete.
---
1. Run `scripts/verify.sh`; it must exit 0.
2. For each acceptance criterion in `backlog/tasks.json`, run a command or test that demonstrates it; record command and result summary in `evidence`.
3. Only then set status to `done`. If anything fails, increment `attempts`; at 3, set `blocked` with the cause and stop.
