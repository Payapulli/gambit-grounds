# Briefing: M4d five-move drills

See docs/BRIEFING-M4d.md (identical content).

## What changed
- Every Daily Lines drill now gives you at least 5 of your own moves wherever the book data allows (T-651, D54). Where data runs out first, the end card says "Book data ends here."
- An end-to-end test (T-652) plays a full correct line in each of the three openings and checks 5 or more of your moves.

## How to try it
`cd /Users/payapullijoshua/gambit-grounds && npm run start`, open http://localhost:5173. Stop any old dev server on port 5173 first. Screenshots: docs/screenshots/m4d-*.png.

## What was verified
- scripts/verify.sh passes; `e2e/m4d-acceptance.spec.ts` passes at 1280x720 and 390x844 on a fresh server; independent-reviewer APPROVE on T-651 and T-652.

## Data gaps
Listed in docs/DATA_GAPS.md (Vienna 2...Nc6, 3.Bc4 Bc5, KID 4.Nf3, Caro-Kann 3.f3 no longer drilled until deeper data is fetched).

## Known issues
- Stale dev server on :5173 serves old code. Untracked `.tmp-*` and zzprobe files need deleting by the lead.

## Decisions needed
- Fetch deeper masters data for the gaps? Recommended next: close the gaps, then the draft coach notes.
