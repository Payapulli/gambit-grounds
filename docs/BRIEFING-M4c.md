# Briefing: M4c Daily Lines fixes and redesign

(Copy of docs/BRIEFING.md at the time M4c finished. M4c ends at an OWNER CHECKPOINT.)

## What is done
- **A wrong move stays on the board** (T-601): the line stops there and the card shows the correct moves and the other playable moves.
- **Refresh keeps your place** (T-602): one fixed line per opening per day; reloading resumes the same line with the same opponent replies. "Practise again" is gone.
- **Ratings move once** (T-603): a refresh, a resume or a replay never changes your opening or overall rating.
- **Vienna Gambit (3.f4) is a repertoire line, not a mistake** (T-606).
- **Fairer judging** (T-607): not being in the engine's top 3 is never a mistake; only a real win-chance drop counts (D51 addendum in docs/DECISIONS.md).
- **Correct and continue** (T-609): a mistake is taken back, explained, and you then play the correct line.
- **Redesign** (T-604): a start screen with your rating, a focused puzzle-style drill screen, and a "Come back tomorrow" finish screen.
- **Eval bar on the Daily Lines board** (T-608).
- **Acceptance suite** (T-605): `e2e/m4c-acceptance.spec.ts` plays a fresh start, a full correct line, a wrong move, a reload mid-drill, the finish screen, a reload after the end, and the next day.

## How to try it
`cd /Users/payapullijoshua/gambit-grounds && npm run start`, then open http://localhost:5173 (Daily Lines is the home screen; `/?repertoire` shows the repertoire). Play a line, deliberately play a wrong move, refresh mid-line, finish all three openings, and refresh again. Screenshots: docs/screenshots/m4c-*.png (1280x720 and 390x844, synthetic data).

## What was verified
- scripts/verify.sh passes (97 files, 1713 tests).
- `e2e/m4c-acceptance.spec.ts` passes at 1280x720 and 390x844 against the real engine on a fresh server. It checks that a reload mid-drill keeps the same line and replies, that ratings are identical after a reload at the end, and that the next day plans different lines without moving ratings.
- Each earlier task (T-601 to T-609) was approved by `independent-reviewer` with evidence in backlog/tasks.json. No test or acceptance criterion was deleted or weakened.

## Known issues
- A stale dev server on port 5173 can serve an old checkout; stop it before running e2e.
- All coach notes are still `draft`.
- Tidy-up for the lead: delete untracked `.tmp-*` files and discard regenerated PNGs under docs/screenshots (other than m4c-*.png).
- The builder agents were often denied Bash, so the TPM did much of the implementation directly.

## Decisions needed
- Flip the reviewed coach notes to approved?
- Rename "Common mistakes" to "Moves to avoid"?
- Proceed to M5.

## Recommended next milestone
M5 (repertoire intelligence).
