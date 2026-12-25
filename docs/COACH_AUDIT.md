# Coach note audit: Vienna pilot (T-311)

Every note in `data/coach/notes/vienna.json` (55 notes over 28 positions) was reviewed one by one by `independent-reviewer` (Opus). Each note was checked against its fact packet (`data/coach/packets/vienna.json`) and against the board: the move's engine rank and eval band, the engine lines, the explorer counts, every piece, square and attack claim, and each commonMistakes entry against that alternative's own searched eval. Copying was checked against the stored sources. The D46 checklist was applied: reply words attached to the wrong move, hedged equality phrasing, and number or ranking claims built from allowed words.

Eval bands are the validator bands: equal under 30 cp, slightly better 30-79, clearly better 80-199. Evals are from White's side.

## Round 1 (reviewed at 3d6f79f): CHANGES_REQUESTED, 4 of 55 failed

| # | Position / move | Verdict | Reason |
|---|---|---|---|
| 1 | P1 2...Nf6 | PASS | Rank 1 and most popular (6151/8538 games), eval 10 (equal). The Nf3 Nc6 d4 exd4 line matches. Mistakes Bc5 34, d6 58, Bb4 42 are all slightly better for White. Board claims hold. |
| 2 | P1 2...Nc6 | PASS | 22% (common), eval 10. The Nf3 Nf6 Bb5 Nd4 line matches. |
| 3 | P2 3.g3 | PASS | 34.6% (most popular), -7 (equal). The line matches. |
| 4 | P2 3.Bc4 | PASS | 24.3%, eval 2. Line Nc6 d3 Na5, and Na5 does hit c4. |
| 5 | P2 3.f4 | PASS | -19 (equal). The exf4 e5 Ng8 claim is engine line 3 and agrees with the cited source. |
| 6 | P2 3.Nf3 | PASS | Rank 1, eval 6. The line matches. |
| 7 | P3 3...d5 | PASS | Rank 1, -8. The line matches. |
| 8 | P3 3...Bc5 | PASS | Eval 5. The line matches; d4 does hit c5. |
| 9 | P3 3...Nc6 | PASS | Eval 1. The line matches; Nd5 does hit f6. |
| 10 | P4 3...Nc6 | PASS | Rank 1, 47.2%, -5. The line matches. |
| 11 | P4 3...Nxe4 | PASS | Own eval 17. The Ne4, Qh5 and Nd6 claims hold and match the source quote. |
| 12 | P4 3...Bc5 | PASS | Rank 2, eval 8. The line matches. |
| 13 | P5 4...Na5 | PASS | Rank 1, 50.4%, eval 0. The doubled c-pawns after Nxc4 dxc4 are correct. |
| 14 | P5 4...Bb4 | PASS | Eval 30 (slightly better). The line matches. |
| 15 | P5 4...Bc5 | PASS | Eval 18. The c5-f2 diagonal is open. |
| 16 | P6 3...Nc6 | PASS | Rank 1, 74.7%, eval 11. The d6 mistake is 37 (26 cp worse). |
| 17 | P6 3...Bb4 | PASS | Eval 32. The line matches. |
| 18 | P7 4.Bb5 | PASS | Rank 1, 40.2%, eval 11. Nd4 does hit b5 and f3. |
| 19 | P7 4.d4 | PASS | Eval 8. The line matches. |
| 20 | P7 4.g3 | PASS | 10.6%, -5. "Black's bishop eyes your pawn on f2" is clear about whose pawn. |
| 21 | P8 4...Bb4 | PASS | 37% (most popular), eval 23. The d6 mistake is 52 (29 cp worse). |
| 22 | P8 4...Nd4 | PASS | Eval 16. The line matches. |
| 23 | P8 4...Bd6 | PASS | Rank 1, eval 14. "again" means a second attacker on e5, which is true. |
| 24 | P9 5.O-O | PASS | Rank 1, 94%, eval 23. No alternative is worse, so no mistakes are listed. |
| 25 | P10 5...O-O | PASS | Rank 1, 95.4%, eval 17. The line matches. |
| 26 | P11 6.d3 | PASS | Rank 1, eval 19. The line matches. |
| 27 | P11 6.Bxc6 | PASS | Eval 6. The line matches. |
| 28 | P12 6...d6 | PASS | 67.6%, eval 21. The line matches. |
| 29 | P12 6...Bxc3 | PASS | Rank 1, eval 11. Both sides end up with doubled c-pawns. |
| 30 | P13 5.Ba4 | PASS | 29.3%, -19. Ba4 does guard c2. |
| 31 | P13 5.Bc4 | PASS | -14. The line matches. |
| 32 | P13 5.Nxd4 | PASS | Rank 1, eval 15. The line matches. |
| 33 | P13 5.O-O | PASS | Rank 2, eval 0. The line matches. |
| 34 | P14 4...exd4 | PASS | Rank 1, eval 7. Mistakes Bb4 41 and d6 63 (d6 was searched as engine rank 3). |
| 35 | P15 5.Nxd4 | PASS | Rank 1, 92.2%, eval 8. The Nb5 mistake is -158. Nd5 is left out because it is equal. |
| 36 | P16 5...Bb4 | PASS | Rank 1, eval 3. Mistakes Bc5 49 and d6 62. |
| 37 | P17 6.Nxc6 | PASS | Rank 1, eval 6. The f3 mistake is -32. Wording nit on "hits e4 again" (fixed after round 1). |
| 38 | P18 6...bxc6 | PASS | Rank 1, eval 3. The Bxc3+ mistake is 66. |
| 39 | P19 7.Bd3 | PASS | Rank 1, 99.5%, eval 5. Equal alternatives are left out. |
| 40 | P20 7...d5 | FAIL | lineIdea "The engine plays both moves in each line." is an "in each line" claim (D46 checklist). |
| 41 | P20 7...O-O | FAIL | Same lineIdea sentence. |
| 42 | P21 8.exd5 | PASS | Rank 1, eval 8. The e5 mistake is -57. Bg4 does hit Qf3. |
| 43 | P22 8...cxd5 | FAIL | lineIdea "The engine plays both moves in each line." (D46 checklist). |
| 44 | P22 8...O-O | FAIL | Same lineIdea sentence. |
| 45 | P23 9.O-O | PASS | Rank 1, 92.7%, eval 11. Every alternative is equal. |
| 46 | P24 9...O-O | PASS | Rank 1, eval 7. c6 (10) is left out. |
| 47 | P25 10.Bg5 | PASS | 65%, eval 3. The doubled f-pawns claim is correct. |
| 48 | P25 10.h3 | PASS | Rank 1, eval 9. h3 does cover g4. |
| 49 | P26 9...cxd5 | PASS | Rank 1, 85.7%, eval 8. The line matches. |
| 50 | P26 9...Bg4 | PASS | Eval 15. The g4-d1 diagonal is open. |
| 51 | P27 3.Bc4 | PASS | 37% (most popular), eval 1. The d5 fork on c4/e4 is in the engine line. |
| 52 | P27 3.g3 | PASS | 30.8%, eval -1. The line matches. |
| 53 | P27 3.Nf3 | PASS | Rank 1, eval 18. The line matches. |
| 54 | P27 3.f4 | PASS | Eval -27 (equal). The gambit claim matches the source quote. |
| 55 | P28 3...Nf6 | PASS | Rank 1, 92.5%, eval 11. Mistakes g6 100, d6 65, Bc5 65, Bb4 57. |

