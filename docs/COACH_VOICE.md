# Coach voice guide (T-309, M3 Part B item 4, D46)

How a coach note sounds. A note is plain text about one move in one position, written at build time from that position's fact packet (`data/coach/packets/<set>.json`), never at runtime. Structure, the closed vocabulary, the word bands, copy detection and freshness are checked by code (`docs/COACH_NOTES_DESIGN.md`, `npm run notes:validate`). Everything below that code cannot check is checked by the T-311 reviewer, who reads every note. Rules here that the lint cannot enforce are marked "reviewer".

The target sound is a personal trainer: short, specific, human. Example of the aim: "Your bishop on c4 puts pressure on f7."

## The rules

1. **Second person.** "You" is the side that plays the note's move; "your opponent" is the other side. Write "your bishop", "your pawn on f4". "White" and "Black" are used for the other side's moves and for colour ("Black plays Na5"). (reviewer; the lint only binds "you" to the note's side.)
2. **Present tense.** "Bc4 eyes f7", not "Bc4 would eye f7" or "Bc4 was played to...". Lines after the move are written as what happens: "After 3...Nc6 4.d3, Black plays Na5." (reviewer)
3. **Concrete squares and pieces.** Name the piece and the square: "the knight hits your bishop on c4", not "the knight is active". Every named piece must stand where the note says (lint rule 8) and every square must exist. A relation ("attacks", "supports", "eyes") is not checked by code: before you write it, find it in the packet (`moveFacts`, `moveCaptureThreats`) or on the board, and never write one you cannot see. (reviewer)
4. **One idea per sentence.** Short sentences. Do not chain two claims with "and" when they can be two sentences. Word limits (lint): lineIdea 40, why 35, watchFor 25, each ifDeviates / commonMistakes text 30.
5. **The line's long-term idea comes first**, in `lineIdea`: what the line is FOR, in a sentence a player can keep in mind for the whole game. Examples from the Vienna: pressure on f7 (3.Bc4), a quick f4 break (3.f4), a fianchetto and long-diagonal play (3.g3 then Bg2), a quick d4 break (3.Nf3). Only after that comes the move-level `why`, then `watchFor`. (reviewer)
6. **Gloss jargon the first time it matters.** A term from the closed vocabulary that a club player may not know ("fianchetto", "break", "tempo", "outpost") gets a short plain gloss in the same note: "A fianchetto places a bishop on the long diagonal from the corner." (reviewer)
7. **No filler.** No "of course", "interesting", "it is worth noting", no restating the move ("Bc4 is played. The bishop goes to c4."). Every sentence adds a fact or an idea. Most of this is also blocked by the closed vocabulary. (reviewer)
8. **Never invent.** Every move, square, piece and number comes from the packet. Do not explain why a move is good beyond what the packet and the cited idea support. If the packet does not show it, leave it out.
9. **No digits except in squares, SAN moves and move numbers.** Write counts as words ("two"). No eval numbers ("+0.3"), no percentages, no game counts, no years.
10. **Sources are a footnote.** `sourceIds` list the ideas attached to the packet. Never paste source wording: a run of six or more words found in a stored source page fails the copy check.

## Rephrasing: how to write inside the closed vocabulary

The vocabulary (`src/coach/notes/vocabulary.ts`) leaves out every conditional, modal, negator, hedge, comparative and quantifier ("if", "can", "but", "only", "not", "too", "so", "still", "more", "all", "some", "many", "few", ...), because each can turn a plain sentence into an unchecked evaluation. Say it another way:

| Do not write | Write |
| --- | --- |
| "If White plays 3.f4, ..." | "After 3.f4, ..." (a line after a move: "After 3...d5 4.fxe5, Black plays Nxe4.") |
| "Black can play Na5" / "Black may play Na5" | "Black plays Na5" (the line the engine shows) |
| "f4 is too early", "f4 is risky" | leave the judgement out; state the board fact: "f4 attacks the pawn on e5." |
| "Only the king guards f7" | "f7, a square the king guards" |
| "Bc4 is the main try" | "Bc4 is a common move here" (only if its share is 10 percent or more) |
| "White is a bit better" | "The engine rates the position as equal." (use a band word, below) |
| "a strong centre", "active pieces" | name the pawns and squares: "your pawn on e4 and your knight on c3" |
| "if Black takes, you recapture" | "After 4.exd5 c6 5.dxc6, Black recaptures with Nxc6." |

Also: write "Reti", not "Réti" (ASCII only); use straight apostrophes ("Black's"); no figurines ("Bc4", not a bishop symbol).

## Allowed evaluation and frequency words (bands from `src/coach/notes/words.ts`)

Packet evals are White's view; a band is read from the named side's view (negate for Black). The lint reads the eval after the note's move (or after the entry's move in ifDeviates / commonMistakes). Any other evaluation or move-quality word fails. Examples that always fail: favours, advantage, better (alone), worse, strong, weak, mistake, blunder, inaccurate, ahead, fine, plus, edge, top, trap, forced-as-a-synonym, always, never, standard, theory, book, players, masters.

