# M4c: Daily Lines v2 (owner feedback after first try, 2026-12-26)

Source: owner's first hands-on test of M4 (docs/FEEDBACK.md). Tasks T-601..T-605. Decision D50.

## What the owner said (normative intent)
1. Playing a move made the board play a different move. Cause: D47/T-406 replaced a playable or mistaken move with the item's main move. REMOVED.
2. After a mistake do NOT carry on into the bad line. Make it clear it was a mistake, show the correct move(s) (top engine moves are fine) AND the other moves that could be played.
3. Daily Lines opens on a start screen (with the overall rating), then you play, chess.com Daily Puzzles style, then a finish screen ("come back tomorrow"). The line is not shown first.
4. He still likes that a drill runs the whole line when you play correctly.
5. A refresh must not change or farm the rating, and must keep the same line and the same opponent replies for the day. "Ideally you focus on one thing per day."

## Lead decisions (D50, the owner can overturn)
- Each opening has ONE fixed line per day (the session plan line). No "practise again" in the daily flow; the Explorer is for free play.
- The day keeps up to 3 openings (the M4 session). One opening a day is a small change; the owner is asked in the briefing.
- Ratings update at most once: opening rating at the first end of that opening's drill of the day, overall rating once per session. Reload never moves them.
- A stopped line (mistake) scores the missed item; unplayed items are not scored.

## Out of scope
Hosted storage, Arena, new openings, coach-note changes.

## Amendment 2026-12-26 (D52): correct and continue
The owner does not want a blunder to stay on the board: the app should correct him and then he plays the correct line. T-609 replaces T-601's "the line stops, your move stays" with: your move is shown and explained, then visibly taken back, the correct move is played and you continue the correct line. T-601's card content stays. Judging: T-607.
