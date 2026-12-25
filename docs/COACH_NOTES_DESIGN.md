# Coach notes: schema and structural lint (T-307, D46)

A coach note is short plain text about one move in one key position of a line. An agent writes it at build time from the fact packet for that position (`data/coach/packets/<set>.json`, `src/coach/notes/packet.ts`). Code then lints its STRUCTURE (`src/coach/notes/lint.ts`), and the independent reviewer reads EVERY note one by one (T-311). Nothing is generated at runtime.

## The note (`src/coach/notes/schema.ts`, the only definition)
`positionKey`, `move` (SAN), `lineIdea` (the long-term idea of the line), `why`, `watchFor`, `ifDeviates` and `commonMistakes` (lists of `{move, text}`), `sourceIds`, `generator {model, date}`, `packetHash`, `contentHash`, `status` (`draft`, `approved`, `rejected`), `schemaVersion` (1). All text is plain strings. The parse is strict: a missing field, an unknown field (at any level) or a wrong type is an error, and text may not be empty.

## What the lint proves
For one note against its own packet, with chess.js board lookups only (no engine, same answer every run):
1. **It belongs to the packet**: same position and move; every `sourceId` is an idea or line note attached to that packet.
2. **Limits**: lineIdea at most 40 words, why 35, watchFor 25, each ifDeviates / commonMistakes text 30. A word is a space-separated run that holds a letter or digit.
3. **Entries only for searched moves**: an ifDeviates or commonMistakes entry must be for a packet alternative, i.e. a move with its own fixed-budget engine search. Explorer moves that are not one of the (at most four) packet alternatives are rejected, as are the note's own move and moves not in the packet.
4. **Squares exist**: every letter+digit run must be a1 to h8 ("i9", "e0", "h10" fail).
5. **Digits**: allowed only in squares, SAN moves and move numbers ("3." or "3...", followed by a move). Everything else fails: evals ("+0.5"), percentages, years, game counts and counts of moves ("2 moves"); write counts as words ("two moves"). Non-ASCII digits and number signs ("３", "½", "²") and figurine symbols ("♗c4") always fail.
6. **SAN moves are legal where they are said**: each named move must be one of the (move, position) pairs the packet provides for that section, compared without "+"/"#" and with chess.js disambiguation ("Nge2", not "Ne2"). A stated "+" or "#" must be right. A move number must be the move's real number and side ("3." is White, "3..." is Black, "...Nf6" is Black).
   - Every section may use: the moves leading to the position, and at the position: the played move, every explorer move, every engine top-line first move and every alternative.
   - lineIdea / why / watchFor add the engine lines after the move. An entry for move X adds X's stored line (X plus the engine's best line after it).
