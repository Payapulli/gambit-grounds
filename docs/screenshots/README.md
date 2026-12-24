# Screenshots

Captured by `e2e/acceptance.spec.ts` (`npm run test:e2e`) from the running app; regenerated on every run.

- `main-screen.png`: the board at the start of a new game, with the move list, ELO slider and feedback panel.
- `feedback-book.png`: after 1.e4 e5 2.Nc3 Nf6 3.f4 the panel shows a "Book" label (Vienna Gambit line from the opening book data).
- `feedback-good.png`: 1.e4 e5 2.Nf3 labelled "Good" (the engine's top move).
- `feedback-inaccuracy.png`: 1.e4 e5 2.Qh5 labelled "Inaccuracy", with the engine's preferred move and line.
- `feedback-mistake.png`: 1.d4 d5 2.c4 Nf6 3.f3 labelled "Mistake", with the engine's preferred move and line.
- `feedback-blunder.png`: 1.e4 e5 2.Qh5 Nc6 3.Qxe5+?? labelled "Blunder", explaining the queen can be captured (Nxe5).