Fix: the P20 and P22 lineIdea was regenerated without the failing sentence. The P17 f3 entry was reworded. Details and reject rate are in docs/COACH_SCOPE.md (drafting log).

## Round 2

The 5 changed notes (P17 6.Nxc6, P20 7...d5, P20 7...O-O, P22 8...cxd5, P22 8...O-O) are re-reviewed below.

Round 2 (reviewed at e0bb404): **APPROVE**, 5 of 5 passed, no blocking findings.

| Note | Verdict | Reason |
|---|---|---|
| P17 6.Nxc6 (f3 entry) | PASS | After 6.f3 d5, the d5 pawn and the f6 knight hit e4, which matches the packet line f3 d5 Nxc6 bxc6. Eval -32 = Black slightly better. |
| P20 7...d5 | PASS | Both lineIdea claims hold on the board. Both engine lines contain castling and d5. The "each line" claim is gone. |
| P20 7...O-O | PASS | Same lineIdea as the d5 note (consistent). The rest is unchanged from round 1. |
| P22 8...cxd5 | PASS | The d5 pawn does attack c6. Both engine lines contain O-O and cxd5. |
| P22 8...O-O | PASS | Same lineIdea as the cxd5 note (consistent). The rest is unchanged. |

Final result: all 55 notes PASS. 4 failed review in round 1 (7.3%) and were regenerated and re-validated.

