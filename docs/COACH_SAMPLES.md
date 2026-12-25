# Coach samples: 10 real notes from the Vienna pilot (T-314)

These are 10 of the 55 notes in `data/coach/notes/vienna.json`, copied verbatim (the note fields are unedited). The position is described only by the move sequence from `data/coach/packets/inputs.json` and the stored position key (FEN without move counters). The verdict is the one recorded for that note in `docs/COACH_AUDIT.md` (the audit row number is given in each heading). Notes with a round 2 re-review are marked.

## Sample 1: P1 2...Nf6 (audit row 1)

- Position: after 1.e4 e5 2.Nc3, Black to move.
- FEN (position key): `rnbqkbnr/pppp1ppp/8/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR b KQkq -`
- Move: Nf6
- Status in file: draft

Note text:

- lineIdea: You develop a knight toward the centre. Your knight on g8 heads for f6 and hits e4. Your knight on b8 heads for c6 and guards e5.
- why: Nf6 develops your knight and attacks the pawn on e4. It is the engine's best move here. It is also the most popular move. The engine rates the position after it as equal.
- watchFor: After 3.Nf3 Nc6 4.d4, White hits your pawn on e5 with a pawn break. You take with exd4.
- ifDeviates (Nc6): After 2...Nc6 your knight guards e5. The engine rates the position as equal.
- commonMistakes (Bc5): After 2...Bc5 3.Nf3 d6 4.Na4, White is slightly better. The knight on a4 hits your bishop on c5.
- commonMistakes (d6): After 2...d6 3.d4 Nf6 4.f4, White has pawns on d4, e4 and f4. White is slightly better.
- commonMistakes (Bb4): After 2...Bb4 3.d4, White hits your pawn on e5. Later the queens are traded and your king takes on d8. White is slightly better.

Audit verdict (round 1): **PASS**. Rank 1 and most popular (6151/8538 games), eval 10 (equal). The Nf3 Nc6 d4 exd4 line matches. Mistakes Bc5 34, d6 58, Bb4 42 are all slightly better for White. Board claims hold.

## Sample 2: P2 3.Bc4 (audit row 4)

- Position: after 1.e4 e5 2.Nc3 Nf6, White to move.
- FEN (position key): `rnbqkb1r/pppp1ppp/5n2/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR w KQkq -`
- Move: Bc4
- Status in file: draft

Note text:

- lineIdea: Each move here starts its own plan. Bc4 eyes f7. g3 prepares a fianchetto: your bishop on f1 goes to the long diagonal. f4 hits e5. Nf3 prepares a d4 break.
- why: Bc4 develops your bishop and eyes f7, a square the king guards. Bc4 is a common move here. The engine rates the position after it as equal.
- watchFor: After 3...Nc6 4.d3, Black plays Na5, and the knight hits your bishop on c4.
- ifDeviates (g3): After 3.g3 your bishop on f1 heads for g2 and the long diagonal. The engine rates the position as equal.
- ifDeviates (f4): After 3.f4 your pawn on f4 attacks e5. The engine rates the position as equal.
- ifDeviates (Nf3): Nf3 is the engine's best move here. Your knight hits e5 and prepares d4. The engine rates the position as equal.
- commonMistakes: none

Audit verdict (round 1): **PASS**. 24.3%, eval 2. Line Nc6 d3 Na5, and Na5 does hit c4.

## Sample 3: P4 3...Nxe4 (audit row 11)

- Position: after 1.e4 e5 2.Nc3 Nf6 3.Bc4, Black to move.
- FEN (position key): `rnbqkb1r/pppp1ppp/5n2/4p3/2B1P3/2N5/PPPP1PPP/R1BQK1NR b KQkq -`
- Move: Nxe4
- Status in file: draft

Note text:

- lineIdea: White's bishop on c4 eyes f7, a square your king guards. You develop with Nc6 or Bc5. Nxe4 takes the pawn on e4, and White's queen then heads for h5 to hit f7.
- why: Nxe4 takes the pawn on e4. Your knight on e4 hits the knight on c3 and the pawn on d2. The engine rates the position after it as equal.
- watchFor: After 4.Qh5, the queen hits f7 and e5. You answer with Nd6, and the knight guards f7.
- ifDeviates (Nc6): Nc6 is the engine's best move here. After 3...Nc6 your knight guards e5. The engine rates the position as equal.
- ifDeviates (Bc5): After 3...Bc5 your bishop eyes f2. The engine rates the position as equal.
- commonMistakes: none

