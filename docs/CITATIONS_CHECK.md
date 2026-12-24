# Citation check (T-214)

Command: `npm run check:citations` (runs `scripts/check-citations.ts`; re-fetches each cited URL from `data/ideas/*.json` and verifies the quote appears verbatim).

Result: `check-citations: 60 quote(s), 60 PASS, 0 FAIL`.

Covered: `data/ideas/kings-indian.json` and `data/ideas/vienna.json` (ideas and line notes). All sources are Wikipedia revision permalinks (`oldid=`), CC BY-SA 4.0.

Each line of the run has the form `PASS <file> <path-to-source> <url> "<quote>"`. For example:

```
PASS data/ideas/vienna.json ideas[6].sources[0]  https://en.wikipedia.org/w/index.php?title=Vienna_Game&oldid=1391574984  "With 2...Nc6 3.f4, White sacrifices a pawn to gain control of the center, with a similar idea to the King's Gambit."
PASS data/ideas/kings-indian.json ideas[8].sources[2]  https://en.wikipedia.org/w/index.php?title=King%27s_Indian_Defence&oldid=1386910853  "6...e5? 7.dxe5 dxe5 8.Qxd8 Rxd8 9.Nd5 Nxd5"
```

The independent reviewer spot-checks a sample of citations separately.
