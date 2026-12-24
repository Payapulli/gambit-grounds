# North star: ChessReps (owner, 2026-12-24)
The owner pointed to ChessReps as the model for how Gambit Grounds should work: "we don't have to get there immediately, and there might be stuff I would rather have over ChessReps." This is a direction, not a spec.

Source: ChessReps' own About page (https://www.chessreps.com/about, read 2026-12-24). It is marketing copy, so its claims are not independently verified. We take inspiration from HOW it teaches, never from its course content (its courses are authored, copyrighted work). Everything we ship is written by us with cited sources.

## What ChessReps does (per its own page)
- **Learn:** play a line move by move; the app replies with a move real opponents play, and an author's note explains the position and the idea before your next move ("WHY a pawn is pushed", and what to do when the opponent deviates).
- **Practice:** replay learned lines without hints; spaced repetition (FSRS) brings each line back "right before you'd forget it".
- **Drill / Time trials:** mixed random lines with a streak; a 60-second race.
- **Puzzles:** positions from real games where the opponent left your line and blundered; practise finding the punishment.
- **Arena:** a full game where opponent moves are drawn from real Lichess games near your rating; per-course rating; the engine's verdict at the end moves the rating.
- **Coverage:** opponent replies played in at least 1% of games are "gaps" until covered; a coverage score tells you how much of what you will really face is prepared.
- Courses by titled players; community courses; a course creator; "what players play at every rating"; synced apps.

## How ours maps to it
| ChessReps idea | Gambit Grounds | When |
|---|---|---|
| Author notes explaining the idea of each move | Sourced "line notes" and an ideas layer, in plain English (the owner's main priority) | M2 |
| Opponent replies from real games | Opening explorer data for replies and for "theory continues..." | M2 (book), M4 (opponent) |
| Learn then Practice, no hints | Guided line learning, then hint-free practice | M3 |
| FSRS spaced repetition | Same idea; review scheduling per line | M3 |
| Arena vs a human-like opponent near your rating | Bot driven by real games at your rating (fixes the ~1320 floor of the current Elo slider); engine verdict at the end | M4 |
| Coverage score for gaps | Repertoire coverage from real reply frequencies | M3/M4 |
| Puzzles from opponents' real deviations | Built from your imported games and the explorer | M5 |

## Where the owner wants more than ChessReps
- **Live feedback on every move while playing freely**, with a plain-English reason (ChessReps' page describes notes and an end-of-game verdict, not per-move engine-backed feedback).
- **Conceptual ideas of each opening** (for example the King's Indian kingside pawn storm), including "this move is fine but goes against the plan".
- **Your own Chess.com games** imported to find your real weaknesses and what your real opponents play (not mentioned on ChessReps' page).