Audit verdict (round 1): **PASS**. Own eval 17. The Ne4, Qh5 and Nd6 claims hold and match the source quote.

## Sample 4: P7 4.Bb5 (audit row 18)

- Position: after 1.e4 e5 2.Nc3 Nf6 3.Nf3 Nc6, White to move.
- FEN (position key): `r1bqkb1r/pppp1ppp/2n2n2/4p3/4P3/2N2N2/PPPP1PPP/R1BQKB1R w KQkq -`
- Move: Bb5
- Status in file: draft

Note text:

- lineIdea: Each side has two knights in play. Bb5 hits the knight on c6, the guard of e5. The d4 break opens the centre. g3 prepares a fianchetto: your bishop on f1 goes to the long diagonal.
- why: Bb5 develops your bishop and hits the knight on c6. It is the engine's best move and the most popular move here. The engine rates the position after it as equal.
- watchFor: After 4...Nd4, Black's knight hits your bishop on b5 and your knight on f3.
- ifDeviates (d4): After 4.d4 exd4 5.Nxd4, you open the centre and your knight lands on d4. The engine rates the position as equal.
- ifDeviates (g3): After 4.g3 your bishop on f1 heads for g2. The engine rates the position as equal.
- commonMistakes: none

Audit verdict (round 1): **PASS**. Rank 1, 40.2%, eval 11. Nd4 does hit b5 and f3.

## Sample 5: P9 5.O-O (audit row 24)

- Position: after 1.e4 e5 2.Nc3 Nf6 3.Nf3 Nc6 4.Bb5 Bb4, White to move.
- FEN (position key): `r1bqk2r/pppp1ppp/2n2n2/1B2p3/1b2P3/2N2N2/PPPP1PPP/R1BQK2R w KQkq -`
- Move: O-O
- Status in file: draft

Note text:

- lineIdea: Your bishop on b5 hits the knight on c6. Black's bishop on b4 hits your knight on c3. You castle, then play d3 and later d4.
- why: O-O puts your king on g1 and your rook on f1. It is the engine's best move and the most popular move here. The engine rates the position after it as equal.
- watchFor: After 5...O-O 6.d3, Black plays Bxc3. After 7.bxc3, your c-pawns are doubled.
- ifDeviates: none
- commonMistakes: none

Audit verdict (round 1): **PASS**. Rank 1, 94%, eval 23. No alternative is worse, so no mistakes are listed.

## Sample 6: P15 5.Nxd4 (audit row 35)

- Position: after 1.e4 e5 2.Nc3 Nf6 3.Nf3 Nc6 4.d4 exd4, White to move.
- FEN (position key): `r1bqkb1r/pppp1ppp/2n2n2/8/3pP3/2N2N2/PPP2PPP/R1BQKB1R w KQkq -`
- Move: Nxd4
- Status in file: draft

Note text:

- lineIdea: Black's pawn on d4 hits your knight on c3. You take it back with Nxd4 and put your knight in the centre.
- why: Nxd4 takes back the pawn and hits the knight on c6. It is the engine's best move and the most popular move here. The engine rates the position after it as equal.
- watchFor: After 5...Bb4, Black's bishop hits your knight on c3. You answer with Nxc6.
- commonMistakes (Nb5): After 5.Nb5 Nxe4, Black takes your pawn on e4. Black is clearly better.
- ifDeviates: none

Audit verdict (round 1): **PASS**. Rank 1, 92.2%, eval 8. The Nb5 mistake is -158. Nd5 is left out because it is equal.

## Sample 7: P17 6.Nxc6 (audit row 37)

- Position: after 1.e4 e5 2.Nc3 Nf6 3.Nf3 Nc6 4.d4 exd4 5.Nxd4 Bb4, White to move.
- FEN (position key): `r1bqk2r/pppp1ppp/2n2n2/8/1b1NP3/2N5/PPP2PPP/R1BQKB1R w KQkq -`
- Move: Nxc6
- Status in file: draft

Note text:

- lineIdea: Black's bishop on b4 hits your knight on c3, the guard of e4. You trade knights with Nxc6 and then defend e4 with Bd3.
- why: Nxc6 takes the knight on c6 and hits the queen on d8. It is the engine's best move and the most popular move here. The engine rates the position after it as equal.
- watchFor: After 6...bxc6 7.Bd3 d5, Black hits your pawn on e4. You answer with exd5.
- commonMistakes (f3): 6.f3 guards e4 with a pawn. After 6...d5, Black's pawn on d5 and knight on f6 hit e4. Black is slightly better.
- ifDeviates: none

