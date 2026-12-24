# Book depth: MVP baseline vs the explorer snapshot (T-214)

Command: `npm run explorer:depth` (runs `src/openings/depth.test.ts`; 4 tests pass). Depth = plies of a sample line that stay "in book". Baseline = the MVP short opening book; now = the Lichess masters explorer snapshot (T-205).

| Tree | Sample line | Baseline (plies) | Now (plies) |
| --- | --- | --- | --- |
| Vienna | 3.Nf3 Nc6 4.d4 main line to 9...O-O | 4 | 18 |
| Vienna | 3.Nf3 Nc6 4.d4 with 8...O-O | 4 | 18 |
| Vienna | 3.Bc4 Nc6 4.d3 Na5 | 7 | 8 |
| Vienna | 3.Nf3 Nc6 4.Bb5 Bb4 | 4 | 12 |
| Vienna | 3.Nf3 Nc6 4.Bb5 Nd4 | 4 | 8 |
| Vienna | 3.g3 | 5 | 5 |
| KID | Classical main line to 8.d5 Ne7 | 0 | 16 |
| KID | Classical 7.Be3 Ng4 8.Bg5 f6 | 0 | 16 |
| KID | Saemisch 5.f3 O-O 6.Be3 c5 | 0 | 12 |
| KID | 5.Nf3 O-O 6.h3 e5 7.d5 | 0 | 13 |
| KID | 5.Be2 O-O 6.Bg5 | 0 | 11 |
| Gruenfeld branch | 4.Nc3 d5 | 0 | 6 |

Medians (plies): overall 2 -> 12; Vienna 4 -> 10; KID 0 -> 12.5.

Acceptance check (M2 section "Acceptance": depth increases measurably): met. The main lines of both trees go at least 12 plies deep (asserted by the test "goes at least 12 plies deep in the main lines of both trees"). Only the Vienna 3.g3 line is unchanged (5 plies).