## Strategic advice the engine cannot judge (for the owner)

1. P2 and P27 lineIdea: "Each move here starts its own plan" and "Nf3 prepares a d4 break". d4 is in the engine lines, but calling it the plan is a judgement.
2. P2 f4 (Bc4 entry): "you leave the f4 break for later".
3. P3 lineIdea: "You meet it in the centre".
4. P11 lineIdea: "guard e4 with d3 and keep the tension".
5. P14 exd4 watchFor and P18 lineIdea: recapturing toward the centre with the b-pawn, and the b-file opening for the rook.
6. P23 and P24 lineIdea: aim your pieces at d5 and the knight on f6; guard d5 with c6.
7. P27 lineIdea: "f4 is a gambit: you give a pawn for the centre" (matches the cited Wikipedia sentence).
8. Coverage: after 3.g3 d5 4.exd5 the notes teach the engine's 4...c6. The cited source calls 4...Nxd5 the main line, so it may be met more often over the board.

## Other reviewer notes (non-blocking)

- 9 of the top-20 positions have an empty commonMistakes list (P2, P5, P7, P9, P19, P22-P25), because every packet alternative there is equal by its own search. That is accepted, not a gap: listing one would mean inventing a mistake.
- Suggested wording for the T-311 criterion: commonMistakes "where the packet has a worse alternative". It is left unchanged here: criteria are not edited by the builder.
- Three listed mistakes are engine top-3 moves at the parent search (P1 Bc5, P6 d6, P28 Bb4). Each is listed only because its own searched eval meets the rule (at least 30 cp absolute and 20 cp below the note move).
- Code changes (scope.ts, notes-scope.ts, validate.ts, tests): the generated-part check is still byte-exact up to the marker line, the hand-written tail survives regeneration, the lineIdea consistency check runs inside notes:validate, and no test was weakened.
- Some listed mistakes have a low margin, or almost no master games (P15 Nb5: 0 games; P17 f3: 2 games). The text only says "slightly better" or "clearly better", which is accurate. The UI label "Common mistakes" may overstate this; consider it in T-312.

# Coach note audit: KID (T-423)

All 90 notes in `data/coach/notes/kid.json` (Black side) were reviewed by `independent-reviewer` (Opus) against `data/coach/packets/kid.json` and the board, with the same checklist as the Vienna audit (eval bands: equal under 30 cp, slightly 30-79, clearly 80-199; "common" at 10% or more; line legality; no invented claims). The reviews ran in three batches (notes 1-30, 31-60, 61-90) because a single pass over 90 notes exceeded the reviewer's turn budget. Note numbers are the 1-based order in the file. All notes are `draft` (reviewed, not flipped to approved).

## Round 1 (reviewed at 07f7781): CHANGES_REQUESTED

Notes 1-30: 20 PASS, 2 unconfirmed, 8 FAIL; notes 31-60: 26 PASS, 4 FAIL; notes 61-90: no factual failures (61-70 board-checked only; 71-90 fully checked), three wording nits.

