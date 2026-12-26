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

# KID samples (T-427)

Five of the 90 notes in `data/coach/notes/kid.json`, copied verbatim. Note numbers are the 1-based order in the file (`npm run notes:dump -- kid <from> <to>`). The verdict is taken from the KID section of `docs/COACH_AUDIT.md`.

## KID sample 1: d5 (note 2)

- Position: after 1.d4 Nf6 2.c4 g6 3.Nc3, Black to move.
- FEN (position key): `rnbqkb1r/pppppp1p/5np1/8/2PP4/2N5/PP2PPPP/R1BQKBNR b KQkq -`
- Move: d5
- Status in file: draft

Note text:

- lineIdea: Bg7 places your bishop on the long diagonal from the corner, a fianchetto, with d6 to follow. d5 hits the pawn on c4 and challenges the centre.
- why: d5 hits the pawn on c4. It is the engine's best move here. It is also a common move. White is slightly better after it.
- watchFor: After 4.cxd5 Nxd5 5.e4, you trade knights with Nxc3, and White recaptures with bxc3.
- ifDeviates (Bg7): After 3...Bg7 your bishop takes the long diagonal, with d6 to follow. White is slightly better.
- commonMistakes (c5): After 3...c5 4.d5 Bg7 5.e4, White has pawns on c4, d5 and e4. White is slightly better.

Audit verdict: Round 1 FAIL (d6 listed as a mistake though only 4 cp worse). Fixed in 2a6c981 (d6 removed). Round 2: PASS.

## KID sample 2: e5 (note 13)

- Position: after 1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.e4 d6 5.Nf3 O-O 6.h3, Black to move.
- FEN (position key): `rnbq1rk1/ppp1ppbp/3p1np1/8/2PPP3/2N2N1P/PP3PP1/R1BQKB1R b KQ -`
- Move: e5
- Status in file: draft

Note text:

- lineIdea: White's pawn on h3 covers g4. e5 and c5 both hit d4 and challenge the centre. Na6 develops your queenside knight.
- why: e5 hits d4 and opens the diagonal for your queen on d8. It is the engine's best move here. It is also the most popular move. White is slightly better after it.
- watchFor: After 7.d5 the centre is closed. You answer with Nh5, and White covers f4 with g3.
- ifDeviates (Na6): After 6...Na6 your knight on a6 covers c5 and b4. White is slightly better.
- ifDeviates (c5): After 6...c5 7.d5 e6, your pawn on e6 hits White's pawn on d5. White is slightly better.
- commonMistakes: none

Audit verdict: Round 1 FAIL (Nbd7 called a mistake while worse moves were shown as fine). Fixed (commonMistakes emptied). Round 2: PASS.

## KID sample 3: Nh5 (note 17)

- Position: after 1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.e4 d6 5.Nf3 O-O 6.h3 e5 7.d5, Black to move.
- FEN (position key): `rnbq1rk1/ppp2pbp/3p1np1/3Pp3/2P1P3/2N2N1P/PP3PP1/R1BQKB1R b KQ -`
- Move: Nh5
- Status in file: draft

Note text:

- lineIdea: White closes the centre with d5. Your main plan is the f5 break on the kingside, and Nh5 frees your f-pawn. a5 covers b4, and Na6 brings a knight toward c5.
- why: Nh5 frees your f-pawn for f5. It is the engine's best move here. White is slightly better after it.
- watchFor: After 8.g3, White's pawn covers f4. You answer with Na6 and then f5.
- ifDeviates (a5): After 7...a5 your pawn on a5 covers b4. White is clearly better.
- ifDeviates (Na6): After 7...Na6 your knight on a6 covers c5 and b4. White is slightly better.
- commonMistakes: none

Audit verdict: Round 1 FAIL ("opens the long diagonal" is false, the e5 pawn blocks it). Fixed (claim removed). Round 2: PASS.

## KID sample 4: c5 (note 23)

- Position: after 1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.e4 d6 5.Be2 O-O 6.Bg5, Black to move.
- FEN (position key): `rnbq1rk1/ppp1ppbp/3p1np1/6B1/2PPP3/2N5/PP2BPPP/R2QK1NR b KQ -`
- Move: c5
- Status in file: draft

Note text:

