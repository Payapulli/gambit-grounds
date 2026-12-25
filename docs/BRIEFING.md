> UPDATE 2026-12-25: the T-307 decision below was superseded by D46 (curated line notes, structural lint, every note reviewed). The loop continues with the rewritten T-307..T-314; ignore the "blocked" and "Decisions needed" sections.

# Briefing: M3 (coach voice + UI refresh), checkpoint 2026-12-25

M3 is paused at a checkpoint because one product decision is needed (see "Decisions needed").
The UI half (Part A) is finished. The coach-notes half (Part B) is finished up to the fact packets for the Vienna pilot, and stopped at the note validator.

## What is done
- **Figurine move notation** (T-301): moves show piece icons (♘f3) in the move list and engine lines.
- **Engine panel rebuild** (T-302): tabs, an Analysis on/off switch, search depth and the engine's name, eval badges per line, a chevron to expand a line.
- **Explore tab** (T-303): the moves masters played in the current position, with game counts and percentages, from the saved Lichess masters snapshot.
- **Arrows and dense layout** (T-304): restyled board arrows; the layout fits 1280x720, 1440x900 and mobile width.
- **Coach detectors** (T-305): board facts a coach note may mention (hanging pieces, pins, threats, the "sharp position" flag). Pinned pieces are handled correctly. The thresholds are recorded in D45.
- **Fact packets** (T-306, T-310): for each Vienna pilot position, a file with only checked facts: engine lines (Stockfish, fixed budget, repeatable), explorer counts, board facts, and quoted sources. 28 positions / 55 packets, rebuilt identically on every run.

## Not done (waiting on the decision)
- T-307 note validator: **blocked** after 3 failed reviews.
- T-308 wording rules, T-309 coach voice guide, T-311 the actual Vienna coach notes, T-312 the Coach section in the app, T-313 fallback templates, T-314 M3 acceptance: all wait on T-307.

## How to try it
`npm install`, then `npm run dev`, and open http://localhost:5173. Play a few moves of the Vienna (1.e4 e5 2.Nc3). Then look at the move icons, the engine panel (Analysis switch, depth, expand a line with the chevron), the Explore tab, and the arrows. Resize the window to check the layout.
The coach notes themselves are not in the app yet. The fact packets they will be written from are in `data/coach/packets/vienna.json`, and the list of positions is in `docs/COACH_SCOPE.md`.

## Verified
- `scripts/verify.sh`: OK, 845 unit tests (T-310 branch).
- `npm run notes:packets -- --check`: all 55 packets rebuilt the same with the real engine. `npm run notes:scope -- --check`: up to date.
- Citations check 69/69 (T-306).
- Each of T-301..T-306 and T-310 got an independent reviewer APPROVE (recorded in backlog/tasks.json with evidence). Full Playwright runs passed during Part A. One test is known to be flaky (the m2-acceptance Averbakh test); it passes when run alone.
- T-310's PR (#62) first failed CI because three whole-data tests ran past the 5-second default on the slower CI machine. They now have an explicit 30-second limit; no assertion changed. CI is green at 2493408.

## Issues
- The validator is the gate that stops invented chess claims from shipping. It reads free text by word order. Each fix closed one hole and another opened. Two examples that wrongly passed: "Black plays Bc4." (it never checked which side plays the move) and "Bc4 aims at f7; g3 is the most popular move here." (a true popularity fact about one move vouched for the whole sentence).
- Housekeeping for the lead: delete `.tmp-pr307.md`, `.tmp-pr310.md`, `.tmp-pr310-review.md`. CI logs cannot be read from the loop (`gh run view --log-failed` is refused).

## Decisions needed
Pick one for the coach-note validator (T-307):
- **(a) Recommended:** a fourth attempt with a narrower design. Each coach sentence must fit a small fixed sentence pattern per claim type (for example "<piece> on <square> attacks <target>"). "Plays" is checked against the side to move. Popularity and evaluation words must sit next to the move they describe. The gate stays strict and the notes still read naturally.
- **(b)** Notes built only from vetted templates. This is the safest option, but the voice is stiffer.
- **(c)** A looser rule plus spot checks by the reviewer. Not recommended, because invented claims could ship.

## Recommended next step
Approve (a). The loop then finishes M3 Part B (T-307, then T-308..T-314) and comes back to you at the planned voice checkpoint with sample Vienna notes, before scaling to the KID and Caro-Kann. Daily Lines stays M4.