| Notes | Problem | Fix applied (2a6c981) |
|---|---|---|
| 2 (3.Nc3 d5) | d6 listed as a mistake though only 4 cp worse than Bg7 and it transposes to the repertoire line | d6 removed from commonMistakes |
| 13 (6.h3 e5) | Nbd7 (+62) called a mistake while worse moves Na6 (+68) and c5 (+75) were shown as fine | commonMistakes emptied |
| 17 and the other 7.d5 Nh5 note | "opens the long diagonal": Black's own e5 pawn blocks it | claim removed ("Nh5 frees your f-pawn for f5.") |
| 23-26 (6.Bg5 position) | shared lineIdea said c5 "keeps the long diagonal open" but Nf6 blocks it | sentence removed |
| 40-43 (Samisch 6.Be3 position) | "Your pawn breaks here are c5, e5 and b5" read as the full list (packet also lists d5) | reworded "c5, e5 and b5 are pawn breaks here." |
| 74-76 (Qd2 position) | "cxd4 opens the c-file" is loose (half-open until White recaptures) | "After cxd4 and cxd4, the c-file is open." |
| 12 (Re8) | possible "equal" vs +31 | confirmed: eval after Re8 is 22 cp (equal), no change |

Not applied (optional nits): note 77 has no ifDeviates entry for the engine's best c6; note 37 "your knight" and note 45 "it goes to b6" could be more specific; note 87 watchFor follows the engine's second reply (still the engine's line).

## Round 2 (reviewed at 2a6c981): APPROVE

All fixes above confirmed true on the board and per packet (notes 2, 13, 17, 50, 23-26, 40-43, 74-76). Notes 61-70 re-checked for rank, eval band and explorer share: all PASS. Note 12 PASS (22 cp after the move).

## For the owner (strategic points the engine cannot judge)

1. "Common mistakes" lists moves that are only 5-25 cp worse (for example note 6's 7...Nbd7 is an established line; note 69's Bg4 is played in about 0% of games). Consider a larger minimum gap or a share floor, or rename the heading ("Moves to avoid").
2. The per-position lineIdea is copied across every move of that position, so one wrong sentence spread to four notes. A board check for "opens a diagonal" claims would catch this class of error.
3. Notes 54-55 call 7...e6 the engine's best (+48) next to 7...h6 at +29: both match the packet, but the order looks odd to a learner. Note 48 shows "clearly better" (+81) from a depth-16 search, at the band edge.
4. Note 60 (3...d5 cxd5 Nxd5) is a Grunfeld position inside the KID set; decide whether it belongs.
5. Reviewers need jq (or an `npm run` review-dump script); several reviewer passes had Bash denied and used raw file reads.
6. Cited Wikipedia sources were not re-fetched by the reviewers beyond the quotes stored in the packets; `check:citations` covers them offline.

# Coach note audit: Caro-Kann (T-425)

All 67 notes in `data/coach/notes/caro-kann.json` (Black side, 36 positions) were reviewed one by one by `independent-reviewer` (Opus) against `data/coach/packets/caro-kann.json` and the board, with the same checklist as the Vienna and KID audits (eval bands from the eval after the move: equal under 30 cp, slightly 30-79, clearly 80-199; "common" at 10% or more; "best" only for the engine's rank 1; line legality; files/diagonals checked on the board; complete pawn-break lists; commonMistakes clearly worse by their own search; no invented claims). Reviews ran in three batches (notes 1-23, 24-45, 46-67). Note numbers are the 1-based order in the file; `npm run notes:dump -- caro-kann <from> <to>` uses the same numbering. Reviewers confirmed the cited quotes verbatim in `data/raw/sources/Caro_Kann_Defence.txt` and on the live permalink (oldid=1392580961). All notes are `draft` (reviewed, not flipped to approved).

## Round 1 (reviewed at 3374524): CHANGES_REQUESTED

Notes 1-23: 20 PASS, 3 FAIL. Notes 24-45: 22 PASS (APPROVE). Notes 46-67: 22 PASS (APPROVE).

Per-note verdicts, round 1: PASS for notes 1-11, 13-16, 19-67; FAIL for notes 12, 17, 18.

| Notes | Problem | Fix applied |
|---|---|---|
| 12 (P6 Qb6) | ifDeviates cxd4: "After 6...cxd4 7.Nxd4, White's knight takes back on d4. It is the most popular move here." "It" binds to 7.Nxd4 (D46 known limit 1) | "6...cxd4 is the most popular move here. After 6...cxd4 7.Nxd4, White's knight takes back on d4. White is slightly better." |
| 17, 18 (P8 h5, h6) | ifDeviates Qa5+: "After 4...Qa5+ 5.c3, your queen checks the king on e1" is false after 5.c3 blocks | "4...Qa5+ checks the king on e1, and White blocks with 5.c3. White is slightly better." |

Optional nits also applied: note 27 (P13 g6 mistake) "takes space on the kingside" -> "takes space"; note 41 (P23 gxf6) "opens the diagonal for your bishop on f8" -> "opens g7 and h6 for your bishop on f8" (e7 still blocks the long diagonal); notes 49-50 (P29 Nc6 entry) "White's pawns take space" -> "White's pawn on c5 takes space"; note 67 (P36) lineIdea "White takes back with Nxe4" -> "The engine's reply is Nxe4". Not applied: note 35 (P18) Bf5 mistake line could add that Black wins the piece back with 9...Qa5+ and 10...Qxf5 (the entry is accurate as written; its band word is the eval). Non-blocking: ifDeviates lists are capped at 3, so P4 h6, P5 Be7, P6 Ne7 and P7 Ng6 are not listed (log in COACH_SCOPE.md corrected).

## Round 2 (reviewed at eeb1992): APPROVE

independent-reviewer (Opus) re-checked every changed note against its packet and the board: PASS for notes 12, 17, 18, 27, 41, 49, 50, 67 (cxd4 62.3% share, eval 43 cp; 4...Qa5+ checks on the empty a5-e1 diagonal and 5.c3 blocks, 74 cp; after gxf6, g7 and h6 are empty; Nxe4 is the engine's top reply). lineIdea is identical within every position. No note failed twice, so none was dropped; all 67 notes are reviewed.

Reviewer rulings on builder flags: the 49 cp (P2 g6) and 46 cp (P8 Qb6) commonMistakes are accepted (both cross from "slightly" into "clearly better" for White and are not engine rank 1). P12 cxd4 (-25 before, -46 after, same depth): the note uses the eval after the move, so the wording is correct. P35 Qb6 (MultiPV top but own search worse than Bg4): its entry makes no "best" claim, correct.

## For the owner (strategic points the engine cannot judge)

1. "Common mistakes" again lists moves masters rarely or never play (P11 h6, P15 Be6, P18 Bf5 with 0 master games; P3 Bg4 13 games; P36 Qb6 38 games). The text is accurate, but the heading suggests these moves are often played. Same point as the Vienna and KID audits: rename ("Moves to avoid") or add a share floor.
2. "Best" (MultiPV rank before the move) can disagree with each move's own search: P2 c5 vs Bf5, P7 c5 tied with h6, P12 cxd4, P14 h6 over Nd7, P27 e6 over Nf6, P31/P35 a6/Qb6 vs Bg4. These are depth-16 noise within about 0.1 pawn; the D50 margin labels may show small negative margins. A deeper search or a tie rule for "best" would help.
3. Repertoire choices: at P20 (5.Ng5) the engine prefers 5...h6 and at P21 6...e5, but the repertoire plays the master-popular Ngf6 and e6; the packets have no alternatives there, so the notes cannot mention them. At P36 (3.Nd2) the watchFor shows 4...Nf6 5.Nxf6+ exf6 while the most popular move is 4...Bf5. Whether to keep the 3...c5 branch next to 3...Bf5 in the Advance is also your choice.
4. Exchange line (P33-P35): the source says it offers White "a slightly better game", while the engine calls 4...Nc6 equal. The notes follow the engine.
5. Coaching depth: many lineIdeas list what each candidate move does rather than a long-term plan (minority attack in the Exchange, IQP themes in the Panov, why White plays h4/g4 against the f5 bishop in the Advance). The wording rules keep such plans out unless a cited source idea covers them.
6. Two evals sit at the equal/slightly-better line (P18 Bh7 -29, P25 O-O -28 read "equal").