**Evaluation** (centipawns, from the named side's view):

| Word | Band |
| --- | --- |
| "equal" (also equality, equalise/equalize) | under 30 either way (absolute value below 30) |
| "slightly better" | 30 to 79 for that side |
| "clearly better" | 80 to 199 for that side |
| "big advantage" | 200 or more, or a forced mate, for that side |

The word needs a named side ("for White", "White is clearly better", "you"). The same sentence may name only moves on the subject move's line. Win/lose/mate/refute words need the big band (or a forced mate) and are rarely right in the opening; avoid them. "best" needs the engine's rank 1 move at the position. "forced" and "only move" need rank 1 and a gap of at least 80 cp to the second line. Another word in the sentence that hedges or negates ("not", "can", "yet", "more", "than", "almost", ...) makes a checked word fail.

**Frequency** (explorer share = games of the move / games at the position, from `explorer.moves`):

| Word | Band |
| --- | --- |
| "most popular", "main move", "main line" | strictly the most games at the position |
| "common", "popular", "often", "usually", "frequently", "normally", "typically" | share at least 10 percent |
| "rare", "rarely", "uncommon", "unusual", "seldom", "sideline" | share under 5 percent |

Frequency words bind to the note's move (or the entry's move) only; the sentence may name no other move. Shares between 5 and 10 percent have no allowed word: leave frequency out. Frequency of the opponent's replies cannot be stated (the packet has explorer data only for the position before the move).

## Six good examples (real Vienna positions)

All six are stored as notes in `src/coach/notes/fixtures/voice/good/vienna.json` and pass `npm run notes:validate` (stored packetHash and contentHash, fresh). Each position and move is one of the 55 packets in `data/coach/packets/vienna.json` (Lichess masters explorer snapshot fetched 2026-12-24; engine Stockfish 19 Lite WASM, depth 16, 1,500,000 nodes, MultiPV 3). The packet facts behind each sentence are listed under it. Evals are White's view.

Positions A to C are after 1.e4 e5 2.Nc3 Nf6 (6834 masters games); D to F are after 1.e4 e5 2.Nc3 Nc6 (2054 games).

### 1. A: 3.Bc4 (pressure on f7)
- lineIdea: Your bishop on c4 puts pressure on f7. Your knight on c3 supports e4. You aim for quick development.
- why: Bc4 develops your bishop and eyes f7, a square the king guards. The engine rates the position after it as equal.
- watchFor: After 3...Nc6 4.d3, Black plays Na5, and the knight hits your bishop on c4.
- ifDeviates g3: After 3.g3 you open the diagonal for your bishop on f1. The engine rates the position as equal.
- ifDeviates f4: After 3.f4 your pawn on f4 attacks e5. The engine rates the position as equal.

Packet facts: `moveFacts` develops (bishop, c4) and attacks (pawn on f7, defended); engine line after Bc4: Nc6 d3 Na5 Nge2 c6 O-O, eval +2 cp (equal); alternatives g3 -7 cp, f4 -19 cp (both equal); idea `vienna-quiet-bc4-g3` attached. A knight on a5 attacks c4 (board geometry, reviewer re-check).

