# Briefing: M4b Polish and more openings

(Copy of docs/BRIEFING.md at the time M4b finished.)

## What is done
- **Coach notes for all three openings.** King's Indian Defence has 90 coach notes and the Caro-Kann 67, next to the 55 for the Vienna Game. Each was written at build time from fact packets, passed the validator (D45), and was reviewed one by one by `independent-reviewer` (Opus). They show in the Coach section in Explorer mode and in the Daily Lines review (T-422 to T-426).
- Common mistakes show their eval margin (D50, T-413); mistake-reason wording fixes (T-412).
- Robustness of progress storage and drill engines (T-415, T-416); accessibility and copy (T-417).
- Follow-ups closed: T-414, T-418, T-419, T-420; vitest 4.1.12 with 0 audit vulnerabilities (T-421).

## How to try it
`cd /Users/payapullijoshua/gambit-grounds && npm run start`, then open http://localhost:5173 (Daily Lines home; `/?repertoire`). Play KID or Caro-Kann lines in Explorer to see notes, or miss a move in a drill to see one in Review.

## What was verified
verify.sh OK (1507 unit tests); notes:validate passes for all three sets; full e2e 173 passed, 8 skipped (fresh server, port 5926); test:stability 3 passed; COACH_SAMPLES has 10 Vienna + 5 KID + 5 Caro-Kann notes with audit verdicts; no earlier test deleted or weakened.

## Known issues
Stale dev server on 5173 possible; all notes still `draft`; "Common mistakes" heading may mislead; scratch `.tmp-*` files to clean.

## Decisions needed
Flip reviewed notes to approved? Rename "Common mistakes" to "Moves to avoid"? KID note 60 (Grunfeld position) keep or drop? Continue to M5.

## Recommended next milestone
M5 (repertoire intelligence).
