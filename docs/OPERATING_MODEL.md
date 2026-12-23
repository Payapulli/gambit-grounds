# Operating model
Owner: product direction, testing, plain-English feedback. Engineering lead (Claude): architecture, delegation, integration, reporting.
Loop: read state -> pick top eligible task -> define acceptance criteria -> branch -> delegate -> test -> independent review -> fix (max 3) -> verify with evidence -> commit/PR -> update tasks.json and PROGRESS.md -> next task or stop.
Stop at: product review checkpoint, session limits (see CLAUDE.md), or a recorded blocker.
Check-in briefing format: done, what to try, what is verified, in progress, issues, decisions needed, recommended next milestone, usage.