7. **Side**: a move after "White / Black / you / your opponent ... plays" (with helpers like "can", "wants to", "has to" in between), after "... answers/replies with", or after a possessive ("Black's Nf6", "your Bc4") must be that side's move. "You" is the side that plays the note's move. The nearest subject counts ("White wants Black to play X" is Black's move). The side carries over an "and"/"or" list ("Black plays Nf6 and Bc4" checks both) when the later move ends the clause or is followed by a word like "then", "later" or "in"; a move that starts a new clause ("... and Bc4 hits f7") is not part of the list.
8. **Named pieces are where stated**: "the bishop on c4", "the knight is now on c4", "knights stand on c3 and g1", "the c4 bishop", "the e4 and d5 pawns" and "bishop c4" need a piece of that type on that square, and a stated colour (White's, Black's, white, black, your, opponent's) must match on the same board. Boards checked: for lineIdea / why / watchFor, the position before or after the move; for an entry, the position before the move or any position along that entry's stored line. "The d4 pawn break" is not a piece mention. "White is on f7" (a side, not a piece) fails.

Between the piece word and "on"/"at" the lint skips linking words and adverbs (is, are, was, stands, sits, remains, now, still, already, firmly, not, ...). Since T-308 it also skips has/have/had/that/which, so "your knight has landed on c4" and "the knight that is on c4" are checked (tests: lint.test.ts "T-308 (T-307 review carry-over)").

**Bare pawn moves**: a token like "f4" is a SQUARE (only checked to exist) unless it directly follows a move number ("3.f4"), an attached ellipsis ("...f5"), a play or reply verb ("plays f4", "answers f5", "answers with f5"), a possessive ("Black's h6"; but "your e4 pawn" and "Black's d5 square" stay square mentions), or continues such a move in an "and"/"or" list ("plays Nf6 and h6"); then it is a move and rules 6-7 apply. Piece moves (Nf3), captures (exd5), castling, promotions and anything with "+"/"#" are always moves.

## Slim packets and sets (T-315)
Sub-entries (per-alternative engine searches) exist only where a note can use them: positions with commonMistakes (the 20 highest totals) or ifDeviates (at least two note moves). Other positions keep the parent top-3 lines and the explorer counts. At most 4 alternatives per packet: the first three other explorer moves with at least 20 games (most games first), plus the engine's best move that is not the note's move and not already taken (when there is none, the next explorer move). A note can therefore only name an ifDeviates / commonMistakes move that is one of these alternatives (rule 3).

Fields dropped from the packet, and why (lint, schema and tests were grepped first: none reads them):
- `board.before.fen`, `board.after.fen`, `eval.before.fen`, `eval.after.fen`: repeat `move.fenBefore` / `move.fenAfter`.
- `eval.before.eval`, `eval.after.eval`: equal `lines[0].score`.
- `board.before.pieces` (per-piece attackers/defenders table): the board after the move has it; the before board is the same board minus one move, and its pins, hanging pieces, pressure and the rest stay.
- `explorer.played`: the same entry is in `explorer.moves`. `explorer.moves[].uci`: SAN is the key everywhere and chess.js gives the UCI.
- `alternatives[].explorer`: repeats the `explorer.moves` entry with the same SAN. `alternatives[].fenAfter`: chess.js gives it from `move.fenBefore` and the SAN. `alternatives[].depth`: the depth is in the engine record.
- Also: the data files use a denser layout (`serialise`: short objects and arrays on one line). Only the layout changed; hash and comparisons use canonical JSON.

Sets: `src/coach/notes/sets.ts` is the one place that names an opening: set name, explorer snapshot, ideas file, scope doc and scope thresholds. Adding an opening needs its snapshot, its ideas file and one entry there. `npm run notes:scope -- --set <name> [--check]` and `npm run notes:packets -- --set <name> [--check]` (default `vienna`) read it; the builder gets the set's explorer, ideas and thresholds through `src/coach/notes/setDeps.ts`. The KID entry exists and is unit-tested with a fixture engine; no KID packets are generated yet.

## What the lint does NOT prove
- That the advice is wise, the plan is right, or the explanation is the real reason for a move.
- Relational claims: attacks, defends, pins, controls, threatens, "only the king guards f7". The lint only checks that named pieces stand on named squares.
- That a piece lookup refers to the right moment: it passes if the piece is on that square in any allowed position.
- Moves named without a side, number or possessive are only checked to be legal somewhere in the section's pairs, not who plays them. Sides named after commas or in unusual wording ("Black, of course, plays Bc4") are not attributed.
- Bare pawn moves in wording the triggers above do not cover are treated as squares and never checked for legality or side: "Black meets it with h6", "after h6", "then f4 comes". Only the square's existence is checked.
- A side does not carry into a later move that starts its own clause ("Black plays Nf6 and Bc4 hits f7": Bc4 is only checked for legality).
- Piece phrasings other than those in rule 8 ("the knight that went to c4", "a knight to c4") are not checked.
- Word rules (below) bind a word to its section's subject by simple sentence rules. They do NOT prove that the sentence really means the subject: a position word next to only line moves ("After 3...Nf6, White is slightly better") is read as the eval after the subject move, even deep along its best line; a side word picked as "nearest before" can be the wrong one in long sentences; words outside the lists (good, strong, weak, dangerous, never, always, ...) and positional judgements ("a weak square") are not checked; frequency of the opponent's replies cannot be stated (the packet has explorer data only for the position before the move). Bare pawn moves the lint treats as squares are also invisible to the binding check.

Everything in this list is covered by the T-311 review of every note, which re-checks the board, the engine lines and whether the advice makes sense.

## T-308: word bands, copy detection, freshness (`npm run notes:validate`)
Notes live in `data/coach/notes/<set>.json` (`{schemaVersion: 1, set, notes: [...]}`), checked against `data/coach/packets/<set>.json`. `npm run notes:validate` runs `src/coach/notes/notesData.test.ts` (verify.sh runs it too): every note of every status must pass lint, word rules, copy detection and freshness. An empty set passes; the fixture note `src/coach/notes/fixtures/notes/vienna.json` (3.Bc4) must pass.
- **Eval words** (`words.ts`, bands in D46): only "equal" (|cp| < 30), "slightly better" (30-79), "clearly better" (80-199), "big advantage" (>= 200 or mate), for the named side. Win/lose words need the big band; "best" needs engine rank 1; "forced"/"only move" need rank 1 and an 80 cp gap; "refuted" needs a big band against the move's player; trap/force/forcing and unlisted eval words always fail.
- **Frequency words**: "most popular" = most games at the position; "common/often/usually" = share >= 10 %; "rarely played" = share < 5 %.
- **Binding**: the subject is the note's move in lineIdea/why/watchFor and the entry's move in an entry; "you" is the side of the note's move. Per sentence, position words may only appear with moves on the subject's line; frequency and move-quality words only with the subject move and not after the opponent's side word. A side-bound word with no side, or a negated/comparative checked word, is rejected.
- **Copy**: any run of 6+ normalised words (punctuation and case removed; move tokens count) found in the full text of a `data/raw/sources/*.txt` page fails.
- **Freshness**: `packetHash` must equal the stored packet's hash (which must match the packet); `contentHash` = sha256 of canonical JSON of positionKey, move, lineIdea, why, watchFor, ifDeviates, commonMistakes, sourceIds (`hash.ts noteContentHash`). The validator prints the expected hash when it is stale.
