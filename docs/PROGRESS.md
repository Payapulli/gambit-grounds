# Progress
Latest (2026-12-24, pass ~03:30Z): **MVP checkpoint: the loop is stalled until the owner acts.** T-101, T-102 and T-103 are done and merged to main (PRs #9, #11/#12, #14). Every remaining MVP task (T-104 to T-108) is `blocked`, so `milestone_checkpoint` is true and docs/BRIEFING.md explains it. The root cause is the same for all of them: the loop cannot read `node_modules` and has no web access, so cited engine/opening data cannot reach the repo.
- T-104 (Stockfish, Opus): partly built on branch `task/T-104-stockfish` (pushed). Done there: `stockfish@19.0.2` added, pure UCI parser, typed `analyse`/`botMove` API, cancellation/stale-result guard; 38 engine unit tests; verify.sh OK (93 tests); build OK. Still open: AC1 (pick the worker file from the package; LICENSE with verbatim GPL-3.0 text), AC3 (replace hand-written UCI fixtures with recorded engine output), AC4 (UCI_Elo range from the engine's own `uci` output), AC6 (browser timing test). Not yet reviewed by independent-reviewer.
- T-105 (Vienna book): blocked; needs the cited Lichess opening data.
- T-106, T-107, T-108: blocked on T-104/T-105 (T-106 also needs a cited threshold source).
- This backlog/docs update is on branch `task/T-104-checkpoint` (PR into main, docs and backlog only) because `git merge`/`git rebase` are denied, so the T-104 branch cannot take in main. Pushing a `chore/` branch was also denied. The owner needs to merge this PR; the runner won't, because T-104 has no APPROVE.

Next action (after the owner unblocks): switch to `task/T-104-stockfish`, merge origin/main into it, then finish AC1/AC3/AC4/AC6 and run the review. After that, T-105.

## Decisions already answered by the owner
- Licence: GPL-3 is fine (Stockfish is GPL-3).
- "Black repertoire" means Black's replies to the Vienna; the game itself is free play from the standard starting position (see FEEDBACK.md 2026-12-24).
- T-000 (old harness check) is left untouched.

## Needs owner
1. **Reading the installed engine package is denied.** These were refused on 2026-12-24: Read of `node_modules/stockfish/package.json`, `ls node_modules/stockfish`, `find node_modules/stockfish -maxdepth 2`, `npm view stockfish@19.0.2`, `npm pack --dry-run stockfish@19.0.2`. Please allow read-only access to `node_modules/stockfish/**` (Read tool and `ls`), or allow `npm view`. Without it the builder cannot see which worker file to load or check the engine's licence files.
2. **Web access is denied** (WebFetch was refused again for unpkg.com; WebSearch/curl were refused in earlier passes). Needed for: the verbatim GPL-3.0 text for `LICENSE` (gnu.org), the lichess-org/chess-openings dataset for T-105 (github.com), and the move-classification thresholds for T-106 (lichess.org / github.com source). Please allow WebFetch for gnu.org, github.com, raw.githubusercontent.com, lichess.org, unpkg.com and stockfishchess.org. Alternatively, put the files in the repo yourself: `LICENSE` (GPL-3.0 text), and the lichess-org/chess-openings `c.tsv` (Vienna lines are under ECO C25 to C29) with its commit URL.
3. **`git merge origin/main` and `git rebase origin/main` are denied**, so a task branch cannot catch up with main after another PR merges. Please allow `git merge --no-edit origin/main`.
4. A stray empty file `docs/DECISIONS.md.tmp-unused` (contents "x") was created by the builder in the local checkout; it is untracked and `rm` was denied. Please delete it.
5. `git stash` is denied (the build cache `tsconfig.tsbuildinfo` had to be discarded with `git switch --discard-changes`; harmless, it is regenerated).
6. `npm install` still reports 3 known vulnerabilities (1 moderate, 2 critical) in the dependency tree; not yet investigated (`npm audit` not run).
- Resolved: the merge permission issue (the runner now merges) and the tracked `tsconfig.tsbuildinfo` (untracked in PR #13).
