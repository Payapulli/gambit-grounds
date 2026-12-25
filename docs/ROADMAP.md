# Roadmap (provisional; owner-updated 2026-12-24; north star: ChessReps, see docs/NORTH_STAR.md)
- M0 Setup and harness: done.
- MVP: DONE and ACCEPTED 2026-12-24 (playable board, Stockfish bot with Elo slider, Vienna book, live move feedback).
- M2 Coach brain: DONE and ACCEPTED 2026-12-24.
- M2b Explorer polish: done 2026-12-24.
- M2c: done 2026-12-24/25 (owner feedback folded into M3).
- **M3 Coach voice + UI refresh (active)**: engine panel and board arrows like chess.com's, less dead space, and a human COACH voice: pre-generated, fact-checked coach notes (Vienna pilot). Brief: `docs/milestones/M3-coach-voice.md`.
- (old M2c entry, done): top 3 engine moves, toggle switch for bot, eval bar always on, clean analysis layout without a 'back to latest' banner. Brief: `docs/milestones/M2c-analysis-ui.md`.
- (old M2b entry, done): chess.com-style eval bar, take back and play a different move, bot/manual toggle. Brief: `docs/milestones/M2b-explorer-polish.md`.
- (old M2 entry, done): arrow keys, plain-English explanations, sourced opening IDEAS and line notes (Vienna + King's Indian first), much deeper book data. Brief: `docs/milestones/M2-coach-brain.md`.
- **M4 Daily Lines (ACTIVE after M3 by owner instruction, D47; brief docs/milestones/M4-daily-lines.md; the core product loop; owner vision 2026-12-24, see FEEDBACK)**: repertoire stored as data (openings, lines, ids); default mode = a daily session of 3 openings, each playing the first 5-10 moves of a random repertoire line with varied bot replies, ending with a review of what was right and wrong; first repertoire Vienna, Caro-Kann, KID (then Alapin, Two Knights vs Caro-Kann, a French line); mistakes saved locally; strength score per line and per opening; repertoire screen with drill-down (Vienna -> its lines, strong vs weak); opening-knowledge Elo like a puzzle rating; spaced repetition (FSRS-style) chooses which lines come back; streak. Explorer mode stays as the second mode.
- M5 Repertoire intelligence (queued after M4b, D49; brief docs/milestones/M5-repertoire-intelligence.md): Chess.com import by username; find lines where you leave book or err; gaps (e.g. no answer to the Scandinavian); suggest what to add; coverage score from real reply frequencies (ChessReps "gaps").
- M6 Arena: a human-like opponent drawn from real games near your rating (fixes the ~1320 Elo floor), engine verdict at the end; puzzles from where opponents leave your lines.
- Later: hosted preview (personal Vercel, needs approval), more openings, accounts/sync (needs a backend decision; M4 stores progress locally first).

Note (D46): M3 notes are curated per key line; the dynamic teacher that composes engine deltas, board facts, theory and the exact position is the long-term end state (needs an API key decision).
- M4b Polish and coach notes for KID and Caro-Kann (D48): runs automatically after M4.