Audit verdict (round 1): **PASS**. Rank 1, eval 6. The f3 mistake is -32. Wording nit on "hits e4 again" (fixed after round 1).

Round 2 re-review (note changed after round 1): PASS. After 6.f3 d5, the d5 pawn and the f6 knight hit e4, which matches the packet line f3 d5 Nxc6 bxc6.

## Sample 8: P20 7...d5 (audit row 40)

- Position: after 1.e4 e5 2.Nc3 Nf6 3.Nf3 Nc6 4.d4 exd4 5.Nxd4 Bb4 6.Nxc6 bxc6 7.Bd3, Black to move.
- FEN (position key): `r1bqk2r/p1pp1ppp/2p2n2/8/1b2P3/2NB4/PPP2PPP/R1BQK2R b KQkq -`
- Move: d5
- Status in file: draft

Note text:

- lineIdea: White's bishop on d3 guards e4. You castle and hit e4 with the d5 break.
- why: Your pawn on d5 hits e4 and opens the diagonal for your bishop on c8. It is the engine's best move here. The engine rates the position after it as equal.
- watchFor: After 8.exd5 O-O 9.O-O cxd5, White's queen goes to f3 and hits your pawn on d5. You guard it with c6.
- ifDeviates (O-O): After 7...O-O you castle and play d5 next. The engine rates the position as equal.
- commonMistakes (d6): After 7...d6 8.a3, White's pawn hits your bishop on b4. White is slightly better.

Audit verdict (round 1): **FAIL**. lineIdea "The engine plays both moves in each line." is an "in each line" claim (D46 checklist).

Round 2 re-review (lineIdea regenerated): PASS. Both lineIdea claims hold on the board. Both engine lines contain castling and d5. The "each line" claim is gone.

## Sample 9: P27 3.Bc4 (audit row 51)

- Position: after 1.e4 e5 2.Nc3 Nc6, White to move.
- FEN (position key): `r1bqkbnr/pppp1ppp/2n5/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR w KQkq -`
- Move: Bc4
- Status in file: draft

Note text:

- lineIdea: Each move starts a plan. Bc4 eyes f7. g3 prepares a fianchetto: your bishop on f1 goes to the long diagonal. f4 is a gambit: you give a pawn for the centre. Nf3 hits e5 and prepares a d4 break.
- why: Bc4 develops your bishop and eyes f7, a square the king guards. It is the most popular move here. The engine rates the position after it as equal.
- watchFor: After 3...Nf6 4.Nf3 Nxe4 5.Nxe4 d5, Black's pawn forks your bishop on c4 and your knight.
- ifDeviates (g3): After 3.g3 your bishop on f1 heads for g2. The engine rates the position as equal.
- ifDeviates (Nf3): Nf3 is the engine's best move here. After 3.Nf3 your knight hits e5. The engine rates the position as equal.
- ifDeviates (f4): After 3.f4 exf4 4.d4, Black plays Qh4+, and your king goes to e2. The engine rates the position as equal.
- commonMistakes: none

Audit verdict (round 1): **PASS**. 37% (most popular), eval 1. The d5 fork on c4/e4 is in the engine line.

## Sample 10: P27 3.f4 (audit row 54)

- Position: after 1.e4 e5 2.Nc3 Nc6, White to move.
- FEN (position key): `r1bqkbnr/pppp1ppp/2n5/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR w KQkq -`
- Move: f4
- Status in file: draft

Note text:

- lineIdea: Each move starts a plan. Bc4 eyes f7. g3 prepares a fianchetto: your bishop on f1 goes to the long diagonal. f4 is a gambit: you give a pawn for the centre. Nf3 hits e5 and prepares a d4 break.
- why: Your pawn on f4 attacks e5. The engine rates the position after it as equal.
- watchFor: After 3...exf4 4.d4, Black plays Qh4+, and your king goes to e2.
- ifDeviates (Nf3): Nf3 is the engine's best move here. It develops your knight and attacks e5.
- ifDeviates (Bc4): After 3.Bc4 your bishop eyes f7. The engine rates the position as equal.
- ifDeviates (g3): After 3.g3 your bishop on f1 heads for g2. The engine rates the position as equal.
- commonMistakes: none

Audit verdict (round 1): **PASS**. Eval -27 (equal). The gambit claim matches the source quote.
