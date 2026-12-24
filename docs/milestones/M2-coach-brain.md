# M2 brief: the coach brain (from the owner, 2026-12-24)
Goal: after every move I understand WHY, in plain English, and I learn the long-term ideas of the opening I am playing, not just whether Stockfish likes the move.

## 1. Arrow-key navigation (small, do first)
Left/Right step one move back/forward through the game like chess.com; Home/End jump to the start/latest position. While viewing an earlier position the board is read-only with a clear "back to latest" affordance; the feedback panel shows the feedback for the move being viewed. Keys do not fire while a text field is focused. Playwright test covers it.

## 2. Explanation quality
- No more boilerplate such as "judged by engine evaluation only. This is the engine's top move." Every move gets a short plain-English reason: what the move DOES (develops X, takes the centre, attacks Y, defends Z, castles, opens a file, creates a threat) built from facts the program has checked on the board, plus the verdict badge.
- Layout of every feedback card: (a) badge + move; (b) one sentence reason in plain language; (c) an "Idea" line when the opening-ideas layer has something to say (section 3); (d) at most one better alternative with a short (max 3 moves) line when the move was inaccurate or worse; (e) a collapsed "engine details" section holding any long engine line.
- Plain language: short sentences, no unexplained jargon (gloss terms like fianchetto, outpost, pawn storm the first time via a small glossary/tooltip).
- Honest uncertainty: when nothing definite is known, say less rather than invent. Never fabricate.
- Keep the current mistake/blunder detection quality (owner says it works well). No regression in the existing acceptance tests.

## 3. Opening ideas layer (the main value)
Teach the strategic plans of each opening and flag moves that go with or against them, separately from the engine verdict (a move can be a fine engine move and still be off-plan, or a plan move that is inaccurate).
- Data, not code: a versioned ideas format (e.g. `data/ideas/<opening>.json`). Each idea has: id; the opening/variation it applies to; a position condition (detector over the board: castling sides, pawn structure, which pieces are where, which break is available); plain-English statement of the plan ("Black usually pushes the g- and h-pawns to attack White's castled king"); typical on-plan moves/patterns (pawn breaks like ...f5/...g5, piece placements, trades); typical off-plan/anti-ideas; and at least one SOURCE (URL + short paraphrase or quote of what it supports). Ideas without a source are rejected by a test.
- Moves get an extra tag: On plan / Neutral / Against the plan, with a one-line explanation using the idea text ("Fine move, but in this King's Indian structure Black normally plays ...f5 to start a kingside attack; ...a5 is slow here.").
- An "Ideas in this position" panel (before you move) shows the 1 to 3 main plans for both sides in plain English.
- Detectors are plain code with unit tests on real positions; an engine sanity check ensures the plan's recommended moves are not engine blunders in the test positions.
- Scope for this milestone: the Vienna Game / Vienna Gambit (both colours; the owner's repertoire) and the King's Indian Defence (the owner's example) at depth, e.g. at least 6 well-sourced ideas each, plus the common typical structures that arise. Designed so more openings are data-only additions later.
- Sources must be ones the agent actually fetched and read (Wikipedia, Lichess, Chess.com articles, public opening resources). The independent reviewer spot-checks citations against the source text. The UI shows a "Source" link for each idea so the owner can verify. Where sources disagree, prefer the more cautious statement.

## 4. More book / theory data
- Import the full Lichess chess-openings dataset (all ECO volumes) for opening names.
- Go deeper than the current short Vienna lines: investigate the Lichess opening explorer (masters and/or lichess games) for move frequency and typical continuations. If the explorer needs an API token, STOP that part and record exactly what is needed under "Needs owner" (a free read-only Lichess token), then continue with everything else.
- When the player leaves book, say what the main theory move was and how common it is, e.g. "Theory continues 5.Nf3 (played in 61% of master games); you played 5.d4." Do not call a deviation a mistake unless the engine says so.
- "Out of book" should happen later in real lines. Measure book depth on sample games and record it.

## 5. Hardening (cheap, do alongside)
- Deterministic analysis: label flips near thresholds come from time-limited search; use depth/nodes-based analysis (with a time cap) so repeat runs agree; add a stability test.
- Remove unused `src/engine/fixtures/promotion.txt` and `e2e/probe.spec.ts` (humans or runner-approved deletion only; the lead does deletions).
- `?testBot` test mode must not ship in production builds. Engine errors must clear and retry rather than stick until New game. Add the GPL notice with source link in the app footer.

## Acceptance (the TPM refines into tests; evidence must be recorded)
- Arrow-key e2e passes.
- Golden-explanation tests: for a fixed set of positions/moves (Vienna lines and KID lines incl. opposite-side castling), the explanation text contains the expected facts/ideas and does NOT contain the banned boilerplate; every sentence maps to a detector result, a cited idea, or engine data.
- Ideas data validated by tests: every idea has a source, a position condition with a passing positive and negative example, and on-plan moves that pass the engine sanity check.
- A KID game (castled kingside by White with queenside play, Black pushing ...f5/...g5) shows the pawn-storm idea; moving against it shows the "against the plan" note; a Vienna Gambit line shows its attacking idea.
- Book depth on the sample Vienna and KID lines increases measurably versus the MVP baseline (record before and after numbers).
- Screenshots of: arrow navigation, a plan-aligned move, an against-the-plan move, the Ideas panel, a book deviation with theory frequency.
- scripts/verify.sh green, CI green, independent review on every task (Opus for the ideas-layer and explanation tasks), citations spot-checked by the reviewer.

## Out of scope
Human-like (Maia-style) bot, Chess.com game import, spaced repetition, hosting.
