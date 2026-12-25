# Product owner feedback
(Newest first. The lead converts each item into tasks in backlog/tasks.json.)
- 2026-12-25 [M2c tried; NEW MILESTONE M3 "coach voice + UI refresh", convert to tasks]: Top-3 engine moves are good, but:
  1. The engine-lines UI "is horrendous" and the board arrows "look awful". Wants the chess.com analysis panel as in the owner's screenshot: tabs row, header with an analysis on/off switch, depth and engine name ("depth=24 | Stockfish 19 Lite") and a gear; three rows, each with a white rounded EVAL BADGE ("+0.34"), the numbered move line with piece icons (figurines) truncated with an ellipsis, and an expand chevron; a "Starting Position" strip below. Also "a lot of black space": use the screen better, like chess.com, which is "so much easier to see".
  2. The "ideas" feature "is still no good": it just quotes Wikipedia and is neither readable nor useful. Wants a PERSONAL TRAINER / COACH voice: e.g. "this is a sharp line, preparing an attack on the f7 pawn": human, readable. Owner suggested an LLM or RAG approach; no API key for now ("if we end up with something decent we can think about an API key later"). Worried about accuracy as more lines are downloaded.
  Agreed design (2026-12-25): coach notes are WRITTEN AHEAD OF TIME (build time) by Claude agents from verified fact packets per position, then CHECKED by a validator and shipped as static data (not RAG, no runtime LLM, no key). Pilot on the Vienna first; the owner judges the voice at the checkpoint before scaling to KID and Caro-Kann. Daily Lines becomes M4.
- 2026-12-24 [M2b looks good; NEW SMALL MILESTONE M2c, UI cleanup, convert to tasks]: Before moving to M3 the owner wants:
  1. Explorer mode shows the TOP 3 ENGINE MOVES so it is clear which moves are actually playable.
  2. The "Bot replies" control should be an on/off TOGGLE SWITCH (the slider-style switch used in modern UIs).
  3. REMOVE the eval bar hide control: the eval bar is always on. Goal: declutter the UI.
  4. The "back to latest" part is not good. Make the whole UI as similar as possible to the chess.com GAME ANALYSIS screen, which is very clean (owner asked to research it).
- 2026-12-24 [M2 ACCEPTED ("looks better at explaining things"); NEW MILESTONE M2b explorer polish, convert to tasks]: Explanations will need to get better again later, but are better for now. Wants, in Explorer mode:
  1. An EVAL BAR like chess.com, using the same UI as them.
  2. Undo / branch: press Left to go back, then PLAY A DIFFERENT MOVE from that position (not just read-only review).
  3. A toggle so the bot makes moves OR the owner plays both sides (for example plays Black's moves too), so specific lines can be explored like a normal opening explorer.
- 2026-12-24 [ANSWERS on repertoire and Daily Lines, for M3 planning]:
  - First repertoire to build out: Vienna, Caro-Kann, King's Indian Defence (KID). Later: Alapin (Sicilian), Two Knights against the Caro-Kann, and some line against the French Defence where a bishop is fianchettoed (owner is unsure of its name and may scrap it for something else; identify it with the owner before building, do not guess). Also wants an answer to the Scandinavian eventually. Colours per opening to be confirmed with the owner at M3 planning (Vienna as White, KID and Caro-Kann as Black are the likely defaults).
  - A Daily Lines session = 3 openings per day, ending with a REVIEW screen: what was wrong, what was right, per line.
  - Wants to deploy with Vercel (personal account) and will need a hosted database eventually (see D31). Not before M2 is accepted.
- 2026-12-24 [PRODUCT VISION, long term; NOT M2 scope, but M2 data must not block it]: The point of the app is to REINFORCE LINES WITH REPETITION and build the owner's opening REPERTOIRE. Two modes:
  1. Explorer mode (what exists now, being improved in M2): free play with feedback and ideas.
  2. DAILY LINES mode (to become the DEFAULT mode and the reason to open the app every day, like chess.com daily puzzles): the app plays the first ~5-10 moves of a RANDOM opening from the owner's repertoire; the bot varies the lines it throws so repetition sinks in. Mistakes are saved and feed a strength score for that opening and for that specific line.
  - Repertoire view: for each opening (Vienna, KID, Caro-Kann, ...) show how strong the owner's lines are. Click into an opening (e.g. Vienna) to see its lines and which ones are solid vs weak.
  - An Elo-style rating for opening knowledge, like the chess.com puzzle rating (overall and per opening).
  - Eventually: read the owner's repertoire (and Chess.com games) to show strengths and gaps and suggest what to add, e.g. "you have nothing against the Scandinavian Defence".
- 2026-12-24 [MVP ACCEPTED; NEW MILESTONE M2, convert to tasks]: "Overall this looks great." Feedback after playing it:
  1. Left/right arrow keys should step back and forth through the moves, like chess.com.
  2. Explanations need work. Most moves just say "No book data for this line; judged by engine evaluation only. This is the engine's top move." Mistake/blunder detection is good, keep it.
  3. Import more book data: several moves in, it already says out of book, so it is mostly Stockfish eval and not theory.
  4. THE MAIN THING: good, easy-to-understand explanations, plus the higher-level attacking IDEAS of the position. Example: after a decent few moves in the King's Indian the idea is often to push the kingside pawns and attack the king. Even if a move is not a mistake, it may go against the long-term ideas of the opening being played; say so. Conceptual understanding in each line is where most of the value of this build comes from. (Owner knows this is difficult to get right.)
- 2026-12-24 [CONVERTED 2026-12-24: added ACs to T-105, T-106, T-107, T-108; GPL-3 noted on T-104]: Do NOT force the Vienna. A game always starts from the standard starting position and I can play any legal line. For the MVP it is fine that the only opening theory we have is the Vienna (Gambit). Leaving book or playing a non-Vienna line is not an error: say there is no book data for that line and judge the move by engine analysis only. Licence: GPL-3 is fine.
- 2026-12-23: Wants a better name than the first draft; public repo is fine.
- 2026-12-23: Does not want to review PRs; wants the independent reviewer to do it. Wants more ambitious milestones. MVP wanted now: chess.com-like simple UI, play a bot, see book/mistake/blunder with a short explanation. Hosting later, maybe Vercel.
