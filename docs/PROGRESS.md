# Progress
State (2026-12-23): MVP milestone active (brief: docs/milestones/MVP.md). MVP planned into 8 tasks, T-101..T-108, in backlog/tasks.json (each has a priority, dependencies, an owner agent, a model and a reason, plus measurable acceptance criteria). No code yet. The plan is saved through PR `task/T-100-plan-mvp`.
Order: T-101 scaffold, then T-102 rules (Opus), then T-103 board UI, T-104 Stockfish engine (Opus) and T-105 Vienna book. After those: T-106 classification and explanations (Opus), T-107 game loop wiring (Opus), T-108 e2e suite and screenshots.
The TPM writes docs/BRIEFING.md at the milestone checkpoint, using the `npm start` command and screenshots that T-101 and T-108 produce.
Next: build T-101 (scaffold, Sonnet) once PR #4 (this plan) is approved and merged.
Blocked: cloud execution while the laptop is closed (policy on this login). Preview hosting needs owner approval.

## Needs owner
- Licence (FYI, no action unless you object): Stockfish is GPL-3. T-104 will add a GPL-3.0 compatible LICENSE to this public repo and record it in DECISIONS. Say so in FEEDBACK.md if you want something else.
- Black repertoire: the brief asks for "a Black repertoire answer". The plan reads it as Black's replies to the Vienna (1.e4 e5 2.Nc3), with a main answer taken from cited data. Say so if you meant a defence to 1.e4 in general.
- Housekeeping: T-000 (M0 harness smoke test) is still `todo` while ROADMAP says M0 is done. It is outside the active milestone, so the loop leaves it alone.