- lineIdea: White's bishop on g5 eyes your knight on f6. c5 hits d4. h6 hits the bishop, and Na6 or Nbd7 develop a knight.
- why: c5 hits d4 and opens the diagonal for your queen on d8. It is the most popular move here. White is slightly better after it.
- watchFor: After 7.d5 a6 8.a4 e6 9.Nf3, you challenge White's centre with exd5.
- ifDeviates (Na6): After 6...Na6 your knight on a6 covers c5 and b4. White is slightly better.
- ifDeviates (h6): h6 is the engine's best move here. After 6...h6 your pawn hits the bishop on g5. White is slightly better.
- ifDeviates (Nbd7): After 6...Nbd7 your knight on d7 guards your knight on f6. White is slightly better.
- commonMistakes: none

Audit verdict: Round 1 FAIL (shared lineIdea said c5 keeps the long diagonal open, but Nf6 blocks it). Fixed (sentence removed). Round 2: PASS.

## KID sample 5: Qa5 (note 74)

- Position: after 1.d4 Nf6 2.c4 g6 3.Nc3 d5 4.cxd5 Nxd5 5.e4 Nxc3 6.bxc3 Bg7 7.Be3 c5 8.Qd2, Black to move.
- FEN (position key): `rnbqk2r/pp2ppbp/6p1/2p5/3PP3/2P1B3/P2Q1PPP/R3KBNR b KQkq -`
- Move: Qa5
- Status in file: draft

Note text:

- lineIdea: White's queen on d2 guards c3 and the bishop on e3. Qa5 hits the pawns on a2 and c3. O-O brings your king to g8. After cxd4 and cxd4, the c-file is open.
- why: Qa5 hits the pawns on a2 and c3 and guards your pawn on c5. It is the most popular move here. The engine rates the position after it as equal.
- watchFor: After 9.Nf3 O-O 10.Rc1 Rd8 11.Be2 cxd4 12.cxd4, you trade queens with Qxd2+.
- ifDeviates (O-O): O-O is the engine's best move here. After 8...O-O your king goes to g8. The engine rates the position as equal.
- ifDeviates (cxd4): After 8...cxd4 9.cxd4, the c-file is open. White is slightly better.
- commonMistakes: none

Audit verdict: Round 1 FAIL (wording: "cxd4 opens the c-file" is loose). Fixed ("After cxd4 and cxd4, the c-file is open."). Round 2: PASS.


# Caro-Kann samples (T-427)

Five of the 67 notes in `data/coach/notes/caro-kann.json`, copied verbatim. Note numbers are the 1-based order in the file (`npm run notes:dump -- caro-kann <from> <to>`). The verdict is taken from the Caro-Kann section of `docs/COACH_AUDIT.md`.

## Caro-Kann sample 1: Nd7 (note 5)

- Position: after 1.e4 c6 2.d4 d5 3.e5 Bf5 4.Nf3 e6 5.Be2, Black to move.
- FEN (position key): `rn1qkbnr/pp3ppp/2p1p3/3pPb2/3P4/5N2/PPP1BPPP/RNBQK2R b KQkq -`
- Move: Nd7
- Status in file: draft

Note text:

- lineIdea: c5 and f6 are your pawn breaks here. A break is a pawn push against White's pawns. c5 hits d4, and f6 hits e5. Nd7 and Ne7 develop your knights.
- why: Nd7 develops your knight and hits the pawn on e5. It is the most popular move here. White is slightly better after it.
- watchFor: After 6.a4 a5 7.c3 Be7 8.Nbd2, you play f6 and hit e5.
- ifDeviates (c5): c5 is the engine's best move here. After 5...c5 your pawn hits d4. White is slightly better.
- ifDeviates (Ne7): After 5...Ne7 6.c3 Bg4 7.O-O Ng6, your knight goes to g6. White is slightly better.
- ifDeviates (Bg6): After 5...Bg6 your bishop retreats from f5 to g6. White is slightly better.
- commonMistakes: none

Audit verdict: Round 1: PASS (no change needed).

## Caro-Kann sample 2: Qb6 (note 12)

- Position: after 1.e4 c6 2.d4 d5 3.e5 Bf5 4.Nf3 e6 5.Be2 c5 6.Be3, Black to move.
- FEN (position key): `rn1qkbnr/pp3ppp/4p3/2ppPb2/3P4/4BN2/PPP1BPPP/RN1QK2R b KQkq -`
- Move: Qb6
- Status in file: draft

Note text:

