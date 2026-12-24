# Screenshots

Captured by `e2e/acceptance.spec.ts` (`npm run test:e2e`) from the running app; regenerated on every run.

- `main-screen.png`: the board at the start of a new game, with the move list, ELO slider and feedback panel.
- `feedback-book.png`: after 1.e4 e5 2.Nc3 Nf6 3.f4 the panel shows a "Book" label (Vienna Gambit line from the opening book data).
- `feedback-good.png`: 1.e4 e5 2.Nf3 labelled "Good" (the engine's top move).
- `feedback-inaccuracy.png`: 1.e4 e5 2.Qh5 labelled "Inaccuracy", with the engine's preferred move and line.
- `feedback-mistake.png`: 1.d4 d5 2.c4 Nf6 3.f3 labelled "Mistake", with the engine's preferred move and line.
- `feedback-blunder.png`: 1.e4 e5 2.Qh5 Nc6 3.Qxe5+?? labelled "Blunder", explaining the queen can be captured (Nxe5).

## M2 (captured by `e2e/m2-acceptance.spec.ts`, also by the earlier M2 specs)

- `m2-arrow-navigation.png`: viewing the start position with the Left arrow while the bot's reply (1...e5) has arrived; the "viewing earlier" bar and "back to latest" button show, and the view did not move.
- `m2-plan-aligned.png`: a plan-aligned move. The Idea line reads "On plan: ..." with the cited plan text (King's Indian Mar del Plata ...Nd7 in the M2 spec; Averbakh 6...c5 in `plan-tag.spec.ts`, which writes the same file).
- `m2-against-the-plan.png`: King's Indian Averbakh 1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.e4 d6 5.Be2 O-O 6.Bg5 e5?: the Idea line reads "Against the plan: ..." with the cited note (shown only because the move is outside the engine's top 3 and more than 30 cp worse).
- `m2-ideas-panel.png`: the "Ideas in this position" panel after 1.e4 e5 2.Nc3 Nf6, with 1 to 3 plans, source links and licence.
- `m2-line-note.png`: the "Line note" strip after 1.e4 e5 (the idea behind 2.Nc3), with source link and CC BY-SA attribution.
- `m2-book-deviation.png`: 1.e4 e5 2.Nc3 Nf6 3.h4: "Theory continues g3 (played in 34.6% of Lichess masters games); you played h4."
- `m2-feedback-card.png`: the v2 feedback card (badge and move, one reason, alternative, collapsed engine details).
