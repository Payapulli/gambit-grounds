# Briefing: M4e unusual replies and replay

See docs/BRIEFING-M4e.md (identical content).

## What changed
- Daily Lines now sometimes plays an engine-found unusual reply instead of the book reply (T-662). It is tagged "Unusual reply". After your answer the app shows how much worse Stockfish rates it for them (in pawns) and the move that punishes it.
- A setting (Off / Sometimes / Often) controls how often. Default is Sometimes. It is saved with your progress (Settings page).
- You can replay a finished daily line as practice (T-653). The replay plays the same unusual reply and does not change your spaced-repetition schedule.
- An end-to-end test plays a full drill in each opening with the setting at Often and checks the tag appears (T-663).

## How to try it
`cd /Users/payapullijoshua/gambit-grounds && npm run start`, open http://localhost:5173 (stop any old server on port 5173 first). Open Settings, choose "Often", then Daily Lines and Start. Screenshots: docs/screenshots/m4e-*.png (synthetic only).

## What was verified
- scripts/verify.sh passes (about 1773 unit tests); CI green on each task PR.
- e2e/unusual-replies.spec.ts and e2e/m4e-acceptance.spec.ts (all three openings, setting at Often, tag seen).
- independent-reviewer APPROVE on T-662 (at the merge commit) and T-653.
- All unusual-reply numbers come from Stockfish analysis; no invented chess claims.

## Known issues
- When the unusual branch is shorter than the target length the day falls back to a normal line, so the real rate is slightly below the nominal one.
- Data gaps from M4d are still listed in docs/DATA_GAPS.md.

## Decisions needed
- Optional: real 1000-1400 rating statistics for the unusual replies need a Lichess personal token. You would create a free token at lichess.org; nothing is done without your say.
- Next milestone: M5b (repertoire map and leak finder) is queued. M4e ends at an OWNER CHECKPOINT; approve to continue.
