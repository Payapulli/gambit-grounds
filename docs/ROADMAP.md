# Roadmap (provisional; owner-updated 2026-12-24; north star: ChessReps, see docs/NORTH_STAR.md)
- M0 Setup and harness: done.
- MVP: DONE and ACCEPTED 2026-12-24 (playable board, Stockfish bot with Elo slider, Vienna book, live move feedback).
- M2 Coach brain: DONE and ACCEPTED 2026-12-24.
- **M2b Explorer polish (active)**: chess.com-style eval bar, take back and play a different move, bot/manual toggle. Brief: `docs/milestones/M2b-explorer-polish.md`.
- (old M2 entry, done): arrow keys, plain-English explanations, sourced opening IDEAS and line notes (Vienna + King's Indian first), much deeper book data. Brief: `docs/milestones/M2-coach-brain.md`.
- **M3 Daily Lines (the core product loop; owner vision 2026-12-24, see FEEDBACK)**: repertoire stored as data (openings, lines, ids); default mode = a daily session of 3 openings, each playing the first 5-10 moves of a random repertoire line with varied bot replies, ending with a review of what was right and wrong; first repertoire Vienna, Caro-Kann, KID (then Alapin, Two Knights vs Caro-Kann, a French line); mistakes saved locally; strength score per line and per opening; repertoire screen with drill-down (Vienna -> its lines, strong vs weak); opening-knowledge Elo like a puzzle rating; spaced repetition (FSRS-style) chooses which lines come back; streak. Explorer mode stays as the second mode.
- M4 Repertoire intelligence: Chess.com import by username; find lines where you leave book or err; gaps (e.g. no answer to the Scandinavian); suggest what to add; coverage score from real reply frequencies (ChessReps "gaps").
- M5 Arena: a human-like opponent drawn from real games near your rating (fixes the ~1320 Elo floor), engine verdict at the end; puzzles from where opponents leave your lines.
- Later: hosted preview (personal Vercel, needs approval), more openings, accounts/sync (needs a backend decision; M3 stores progress locally first).
