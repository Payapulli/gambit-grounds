# Decisions
- D1 (2026-12-23) Name: Gambit Grounds. Public repo `Payapulli/gambit-grounds` under the owner's personal GitHub, approved by owner.
- D2 Claude runs on the owner's existing employer-provided login at the owner's choice. Employer policy blocks cloud scheduled tasks and remote control, so execution is local-first. No attempt to bypass.
- D3 Commits use the GitHub no-reply email. GitHub CLI uses an isolated config dir (`~/.config/gh-personal`).
- D4 Agent teams and the Ralph plugin are not used yet (experimental / third party). Bounded loop via native features and `scripts/`.
- D5 (2026-12-23) Added a TPM agent as the lead of each loop pass (subagents cannot spawn subagents, so it runs as the session agent). Loops are fresh sessions with state in the repo, not one long context.
- D6 Model routing: Sonnet default, Opus for complex logic/orchestration, milestone planning and escalation after a failed attempt. Owner asked for TPM judgement, so the rule lives in tpm.md.
- D7 (2026-12-23) Owner does not review PRs. independent-reviewer approves; TPM merges when CI is green and the verdict is APPROVE. Branch protection stays on (PR + passing check, admins included).
- D8 Roadmap re-scoped: first real milestone is a playable MVP (board + bot + book + move feedback); Chess.com import moves later. Hosting later, personal Vercel account only (owner suggested Vercel; will not use any employer account or entitlements).
- D9 (2026-12-23) Owner chose unattended background loops. Mitigations: dontAsk mode with a narrow allowlist (no bypassPermissions, no sudo, no MCP installs, no curl/wget, installs only with --ignore-scripts), bounded loop caps, STOP file.
