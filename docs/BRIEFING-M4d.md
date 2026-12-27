# Briefing: M4d five-move drills

(Also saved as docs/BRIEFING.md. M4d ends at an OWNER CHECKPOINT.)

## What changed
- Every Daily Lines drill now gives you at least 5 of your own moves wherever the book data allows (T-651, D54). The opponent's replies are steered to lines that reach 5.
- Where the data runs out first, the end card says "Book data ends here." No moves are invented.
- T-652: an end-to-end test plays a full correct line in each of the three openings and checks the progress strip shows 5 or more of your moves.

## How to try it
`cd /Users/payapullijoshua/gambit-grounds && npm run start`, then open http://localhost:5173 and play the three Daily Lines drills. Stop any old dev server on port 5173 first, or you may see old behaviour. Screenshots: docs/screenshots/m4d-*.png (synthetic).

## What was verified
- scripts/verify.sh passes (1726+ tests).
- `e2e/m4d-acceptance.spec.ts` passes at 1280x720 and 390x844 against a fresh server: Vienna, King's Indian and Caro-Kann each show at least 5 completed steps, no mistakes.
- T-651 and T-652 were each approved by `independent-reviewer`; evidence is in backlog/tasks.json.

## Data gaps (full list: docs/DATA_GAPS.md)
These replies are no longer drilled until deeper masters data is fetched: Vienna 2...Nc6 (1880 games, max 4 of your moves), Vienna 3.Bc4 Bc5, King's Indian 4.Nf3 after 3.Nc3 Bg7, Caro-Kann 3.f3. 49 lines can still end short, all after a non-main accepted move of yours.

## Known issues
- A stale dev server on port 5173 can serve old code (Playwright reuses it). The new e2e now fails fast on this.
- Tidy-up for the lead: delete untracked `.tmp-*.config.ts`, `.tmp-pr651.md`, `e2e/zzprobe.spec.ts`, `src/repertoire/zzprobe.test.ts`; discard regenerated PNGs under docs/screenshots (m4c-*, m4-repertoire-*).

## Decisions needed
- Fetch deeper masters data for the gap positions (this widens the drilled lines)? 
- Recommended next milestone: close the data gaps, then continue with coach notes still in `draft`.