### 2. A: 3.f4 (a quick f4 break)
- lineIdea: Your pawn on f4 attacks e5. The idea is a quick break with f4 against Black's pawn on e5.
- why: f4 attacks the pawn on e5. The engine rates the position after it as equal.
- watchFor: After 3...d5 4.fxe5, Black plays Nxe4, and the knight hits your knight on c3.
- ifDeviates g3: After 3.g3 you open the diagonal for your bishop on f1. The engine rates the position as equal.
- ifDeviates Bc4: After 3.Bc4 you leave the f4 break for later, and your bishop eyes f7.

Packet facts: `moveFacts` pawn-break (target e5) and centre attack on e5; eval after f4 -19 cp (equal), engine line d5 fxe5 Nxe4 Nf3 Be7 Bd3; alternatives g3 -7 cp; Bc4 +2 cp; idea `vienna-delayed-f4` (the source: the delayed King's Gambit idea; the note paraphrases the plan, not the wording). Frequency: 1262 of 6834 games, 18.5 percent (not stated in the note).

### 3. A: 3.g3 (a fianchetto)
- lineIdea: Your bishop heads for g2. A fianchetto places a bishop on the long diagonal from the corner.
- why: g3 opens the diagonal for your bishop on f1. The engine rates the position after it as equal.
- watchFor: After 3...d5, Black hits your pawn on e4. After 4.exd5 c6 5.dxc6, Black recaptures with Nxc6.
- ifDeviates Bc4: After 3.Bc4 your bishop eyes f7. The engine rates the position as equal.
- ifDeviates Nf3: Nf3 is the engine's best move here. After 3.Nf3 the engine rates the position as equal.

Packet facts: `moveFacts` opens-line (diagonal, bishop f1); eval after g3 -7 cp (equal), engine line d5 exd5 c6 dxc6 Nxc6 d3; alternatives Bc4 +2 cp, Nf3 +6 cp (engine rank 1 at the position, so "best" is allowed). The glossed term "fianchetto" is the game's name for a bishop on g2 (or b2, g7, b7); the vocabulary lists it.

### 4. D: 3.f4 against 2...Nc6 (a pawn sacrifice for the centre)
- lineIdea: f4 attacks the pawn on e5 and starts a pawn sacrifice for the centre, an idea from the King's Gambit.
- why: Your pawn on f4 attacks e5. The engine rates the position after it as equal.
- watchFor: After 3...exf4 4.d4, Black plays Qh4+, and your king goes to e2.
- ifDeviates Nf3: Nf3 is the engine's best move here. It develops your knight and attacks e5.
- ifDeviates Bc4: After 3.Bc4 your bishop eyes f7. The engine rates the position as equal.

Packet facts: `moveFacts` pawn-break (e5), centre attack e5; eval after f4 -27 cp (equal); engine line exf4 d4 Qh4+ Ke2 d5 exd5 (White gives up the f-pawn and moves the king); Nf3 is engine rank 1 (+18 cp) and attacks e5 (`moveFacts` of the Nf3 packet); Bc4 +1 cp; idea `vienna-gambit-nc6-f4` (source: White sacrifices a pawn for the centre, similar to the King's Gambit). Frequency: 298 of 2054 games, 14.5 percent.

### 5. D: 3.g3 against 2...Nc6 (the long diagonal)
- lineIdea: You play g3 and then Bg2, a fianchetto of your king's bishop. Bg2 supports your pawn on e4 along the long diagonal.
- why: g3 opens the diagonal for your bishop on f1. The engine rates the position after it as equal.
- watchFor: After 3...Bc5 4.Bg2 Nf6, Black eyes your pawn on f2.
- ifDeviates Nf3: Nf3 is the engine's best move here. After 3.Nf3 the engine rates the position as equal.
- ifDeviates Bc4: After 3.Bc4 your bishop aims at f7. The engine rates the position as equal.

Packet facts: `moveFacts` opens-line (diagonal, bishop f1); eval after g3 -1 cp (equal), engine line Bc5 Bg2 Nf6 Nf3 d6 d3 (Bg2 is in the line; the bishop on c5 looks at f2 through the empty d4 and e3 squares). On the board, g2, f3, e4 are on one diagonal and f3 is empty before Nf3, so Bg2 supports e4. That last point is board geometry, not a packet field: this is the kind of claim the reviewer re-checks. Nf3 is rank 1 (+18 cp), Bc4 +1 cp.

### 6. D: 3.Nf3 against 2...Nc6 (a quick d4 break)
- lineIdea: Your knight on f3 attacks e5. You develop quickly and aim for a d4 break in the centre.
- why: Nf3 develops your knight and attacks the pawn on e5. It is the engine's best move here. The engine rates the position after it as equal.
- watchFor: After 3...Nf6 4.Bb5, Black plays Bb4, and the bishop hits your knight on c3.
- ifDeviates g3: After 3.g3 you prepare a fianchetto with Bg2. The engine rates the position as equal.
- ifDeviates f4: After 3.f4 you sacrifice a pawn for the centre. The engine rates the position as equal.

Packet facts: `moveFacts` develops (knight f3), attacks (pawn on e5), centre attack on d4 and e5; engine rank 1, eval +18 cp (equal), engine line Nf6 Bb5 Bb4 O-O O-O d4; opening name after the move is the Three Knights Opening; alternatives g3 -1 cp (line g3 Bc5 Bg2), f4 -27 cp (line f4 exf4 d4 Qh4+). Frequency: 334 of 2054 games, 16.3 percent. A bishop on b4 attacks c3; it does not pin the knight, because the d2 pawn stands between the bishop and the king, so the note does not say "pins".

What these six show: the idea comes first (f7 pressure, f4 break, fianchetto, d4 break); each sentence holds one fact; a square or piece is named every time; bands are used only with an engine number behind them; the alternative moves are the packet's own alternatives.

## Three bad examples

Stored as notes in `src/coach/notes/fixtures/voice/bad/vienna.json`. `src/coach/notes/notesData.test.ts` asserts the failure (or the pass, for the style-only one).

### Bad 1: a conditional and a vague judgement (fails validation)
Position: after 1.e4 e5 2.Nc3 Nf6, the note for 3.f4. lineIdea:

> If White plays 3.f4, Black is in trouble.

Fails in `lineIdea`: `unknown word "if"` and `unknown word "trouble"`. Why it is bad: it is a conditional about the move the note is already about, it speaks of White in the third person, and "in trouble" is an unsupported evaluation. The engine shows -19 cp for 3.f4, which is equal. Fix: "Your pawn on f4 attacks e5." and, for the line, "After 3.f4 ...".

### Bad 2: an evaluation band the engine does not support (fails validation)
Position: after 1.e4 e5 2.Nc3 Nf6, the note for 3.Bc4. why:

> Bc4 develops your bishop and eyes f7. After Bc4 White is clearly better.

Fails in `why`: `"clearly better" for White ... needs the band clearly better (80 to 199 cp for that side); the engine eval after Bc4 is +2 cp (White's view)`. Fix: "The engine rates the position after it as equal."

### Bad 3: a style failure the lint cannot catch (STYLE ONLY: passes validation)
Position: after 1.e4 e5 2.Nc3 Nc6, the note for 3.g3. lineIdea:

> g3 is played. The bishop on f1 is opened. A fianchetto follows.

Every fact here is true and every word is allowed, so `npm run notes:validate` passes it (the test asserts that it passes, so nobody mistakes the lint for a style check). It breaks the voice rules: passive, not second person (rule 1); it restates the move instead of giving the idea (rules 5 and 7); "fianchetto" is not glossed and nothing says what it is for (rule 6); no square for the bishop to go to (rule 3). Compare the good note 5, which says "You play g3 and then Bg2, a fianchetto of your king's bishop. Bg2 supports your pawn on e4 along the long diagonal."

A further class the lint cannot catch, deliberately not stored as a bad fixture: a relation that is false on the board, for example "Your knight on c3 attacks f7". Named pieces stand where stated, so it passes the lint, but the knight on c3 does not attack f7. The reviewer re-checks every relation against the board and the packet (design "What the lint does NOT prove").

## Checklist for the writer
1. Open the packet for the (position, move); copy no sentence from a source page.
2. lineIdea first: what is this line for? One to three short sentences, "you", present tense.
3. Check each relation and each band against the packet facts (the eval after the move, the explorer share, the engine line). No fact, no sentence.
4. Rephrase conditionals as "After ...", drop modals and judgements.
5. Gloss jargon; no digits except squares, moves and move numbers.
6. Set `contentHash` with `noteContentHash`, `packetHash` from the stored packet, run `npm run notes:validate`.
