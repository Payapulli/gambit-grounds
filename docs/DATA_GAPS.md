# Data gaps: lines where the book data ends early

T-707 (D57) supersedes the earlier text of this file: the minimum is now 8 of your
moves (src/repertoire/daily.ts `MIN_PATH_YOUR_MOVES = 8`; it was 5 in D54), and a
line no longer stops where the book data ends. Past the end of the explorer
data the committed tree continues with Stockfish's own line (engine data, flagged
`engine: true`, never called book, no opening names): your accepted moves are the
engine top 3 within 50 cp (main = best), the opponent replies are the engine's
best replies, until you have made 8 of your moves, the position is decided
(beyond 400 cp or mate), or a position repeats. Built offline by
`npm run repertoire:build` (src/repertoire/continuation.ts); each tree file is
under the 2.5 MB cap.

Which lines continue by engine (counts from data/repertoire/*.tree.json after
T-707): Vienna 1016 engine positions (125 lines stop at 8 of your moves); King's
Indian 993 engine positions (152 stop at 8); Caro-Kann 835 engine positions
(143 stop at 8). No drill-reachable line is left under 8 of your moves except
repeated positions: three Caro-Kann lines (3.Nc3 / 3.Nd2 / 2.Nc3 ... 7.h4 Nh5
8.Ne2 Nf6 9.Ng3) end on a repetition at 7 of your moves; the allowed ends are
listed in the second table below. Leaves that still end `not-in-snapshot` without
engine data (Vienna 277, Caro-Kann 437) are not drill-reachable before 8 of your
moves (the drill steers to a sibling reply that reaches 8); they were left alone
to stay under the file-size cap.

The "end: not-in-snapshot" notes and the Max/Min tables below describe the book
data only; the tables were generated after T-707 so they count the engine
continuation. Deeper masters data at the remaining book leaves would replace
engine moves with explorer data.

How to read the tables
- Counts are your moves from the tree root (the opening's start moves, e.g.
  1.e4 e5 2.Nc3 in the Vienna, are played for you and not counted).
- "Max yours" = most of your moves reachable through the reply with you playing
  the main move (daily.ts `maxYourMoves`); "Min yours" = fewest on any line
  through it. A reply with Max yours below 8 is only drawn when no other reply
  at that position reaches 8.
- The second table is what matters for drills: the lines a drill can actually
  reach (you may play any accepted move; the opponent plays only replies the
  walker may draw) and that end before 8 of your moves. These lines include the
  engine continuation, so they end where the drill line ends (a repeated
  position, a decided position or missing data), not where the book data ends.
  After T-707 only the three Caro-Kann repetition lines are left.
- Ply = plies from the initial position; "Games of last move" = explorer games
  of the line's last move at its parent position (0 for an engine move).
- Imported games are matched against the book data only (src/import/match.ts):
  reaching Stockfish's continuation counts as the end of the tree (treeEnded,
  in book up to there), so leaving the engine line is never counted as leaving
  your repertoire or as a gap.

T-705 update (Vienna and Caro-Kann rebuilt from the deeper masters snapshots
masters-vienna-deep.json and masters-caro-kann-deep.json, parameters in
data/raw/explorer/SOURCE.json). Before and after, "Max yours" of the first table:
- Closed: Vienna 2...Nc6 4 -> 5; Vienna 3.Bc4 Bc5 4 -> 9; Caro-Kann 2.Nc3 0 -> 8;
  Caro-Kann 2.Nf3 0 -> 7 (these are now drilled).
- Still open: Vienna 2...Bc5 (0 -> 2, still below 5, so it is only drawn when no
  sibling reaches 5), Caro-Kann 2.c4 and 2.d3 (0, the deeper snapshot still ends
  right after the reply), Caro-Kann 3.f3 (1), and the King's Indian lines below
  (not rebuilt yet).
- Drill-reachable lines ending before 5 of your moves (second table, rows per
  opening, T-651 evidence before -> now): Vienna 18 -> 70, King's Indian 12 -> 13,
  Caro-Kann 19 -> 20. Vienna rose because the deeper tree has many more accepted
  branches whose data ends early, not because main lines got shorter: the planner
  still reaches 6 or more of your moves from every root. T-707 continues such lines
  with the engine.
Note: the deeper Vienna tree goes past the import matcher's 20-ply limit
(MATCH_MAX_PLY), so imported games are not matched beyond ply 20.
Tree file sizes: vienna 430 KB -> 1.01 MB, caro-kann 527 KB -> 1.30 MB (limit 2 MB).

Text below dates from before T-705 (T-651 era).

Replies that are no longer drawn while a sibling reaches 5 (Max yours below 5
in the first table, at a position where another reply reaches 5). The most
played ones: Vienna 2...Nc6 (1880 games, max 4), Vienna 3.Bc4 Bc5 (412, max 4),
King's Indian 4.Nf3 after 3.Nc3 Bg7 (4418, max 1), Caro-Kann 3.f3 (2639, max 1).
Deeper masters data in those branches would bring them back into the drills.
Already excluded under the old 3-move rule (the snapshot ends right after the
reply, max 0): King's Indian 3.g3 (13620 games), 3.Nf3 (12305), 3.f3 (4395);
Caro-Kann 2.Nc3 (8182), 2.Nf3 (5598), 2.c4 (4408), 2.d3 (2710); Vienna 2...Bc5 (317).

Before the change (minimum 3), the same audit found 6 drill-reachable lines
ending before 3 of your moves (Vienna 5, King's Indian 1, Caro-Kann 0). With the
minimum at 5 the planned line always has at least 5 of your moves (tested over
every date of 2027 for each opening, src/repertoire/minFive.test.ts; with the
minimum at 3 that test finds 256 short planned lines on 241 of the 365 dates).

Regenerate with `npm run repertoire:audit` and paste the printed block between
the markers; src/repertoire/pathAudit.test.ts fails while this file is out of date.

<!-- audit:start (generated by npm run repertoire:audit; do not edit by hand) -->
Minimum: 8 of your moves (daily.ts MIN_PATH_YOUR_MOVES).

### Replies at the first three opponent nodes (you play the main move)

| Opening | Node | Line (through the reply) | Games | Max yours | Min yours | Lines < 8 (end reason) |
|---|---|---|---|---|---|---|
| vienna | 1 | 1.e4 e5 2.Nc3 Nf6 | 6151 | 9 | 8 | 0 |
| vienna | 1 | 1.e4 e5 2.Nc3 Nc6 | 1880 | 8 | 5 | 2 (repeat 2) |
| vienna | 1 | 1.e4 e5 2.Nc3 Bc5 | 317 | 8 | 8 | 0 |
| vienna | 2 | 1.e4 e5 2.Nc3 Nf6 3.Bc4 Nc6 | 1015 | 9 | 8 | 0 |
| vienna | 2 | 1.e4 e5 2.Nc3 Nf6 3.Bc4 Nxe4 | 494 | 8 | 8 | 0 |
| vienna | 2 | 1.e4 e5 2.Nc3 Nf6 3.Bc4 Bc5 | 412 | 9 | 8 | 0 |
| vienna | 2 | 1.e4 e5 2.Nc3 Nf6 3.Bc4 Bb4 | 126 | 8 | 8 | 0 |
| vienna | 2 | 1.e4 e5 2.Nc3 Nf6 3.Bc4 c6 | 47 | 8 | 8 | 0 |
| vienna | 2 | 1.e4 e5 2.Nc3 Nc6 3.g3 Bc5 | 350 | 8 | 5 | 1 (repeat 1) |
| vienna | 2 | 1.e4 e5 2.Nc3 Nc6 3.g3 Nf6 | 126 | 8 | 5 | 1 (repeat 1) |
| vienna | 2 | 1.e4 e5 2.Nc3 Nc6 3.g3 g6 | 87 | 8 | 8 | 0 |
| vienna | 2 | 1.e4 e5 2.Nc3 Nc6 3.g3 h5 | 30 | 8 | 8 | 0 |
| vienna | 2 | 1.e4 e5 2.Nc3 Bc5 3.Nf3 d6 | 103 | 8 | 8 | 0 |
| vienna | 2 | 1.e4 e5 2.Nc3 Bc5 3.Nf3 Nc6 | 23 | 8 | 8 | 0 |
| vienna | 3 | 1.e4 e5 2.Nc3 Nf6 3.Bc4 Nc6 4.d3 Na5 | 1516 | 8 | 8 | 0 |
| vienna | 3 | 1.e4 e5 2.Nc3 Nf6 3.Bc4 Nc6 4.d3 Bb4 | 730 | 8 | 8 | 0 |
| vienna | 3 | 1.e4 e5 2.Nc3 Nf6 3.Bc4 Nc6 4.d3 Bc5 | 559 | 9 | 8 | 0 |
| vienna | 3 | 1.e4 e5 2.Nc3 Nf6 3.Bc4 Nc6 4.d3 Be7 | 112 | 8 | 8 | 0 |
| vienna | 3 | 1.e4 e5 2.Nc3 Nf6 3.Bc4 Nxe4 4.Qh5 Nd6 | 467 | 8 | 8 | 0 |
| vienna | 3 | 1.e4 e5 2.Nc3 Nf6 3.Bc4 Bc5 4.d3 c6 | 229 | 8 | 8 | 0 |
| vienna | 3 | 1.e4 e5 2.Nc3 Nf6 3.Bc4 Bc5 4.d3 d6 | 215 | 8 | 8 | 0 |
| vienna | 3 | 1.e4 e5 2.Nc3 Nf6 3.Bc4 Bc5 4.d3 Nc6 | 119 | 9 | 8 | 0 |
| vienna | 3 | 1.e4 e5 2.Nc3 Nf6 3.Bc4 Bc5 4.d3 O-O | 84 | 8 | 8 | 0 |
| vienna | 3 | 1.e4 e5 2.Nc3 Nf6 3.Bc4 Bc5 4.d3 h6 | 27 | 8 | 8 | 0 |
| vienna | 3 | 1.e4 e5 2.Nc3 Nf6 3.Bc4 Bb4 4.Nge2 Nxe4 | 0 | 8 | 8 | 0 |
| vienna | 3 | 1.e4 e5 2.Nc3 Nf6 3.Bc4 c6 4.d4 exd4 | 0 | 8 | 8 | 0 |
| vienna | 3 | 1.e4 e5 2.Nc3 Nc6 3.g3 Bc5 4.Bg2 d6 | 136 | 8 | 8 | 0 |
| vienna | 3 | 1.e4 e5 2.Nc3 Nc6 3.g3 Bc5 4.Bg2 a6 | 112 | 8 | 8 | 0 |
| vienna | 3 | 1.e4 e5 2.Nc3 Nc6 3.g3 Bc5 4.Bg2 Nf6 | 41 | 8 | 5 | 1 (repeat 1) |
| vienna | 3 | 1.e4 e5 2.Nc3 Nc6 3.g3 Bc5 4.Bg2 h5 | 31 | 8 | 8 | 0 |
| vienna | 3 | 1.e4 e5 2.Nc3 Nc6 3.g3 Bc5 4.Bg2 Nge7 | 23 | 8 | 8 | 0 |
| vienna | 3 | 1.e4 e5 2.Nc3 Nc6 3.g3 Nf6 4.Bg2 Bc5 | 368 | 8 | 5 | 1 (repeat 1) |
| vienna | 3 | 1.e4 e5 2.Nc3 Nc6 3.g3 g6 4.Bg2 Bg7 | 83 | 8 | 8 | 0 |
| vienna | 3 | 1.e4 e5 2.Nc3 Nc6 3.g3 h5 4.Nf3 Bc5 | 0 | 8 | 8 | 0 |
| vienna | 3 | 1.e4 e5 2.Nc3 Bc5 3.Nf3 d6 4.d4 exd4 | 0 | 8 | 8 | 0 |
| vienna | 3 | 1.e4 e5 2.Nc3 Bc5 3.Nf3 Nc6 4.Nxe5 Nxe5 | 0 | 8 | 8 | 0 |
| kings-indian | 1 | 1.d4 Nf6 2.c4 g6 3.Nc3 | 125218 | 8 | 8 | 0 |
| kings-indian | 1 | 1.d4 Nf6 2.c4 g6 3.g3 | 13620 | 8 | 8 | 0 |
| kings-indian | 1 | 1.d4 Nf6 2.c4 g6 3.Nf3 | 12305 | 8 | 8 | 0 |
| kings-indian | 1 | 1.d4 Nf6 2.c4 g6 3.f3 | 4395 | 8 | 8 | 0 |
| kings-indian | 2 | 1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.e4 | 75918 | 8 | 8 | 0 |
| kings-indian | 2 | 1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.Nf3 | 4418 | 8 | 8 | 0 |
| kings-indian | 2 | 1.d4 Nf6 2.c4 g6 3.g3 c6 4.Nf3 | 0 | 8 | 8 | 0 |
| kings-indian | 2 | 1.d4 Nf6 2.c4 g6 3.Nf3 c6 4.Bf4 | 0 | 8 | 8 | 0 |
| kings-indian | 2 | 1.d4 Nf6 2.c4 g6 3.f3 d5 4.cxd5 | 0 | 8 | 8 | 0 |
| kings-indian | 3 | 1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.e4 d6 5.Nf3 | 29780 | 8 | 8 | 0 |
| kings-indian | 3 | 1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.e4 d6 5.Be2 | 17638 | 8 | 8 | 0 |
| kings-indian | 3 | 1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.e4 d6 5.f3 | 14618 | 8 | 8 | 0 |
| kings-indian | 3 | 1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.e4 d6 5.h3 | 6545 | 8 | 8 | 0 |
| kings-indian | 3 | 1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.e4 d6 5.f4 | 4030 | 8 | 8 | 0 |
| kings-indian | 3 | 1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.e4 d6 5.Bd3 | 2590 | 8 | 8 | 0 |
| kings-indian | 3 | 1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.e4 d6 5.Nge2 | 1804 | 8 | 8 | 0 |
| kings-indian | 3 | 1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.Nf3 d5 5.Qb3 | 5562 | 8 | 8 | 0 |
| kings-indian | 3 | 1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.Nf3 d5 5.cxd5 | 5182 | 8 | 8 | 0 |
| kings-indian | 3 | 1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.Nf3 d5 5.Bg5 | 3903 | 8 | 8 | 0 |
| kings-indian | 3 | 1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.Nf3 d5 5.e3 | 2095 | 8 | 8 | 0 |
| kings-indian | 3 | 1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.Nf3 d5 5.Bf4 | 1806 | 8 | 8 | 0 |
| kings-indian | 3 | 1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.Nf3 d5 5.h4 | 777 | 8 | 8 | 0 |
| kings-indian | 3 | 1.d4 Nf6 2.c4 g6 3.g3 c6 4.Nf3 d5 5.cxd5 | 0 | 8 | 8 | 0 |
| kings-indian | 3 | 1.d4 Nf6 2.c4 g6 3.Nf3 c6 4.Bf4 Nh5 5.Bg5 | 0 | 8 | 8 | 0 |
| kings-indian | 3 | 1.d4 Nf6 2.c4 g6 3.f3 d5 4.cxd5 Nxd5 5.e4 | 0 | 8 | 8 | 0 |
| caro-kann | 1 | 1.e4 c6 2.d4 | 89940 | 8 | 4 | 58 (not-in-snapshot 58) |
| caro-kann | 1 | 1.e4 c6 2.Nc3 | 8182 | 8 | 1 | 26 (not-in-snapshot 26) |
| caro-kann | 1 | 1.e4 c6 2.Nf3 | 5598 | 8 | 1 | 12 (not-in-snapshot 12) |
| caro-kann | 1 | 1.e4 c6 2.c4 | 4408 | 8 | 8 | 0 |
| caro-kann | 1 | 1.e4 c6 2.d3 | 2710 | 8 | 8 | 0 |
| caro-kann | 2 | 1.e4 c6 2.d4 d5 3.e5 | 34936 | 8 | 4 | 13 (not-in-snapshot 13) |
| caro-kann | 2 | 1.e4 c6 2.d4 d5 3.Nc3 | 20890 | 8 | 5 | 15 (not-in-snapshot 15) |
| caro-kann | 2 | 1.e4 c6 2.d4 d5 3.exd5 | 17742 | 8 | 4 | 15 (not-in-snapshot 15) |
| caro-kann | 2 | 1.e4 c6 2.d4 d5 3.Nd2 | 11940 | 8 | 5 | 15 (not-in-snapshot 15) |
| caro-kann | 2 | 1.e4 c6 2.d4 d5 3.f3 | 2639 | 8 | 8 | 0 |
| caro-kann | 2 | 1.e4 c6 2.Nc3 d5 3.Nf3 | 6574 | 8 | 3 | 9 (not-in-snapshot 9) |
| caro-kann | 2 | 1.e4 c6 2.Nc3 d5 3.d4 | 766 | 8 | 5 | 15 (not-in-snapshot 15) |
| caro-kann | 2 | 1.e4 c6 2.Nc3 d5 3.Qf3 | 373 | 3 | 3 | 1 (not-in-snapshot 1) |
| caro-kann | 2 | 1.e4 c6 2.Nc3 d5 3.Qe2 | 222 | 1 | 1 | 1 (not-in-snapshot 1) |
| caro-kann | 2 | 1.e4 c6 2.Nf3 d5 3.Nc3 | 3021 | 8 | 3 | 9 (not-in-snapshot 9) |
| caro-kann | 2 | 1.e4 c6 2.Nf3 d5 3.d3 | 1624 | 8 | 8 | 0 |
| caro-kann | 2 | 1.e4 c6 2.Nf3 d5 3.exd5 | 719 | 8 | 2 | 2 (not-in-snapshot 2) |
| caro-kann | 2 | 1.e4 c6 2.Nf3 d5 3.e5 | 160 | 1 | 1 | 1 (not-in-snapshot 1) |
| caro-kann | 2 | 1.e4 c6 2.c4 d5 3.exd5 | 0 | 8 | 8 | 0 |
| caro-kann | 2 | 1.e4 c6 2.d3 d5 3.Nf3 | 0 | 8 | 8 | 0 |
| caro-kann | 3 | 1.e4 c6 2.d4 d5 3.e5 Bf5 4.Nf3 | 13414 | 8 | 6 | 7 (not-in-snapshot 7) |
| caro-kann | 3 | 1.e4 c6 2.d4 d5 3.e5 Bf5 4.h4 | 5405 | 8 | 4 | 5 (not-in-snapshot 5) |
| caro-kann | 3 | 1.e4 c6 2.d4 d5 3.e5 Bf5 4.Nc3 | 2715 | 8 | 8 | 0 |
| caro-kann | 3 | 1.e4 c6 2.d4 d5 3.e5 Bf5 4.Nd2 | 2081 | 8 | 4 | 1 (not-in-snapshot 1) |
| caro-kann | 3 | 1.e4 c6 2.d4 d5 3.e5 Bf5 4.Be3 | 909 | 8 | 8 | 0 |
| caro-kann | 3 | 1.e4 c6 2.d4 d5 3.e5 Bf5 4.c4 | 791 | 8 | 8 | 0 |
| caro-kann | 3 | 1.e4 c6 2.d4 d5 3.Nc3 dxe4 4.Nxe4 | 20322 | 8 | 5 | 15 (not-in-snapshot 15) |
| caro-kann | 3 | 1.e4 c6 2.d4 d5 3.exd5 cxd5 4.c4 | 10023 | 8 | 7 | 2 (not-in-snapshot 2) |
| caro-kann | 3 | 1.e4 c6 2.d4 d5 3.exd5 cxd5 4.Bd3 | 6429 | 8 | 4 | 13 (not-in-snapshot 13) |
| caro-kann | 3 | 1.e4 c6 2.d4 d5 3.exd5 cxd5 4.Nf3 | 674 | 8 | 8 | 0 |
| caro-kann | 3 | 1.e4 c6 2.d4 d5 3.exd5 cxd5 4.c3 | 426 | 8 | 8 | 0 |
| caro-kann | 3 | 1.e4 c6 2.d4 d5 3.Nd2 dxe4 4.Nxe4 | 11242 | 8 | 5 | 15 (not-in-snapshot 15) |
| caro-kann | 3 | 1.e4 c6 2.d4 d5 3.f3 Qb6 4.Nc3 | 0 | 8 | 8 | 0 |
| caro-kann | 3 | 1.e4 c6 2.Nc3 d5 3.Nf3 Bg4 4.h3 | 4858 | 8 | 5 | 6 (not-in-snapshot 6) |
| caro-kann | 3 | 1.e4 c6 2.Nc3 d5 3.Nf3 Bg4 4.Be2 | 270 | 3 | 3 | 3 (not-in-snapshot 3) |
| caro-kann | 3 | 1.e4 c6 2.Nc3 d5 3.Nf3 Bg4 4.d4 | 211 | 8 | 8 | 0 |
| caro-kann | 3 | 1.e4 c6 2.Nc3 d5 3.Qf3 dxe4 4.Nxe4 | 203 | 3 | 3 | 1 (not-in-snapshot 1) |
| caro-kann | 3 | 1.e4 c6 2.Nf3 d5 3.d3 dxe4 4.dxe4 | 723 | 8 | 8 | 0 |
| caro-kann | 3 | 1.e4 c6 2.Nf3 d5 3.exd5 cxd5 4.Ne5 | 570 | 8 | 3 | 1 (not-in-snapshot 1) |
| caro-kann | 3 | 1.e4 c6 2.Nf3 d5 3.exd5 cxd5 4.d4 | 109 | 8 | 8 | 0 |
| caro-kann | 3 | 1.e4 c6 2.Nf3 d5 3.exd5 cxd5 4.c4 | 21 | 2 | 2 | 1 (not-in-snapshot 1) |
| caro-kann | 3 | 1.e4 c6 2.c4 d5 3.exd5 cxd5 4.cxd5 | 0 | 8 | 8 | 0 |

### Where a drill can still end before 8 of your moves

Drill walker rules: you play any accepted move; each opponent reply is one the walker may draw (eligibleReplies).

| Opening | Max from root | Line where the drill line ends (book moves, then engine moves) | Ply | Your moves | Games of last move | End reason |
|---|---|---|---|---|---|---|
| vienna | 9 | (none) | | | | |
| kings-indian | 8 | (none) | | | | |
| caro-kann | 8 | 1.e4 c6 2.d4 d5 3.Nc3 dxe4 4.Nxe4 Bf5 5.Ng3 Bg6 6.Nf3 Nf6 7.h4 Nh5 8.Ne2 Nf6 9.Ng3 | 17 | 7 | 0 | repeat |
| caro-kann | 8 | 1.e4 c6 2.d4 d5 3.Nd2 dxe4 4.Nxe4 Bf5 5.Ng3 Bg6 6.Nf3 Nf6 7.h4 Nh5 8.Ne2 Nf6 9.Ng3 | 17 | 7 | 0 | repeat |
| caro-kann | 8 | 1.e4 c6 2.Nc3 d5 3.d4 dxe4 4.Nxe4 Bf5 5.Ng3 Bg6 6.Nf3 Nf6 7.h4 Nh5 8.Ne2 Nf6 9.Ng3 | 17 | 7 | 0 | repeat |
<!-- audit:end -->
