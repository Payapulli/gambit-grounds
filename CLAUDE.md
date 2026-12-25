# Gambit Grounds: agent instructions

Personal chess opening coach. The owner is the product owner and does not write or review code.
Start every session by reading `docs/PROGRESS.md`, then `backlog/tasks.json`, then `docs/FEEDBACK.md`.

## Rules
- Single source of truth for task status: `backlog/tasks.json`. Do not track status anywhere else.
- A task is done only when `scripts/verify.sh` passes AND its acceptance criteria have evidence recorded in the task entry. Agent claims are not evidence.
- Never delete or weaken tests or acceptance criteria to make a task pass.
- Chess content (moves, explanations, theory) must come from engine analysis, explorer data, or cited sources under the M2 Source rules (docs/milestones/M2-coach-brain.md; verbatim quote, permalink, allowed pages only). Never invent opening claims; no runtime LLM text in the app. Coach notes are written at build time from fact packets and must pass the validator (D45); never ship an unvalidated note.
- Never commit secrets. Never touch files outside this repo. Never use BCG or other employer accounts, data or resources.
- Git identity is the repo-local personal no-reply email. GitHub CLI: `GH_CONFIG_DIR=~/.config/gh-personal` is already exported by the loop runner and the owner's shell; run plain `gh ...` with no env prefix (a prefix breaks permission matching).
- Branch per task (`task/<id>-slug`), PR into `main`, never push directly to `main` (it is protected). The owner does NOT review PRs: `independent-reviewer` does. Task PRs are merged by the loop runner (scripts/milestone-loop.sh) only when CI is green AND the reviewer's verdict is APPROVE, recorded on the task with evidence. Agents never merge; never mark a task done on CHANGES_REQUESTED.
- Limits per unattended session: 3 tasks, 2 hours, 3 fix attempts per task, 2 concurrent agents. If a fix fails, investigate the cause before retrying. On the limit, record the blocker in `docs/PROGRESS.md` and stop.
- Do not publish or deploy externally without owner approval.

## Docs map
PRODUCT, ARCHITECTURE, OPERATING_MODEL, HARNESS, ROADMAP, DECISIONS, PROGRESS, FEEDBACK in `docs/`.
