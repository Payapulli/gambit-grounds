# Briefing: M5 Repertoire intelligence (Games and gaps)

## What is done
- **Import your Chess.com games** (T-501, T-502): type your username on the new Games and gaps screen and the app fetches your public games in the browser and stores them locally (progress schema v3). Nothing leaves your machine except the request to Chess.com.
- **Matching and gaps** (T-503, T-504): each game is matched against your repertoire. The app shows how often you left your lines, the exact positions where you left them (with the move you played and the move your repertoire expected), your record in those positions, and "gaps" (positions your repertoire does not cover yet, including ones never seen in your games). Formulas are in D49.
- **Games and gaps screen** (T-507): summary, "left lines" list (each row opens the Explorer at that position, T-506), gaps list, and a clear-data button with confirmation.
- **Gap view** (T-508): board, your record there and the engine's top 3 replies, labelled "Ideas to consider, not a repertoire yet". Viewing a gap never changes your repertoire.
- **Daily Lines bonus** (T-509): lines you actually left in real games get a higher weight in the daily selection.
- **Privacy guard** (T-505): the build fails if a real-looking Chess.com account or game id is committed. The loop only ever used synthetic fixtures with fake names.
- **Acceptance suite** (T-510): `e2e/m5-acceptance.spec.ts` plus screenshots `docs/screenshots/m5-*.png` (synthetic data only, 1280x720 and 390x844).

## How to try it (with your own username)
1. `cd /Users/payapullijoshua/gambit-grounds && npm run start`
2. Open http://localhost:5173/#/gaps (or use "Games and gaps" in the nav).
3. Type your Chess.com username and press Import. Read the summary, click a "left line" row to open the Explorer there, and click "View gap" on a gap to see the engine's top 3 ideas.
4. Clear all imported data any time with the clear button (it asks you to confirm). Reloading keeps your data.
If you see old behaviour, stop any other dev server on port 5173 first.

## What was verified
- `scripts/verify.sh`: OK, 1658 unit tests (91 files), lint, typecheck, build.
- Full e2e on a fresh server (port 6078): 179 passed, 8 skipped (stability specs), 4 failed under load (m4-acceptance mobile, manual-mode "switching on", out-of-book-latency, review). Those four files re-run alone: 15 of 15 passed. They are timing-sensitive with the real engine; CI runs its own server.
- New acceptance tests (2) pass: import, summary, left-line opens Explorer, gap view with 3 engine rows, clear with confirmation, reload keeps data, 404 user, 429 then Retry. A catch-all route fails the test on any other chess.com request.
- Earlier tests changed in M5: e2e/home.spec.ts and e2e/storage-robustness.spec.ts (schema v2 expectations became v3 in T-501) and the nav allowlist in e2e/layout.spec.ts (new Games and gaps link). Nothing deleted or weakened; details are in each task's `evidence`.
- Every task was reviewed by `independent-reviewer` (APPROVE recorded in tasks.json).

## Known issues
- Not verified with real Chess.com data (by design); the first real import is yours. Very large archives may be slow; there is a "Load older" control but no e2e for it yet.
- Gap view ideas are engine output only, no coach notes. Follow-ups from reviews: cap deep-link line length; reset board selection after a bad deep link; component test for black-at-bottom orientation.
- Stale vite on port 5173 and `.tmp-*` / regenerated PNG files need cleaning by the lead.
- Coach notes are still all `draft`.

## Decisions needed
- Flip reviewed `draft` coach notes to `approved`?
- Does the gap list match what you want to act on (try it on your real games and tell me)?

## Recommended next milestone
Turn gaps into repertoire: let you add a chosen gap idea to a repertoire line, with a coach note built from the engine and explorer data, then feed it into Daily Lines. M5 ends at an owner checkpoint: no next milestone is started.
