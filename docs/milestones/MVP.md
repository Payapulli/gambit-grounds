# MVP milestone brief (from the owner)
Goal: I can open the app, play a full game against a bot as White or Black, and after each of my moves see clearly whether it was a **book move**, **good**, an **inaccuracy**, a **mistake** or a **blunder**, with a short explanation of why.

## Scope
- Chess.com-like look, simple: board with pieces, move highlights, legal-move dots, drag or click moves, move list, captured pieces, flip board, new game, undo/rewind to any earlier position, resign.
- Bot with an approximate-rating setting (ELO slider). MVP may use Stockfish limited by strength; human-like Maia behaviour is a later milestone. Be honest in the UI that it is approximate.
- Opening book for the Vienna Game and Vienna Gambit (as White, plus the common Black replies to 1.e4 e5 2.Nc3, and a Black repertoire answer when the user plays Black). Stored as versioned data with sources, not code. Book status is shown by name (e.g. "Vienna Gambit: Main line") and when the user leaves book, what the book move was.
- Move feedback after each user move, from engine analysis: compare the engine's evaluation before and after the move (centipawn loss, mate changes) to classify. Explanations are built from verified facts (what was lost or missed: hanging piece, missed capture, allowed mate or tactic, better move and why via engine line), not freeform LLM guesses. Anything uncertain says so.
- Check-in friendliness: runs with one command, and `docs/BRIEFING.md` tells me exactly how to open it.

## Out of scope for MVP
Chess.com import, accounts, spaced repetition, hosting, mobile polish, sound.

## Acceptance (the TPM refines these into tests)
- Legal move handling is correct, incl. castling, en passant, promotion, check, checkmate, stalemate, threefold repetition, 50-move rule; verified by tests against known positions (e.g. perft counts).
- Playwright e2e: play a scripted Vienna Gambit line and see "book" labels; play a known blunder and see "blunder" with an explanation naming the concrete problem; undo works.
- Classification thresholds and sources documented in docs/ARCHITECTURE.md and unit tested.
- Screenshots of the main screen and each feedback state saved under docs/screenshots/ for my briefing.
- `scripts/verify.sh` passes, CI green, all PRs reviewed by independent-reviewer.

## Constraints added after review
- Engine move time budget: bot replies in under 3 s on a typical laptop; analysis feedback under 2 s per move.
- Stockfish is GPL-3: keep it as a separately loaded dependency, record the licence in docs/ARCHITECTURE.md, and keep this repo's licence compatible.
