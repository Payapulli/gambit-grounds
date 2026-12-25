# Briefing: M3 (coach voice + UI refresh), finished 2026-12-25

M3 is complete: every task T-301..T-315 is done, none blocked. The loop continues to M4 (daily lines) under your standing instruction.

## What is done
- **Figurine notation** (T-301): moves show piece icons in the move list and engine lines.
- **Engine panel** (T-302): tabs, Analysis on/off switch, search depth and engine name, eval badge per line, chevron to expand a line.
- **Explore tab** (T-303): masters' moves in the current position with counts and percentages (saved Lichess snapshot).
- **Arrows and layout** (T-304): thinner arrows, best move prominent; layout fits 1280x720, 1440x900 and mobile.
- **Coach pipeline** (T-305..T-311, T-315): board-fact detectors, fact packets, a strict note validator (closed vocabulary, claims checked against the board), a voice guide, and 55 reviewed notes over 28 Vienna positions.
- **Coach section in the app** (T-312): a noted move shows line idea, why, what to watch, and what the other moves mean. Sources are a collapsed footnote.
- **Mistake reasons** (T-313): a mistake with no curated note gets one board-confirmed sentence, for example "Your bishop on f7 is open to capture, and your opponent takes it with Kxf7."
- **Acceptance** (T-314): `e2e/m3-acceptance.spec.ts` and `docs/COACH_SAMPLES.md` (10 real notes with their review verdicts).

## How to try it
`npm install`, `npm run dev`, open http://localhost:5173. Play 1.e4 e5 2.Nc3 Nf6 3.Bc4 and read the Coach section. Try 3.Bxf7+ for the mistake reason, the Explore tab, the Analysis switch and the Arrows toggle in the gear menu.

## Verified
- `scripts/verify.sh`: OK, 1205 unit tests.
- `npm run test:e2e`: 135 passed, 7 skipped (opt-in suites). `npm run test:stability`: 3 passed, labels unchanged with top-3 searches on or off.
- `npm run notes:validate`: all 55 notes pass.
- Every task has an independent-reviewer APPROVE with evidence in `backlog/tasks.json`.
- Earlier tests changed during M3 (wording, layout or selector updates only, no assertion weakened): e2e acceptance, feedback-card, ideas-panel, layout, manual-mode, m2-acceptance, engine-panel, coach-card, notes-packets, arrow-nav, board, branch, eval-bar, game-loop; unit tests feedbackView, explain (+golden), feedback, engine, coachNotes, linesView, session.topLines, uci, coachDetectors and the coach/notes suites. The reasons are in each task's evidence (new UI structure, figurine markup, reworded coach sentences, stricter checks).

## Known issues and reviewer follow-ups (non-blocking)
- The eval-swing sentence in mistake reasons is not linted.
- "Allows mate" reasons may name a mate that is not the engine's reply; "can answer with" would be safer wording.
- The only-defender and pinned-defender reasons can be beside the point on a quiet reply.
- A withheld-label card shows "Reason ... not determined" next to "Not evaluated".
- Unit-test engine data is synthetic; the real engine is covered by e2e.
- 8 strategic-advice items in `docs/COACH_AUDIT.md` are for you to judge. The 3.g3 d5 4.exd5 c6 versus Nxd5 coverage gap remains.
- The "Common mistakes" label may overstate low-margin entries; "Weaker tries" may fit better.

## Decisions needed
None blocking. Optional: all 55 Vienna notes are still marked `draft` although each passed the T-311 review. The app shows them either way. Say if you want them marked `approved`.

## Recommended next
M4 (daily lines), starting automatically.