- lineIdea: White's bishop on e3 guards d4. cxd4 takes on d4 and half-opens the c-file for you. Qb6 hits the pawn on b2 and guards your pawn on c5.
- why: Qb6 hits the pawn on b2 and guards your pawn on c5. It is the engine's best move here. It is also a common move. White is slightly better after it.
- watchFor: After 7.O-O Qxb2 8.c4, your queen takes the pawn on b2, and White's c-pawn hits d5.
- ifDeviates (cxd4): 6...cxd4 is the most popular move here. After 6...cxd4 7.Nxd4, White's knight takes back on d4. White is slightly better.
- ifDeviates (Nd7): After 6...Nd7 your knight on d7 hits e5. White is slightly better.
- ifDeviates (Nc6): After 6...Nc6 7.dxc5, White takes your pawn on c5. White is clearly better.
- commonMistakes: none

Audit verdict: Round 1 FAIL (ifDeviates "It" bound to the wrong move). Fixed (cxd4 share stated first). Round 2: PASS.

## Caro-Kann sample 3: h5 (note 17)

- Position: after 1.e4 c6 2.d4 d5 3.e5 Bf5 4.h4, Black to move.
- FEN (position key): `rn1qkbnr/pp2pppp/2p5/3pPb2/3P3P/8/PPP2PP1/RNBQKBNR b KQkq -`
- Move: h5
- Status in file: draft

Note text:

- lineIdea: White pushes the h-pawn to h4. h5 blocks that pawn. h6 gives your bishop on f5 a retreat on h7.
- why: h5 blocks the pawn on h4. It is the engine's best move here. It is also the most popular move. White is slightly better after it.
- watchFor: After 5.Bd3 Bxd3 6.Qxd3, you trade your bishop on f5 for White's bishop.
- ifDeviates (h6): After 4...h6 your bishop on f5 gets a retreat on h7. It is a common move here. White is slightly better.
- ifDeviates (a6): After 4...a6 5.g4 Bd7, your bishop retreats to d7. White is slightly better.
- ifDeviates (Qa5+): 4...Qa5+ checks the king on e1, and White blocks with 5.c3. White is slightly better.
- commonMistakes (Qb6): After 4...Qb6 5.g4 Bd7, White's pawn on g4 chases your bishop back to d7. White is clearly better.

Audit verdict: Round 1 FAIL (false: "your queen checks the king on e1" after 5.c3 blocks). Fixed. Round 2: PASS.

## Caro-Kann sample 4: dxe4 (note 27)

- Position: after 1.e4 c6 2.d4 d5 3.Nc3, Black to move.
- FEN (position key): `rnbqkbnr/pp2pppp/2p5/3p4/3PP3/2N5/PPP2PPP/R1BQKBNR b KQkq -`
- Move: dxe4
- Status in file: draft

Note text:

- lineIdea: dxe4 takes the pawn on e4 and half-opens the d-file for your queen on d8. White takes back with Nxe4.
- why: dxe4 takes the pawn on e4. It is the engine's best move here. It is also the most popular move. The engine rates the position after it as equal.
- watchFor: After 4.Nxe4 Nf6 5.Nxf6+, you take back with exf6.
- ifDeviates (a6): After 3...a6 4.Bd3 dxe4 5.Nxe4 Bf5, your bishop develops to f5. White is slightly better.
- ifDeviates (h6): After 3...h6 4.e5 Bf5, White's pawn on e5 takes space. White is slightly better.
- commonMistakes (g6): After 3...g6 4.e5, White's pawn on e5 takes space. White is clearly better.
- commonMistakes (b5): After 3...b5 4.e5 e6, your pawn on e6 blocks the diagonal of your bishop on c8. White is clearly better.

Audit verdict: Round 1: PASS, with an optional wording nit applied ("takes space"). Round 2: PASS.

## Caro-Kann sample 5: gxf6 (note 41)

- Position: after 1.e4 c6 2.d4 d5 3.Nc3 dxe4 4.Nxe4 Nf6 5.Nxf6+, Black to move.
- FEN (position key): `rnbqkb1r/pp2pppp/2p2N2/8/3P4/8/PPP2PPP/R1BQKBNR b KQkq -`
- Move: gxf6
- Status in file: draft

Note text:

- lineIdea: You take back on f6 with a pawn. exf6 opens the e-file and the diagonal for your bishop on f8. gxf6 half-opens the g-file.
- why: gxf6 half-opens the g-file and opens g7 and h6 for your bishop on f8. It is a common move here. White is clearly better after it.
- watchFor: After 6.Nf3 Bg4, your bishop hits White's knight.
- ifDeviates (exf6): exf6 is the engine's best move here. After 5...exf6 your bishop on f8 gets an open diagonal. It is also the most popular move. White is slightly better.
- commonMistakes: none

Audit verdict: Round 1: PASS, with an optional wording nit applied (g7 and h6 open, e7 still blocks the long diagonal). Round 2: PASS.
