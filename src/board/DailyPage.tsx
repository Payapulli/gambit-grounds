/**
 * Daily Lines (T-406): today's session and the drill on the existing board.
 * It is the home screen (`#/daily`, also `/?daily`). T-604 redesign, three
 * screens like a daily puzzle: a START screen (your overall rating, the
 * streak, today's openings with their status, one Start / Continue button;
 * never the line), a focused DRILL screen (the board, one prompt, a strip of
 * dots for your moves, Exit; after the last move the result card with Next)
 * and a FINISH screen once every opening is done (rating change, what to
 * review, "Come back tomorrow for new lines"); reopening the page the same day
 * shows the finish screen (no practise again, T-602).
 *
 * The drill shows no free analysis tools: no engine arrows, no top lines and
 * no Explore tab (M4 section 2). The eval bar (T-608, owner request) shows only
 * the evaluation of the position on the board, never a best move. The other
 * engine output is the feedback card of a move after it has been judged.
 * Opponent moves come from the drill walker (src/repertoire/drill.ts), never
 * from the Stockfish bot; the engine is used only to judge your moves
 * (src/coach/drillFeedback.ts). A pawn reaching the last rank is promoted to
 * a queen (no picker: opening lines end long before that).
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { EvalBar } from './EvalBarView'
import { Game, type Color, type Square } from '../chess/game'
import { buildPanel, VERDICT_TAG } from '../coach/drillPanel'
import { DrillFeedback, type DrillCardDetail } from '../coach/drillFeedback'
import { parseTestDate } from '../coach/testMode'
import { createBrowserEngine } from '../engine/browser'
import { LocalStorageProgressStore } from '../progress/localStorage'
import type { AttemptResult, DailySession } from '../progress/types'
import { getOrCreateDailySession, systemClock, type Clock } from '../repertoire/dailySession'
import { DrillController, type DrillMoveResult } from '../repertoire/drill'
import { hasProgress, nextOpeningId, progressDots, sessionProgress, type OpeningProgress } from '../repertoire/dailyView'
import { reviewOpenings, signedRatingChange } from '../repertoire/review'
import { displayRating, localDateString } from '../repertoire/strength'
import { displayStreakAt, recordCompletion } from '../repertoire/streak'
import { treeForPlan } from '../repertoire/unusualDrill'
import { loadRepertoireEngine, loadRepertoireTrees } from '../repertoire/trees'
import type { LineTree, RepertoireEngineRecord } from '../repertoire/types'
import { ActionGuard, drillMoveOp } from './actionGuard'
import { Board } from './Board'
import { BookEndNote } from './BookEndNote'
import { buildMoveRows } from './moveList'
import { RESULT_META } from './resultMeta'
import { ReviewScreen } from './ReviewScreen'
import { StorageNotices } from './StorageNotices'
import { kingSquare, parsePlacement } from './view'
import './board.css'
import './drill.css'

type Drill = DrillController<DrillCardDetail>

const colourWord = (c: 'white' | 'black') => (c === 'white' ? 'White' : 'Black')

function signed(n: number): string {
  return n > 0 ? `+${n}` : `${n}`
}

/** Creates the day's drill of `tree` (resumed or restored from the saved moves) with its judge; disposes the judge on failure. */
function makeDrill(tree: LineTree, store: LocalStorageProgressStore, clock: Clock, engine: Pick<RepertoireEngineRecord, 'positions'> | undefined, practice = false) {
  const judge = new DrillFeedback({ createEngine: () => createBrowserEngine() })
  try {
    // An unusual-reply line (T-662) is drilled on a copy of the tree with the branch grafted in.
    const plan = store.getSession()?.plans[tree.opening.id]
    const prepared = plan ? treeForPlan(tree, plan) : { tree, branch: null }
    const drill: Drill = DrillController.begin(tree.opening.id, { store, tree: prepared.tree, judge, clock, engine, unusual: prepared.branch, practice })
    return { drill, judge, tree }
  } catch (e) {
    judge.dispose()
    throw e
  }
}

export function DailyPage() {
  const clock: Clock = useMemo(() => {
    const fixed = typeof window === 'undefined' ? null : parseTestDate(window.location.search)
    return fixed ? () => fixed : systemClock
  }, [])
  const [store] = useState(() => new LocalStorageProgressStore())
  const [trees, setTrees] = useState<LineTree[] | null>(null)
  const [session, setSession] = useState<DailySession | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [active, setActive] = useState<{ drill: Drill; judge: DrillFeedback; tree: LineTree } | null>(null)
  const [reviewing, setReviewing] = useState(false)
  /** A failed start or drill move, shown with a Retry button (T-416). */
  const [guard] = useState(() => new ActionGuard())
  useSyncExternalStore(
    (cb) => guard.subscribe(cb),
    () => guard.getVersion(),
  )
  /** Recorded engine data per opening id (null when absent). */
  const engines = useRef<Map<string, Pick<RepertoireEngineRecord, 'positions'> | null>>(new Map())

  useEffect(() => {
    let live = true
    loadRepertoireTrees()
      .then(async (t) => {
        // Recorded engine data for the other playable moves after a miss (T-601); a missing file only drops the engine part.
        const records = await Promise.all(t.map((x) => loadRepertoireEngine(x.opening.id).catch(() => null)))
        return { t, records }
      })
      .then(({ t, records }) => {
        if (!live) return
        engines.current = new Map(t.map((x, i) => [x.opening.id, records[i]]))
        setTrees(t)
        if (t.length === 0) return
        const s = getOrCreateDailySession(store, t, clock)
        setSession(s)
        // A drill left half-way is resumed on the same board (T-602); Next then goes on with the rest of today's openings.
        const resumeId = s.openings.find((id) => !s.completedOpenings.includes(id) && (s.drillProgress?.[id]?.moves.length ?? 0) > 0)
        const resumeTree = t.find((x) => x.opening.id === resumeId)
        if (resumeId && resumeTree) {
          try {
            setActive(makeDrill(resumeTree, store, clock, engines.current.get(resumeId) ?? undefined))
          } catch {
            /* the list is shown; Start retries the resume with its own error handling */
          }
        }
      })
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      live = false
    }
  }, [store, clock])

  // Back from a drill (Exit, or Next after the last opening): the screen's heading takes focus.
  const wasActive = useRef(false)
  useEffect(() => {
    if (wasActive.current && !active) document.getElementById('daily-heading')?.focus()
    wasActive.current = active !== null
  }, [active])

  // Leaving the page releases the drill's engine.
  useEffect(
    () => () => {
      active?.drill.dispose()
      active?.judge.dispose()
    },
    [active],
  )

  /** Starts (or resumes) a drill; a failure is shown with Retry instead of escaping the click handler. */
  const start = (tree: LineTree) => {
    void guard.run(`${tree.opening.name} could not start`, () => setActive(makeDrill(tree, store, clock, engines.current.get(tree.opening.id) ?? undefined)))
  }
  /** Replay (T-653): the day's line again as practice. It writes nothing, so it never touches a rating, schedule or streak. */
  const [practiceRun, setPracticeRun] = useState(0)
  const replay = (tree: LineTree) => {
    void guard.run(`${tree.opening.name} could not start`, () => {
      setPracticeRun((n) => n + 1)
      setActive(makeDrill(tree, store, clock, engines.current.get(tree.opening.id) ?? undefined, true))
    })
  }
  /** Plays your drill move; a failure is shown with Retry (the controller rolls the move back). */
  const playMove = (drill: Drill, uci: string) => {
    void guard.run('Your move could not be checked', drillMoveOp(drill, uci))
  }

  /** Exit: back to the start screen; your moves are already saved, so Continue picks up where you were. */
  const leave = () => {
    guard.dismiss()
    setActive(null) // the effect cleanup disposes the drill and its engine
    setSession(store.getSession())
  }

  /** A drill ended: the result card stays up until Next; the streak counts the day when this was the last opening. */
  const drillEnded = (sessionCompleted: boolean) => {
    if (sessionCompleted) store.setStreak(recordCompletion(store.getStreak(), localDateString(clock())))
  }

  /** Next on the result card: the next opening of today (in order), or the finish screen after the last one. */
  const next = () => {
    const s = store.getSession()
    const id = s ? nextOpeningId(s) : undefined
    const tree = trees?.find((t) => t.opening.id === id)
    if (tree) {
      start(tree)
      return
    }
    leave()
  }

  /** Start / Continue: opens the first opening of today that is not done; there is no way to re-roll a line (T-602). */
  const run = () => {
    const id = nextOpeningId(session!)
    const tree = trees?.find((t) => t.opening.id === id)
    if (tree) {
      setReviewing(false)
      start(tree)
    }
  }

  const failure = guard.failure
  const notices = (
    <>
      <StorageNotices
        store={store}
        onReset={() => {
          if (trees && trees.length > 0) setSession(getOrCreateDailySession(store, trees, clock))
        }}
      />
      {failure && (
        <div className="storage-notice" role="alert" data-testid="daily-action-error">
          <p>
            {failure.label}: {failure.message}
          </p>
          <button type="button" data-testid="daily-retry" onClick={() => void guard.retry()}>
            Retry
          </button>
        </div>
      )}
    </>
  )
  if (error) return <p role="alert" data-testid="daily-error">Daily Lines could not load: {error}</p>
  if (trees && trees.length === 0) {
    return (
      <>
        {notices}
        <p data-testid="daily-empty">No openings are in the repertoire yet, so there are no Daily Lines to practise.</p>
      </>
    )
  }
  if (!trees || !session) return <>{notices}<p data-testid="daily-loading">Loading Daily Lines&hellip;</p></>
  if (active) {
    return (
      <>
        {notices}
        <DrillView
          key={`${active.tree.opening.id}-${active.drill.attempt}${active.drill.practice ? `-practice-${practiceRun}` : ''}`}
          drill={active.drill}
          onReplay={() => replay(active.tree)}
          judge={active.judge}
          tree={active.tree}
          onPlay={(uci) => playMove(active.drill, uci)}
          onLeave={leave}
          onNext={next}
          hasNext={() => {
            const s = store.getSession()
            return s !== null && nextOpeningId(s) !== undefined
          }}
          onEnded={drillEnded}
        />
      </>
    )
  }
  if (reviewing) return <>{notices}<ReviewScreen session={session} trees={trees} onBack={() => setReviewing(false)} /></>

  const streak = displayStreakAt(store.getStreak(), clock())
  const rating = displayRating(store.getRatings().overall.rating)
  const names = new Map(trees.map((t) => [t.opening.id, t]))
  const rows = sessionProgress(session)
  const list = (
    <ul className="daily-list" aria-label="Today's openings">
      {rows.map((r) => {
        const tree = names.get(r.openingId)
        return tree ? <OpeningRow key={r.openingId} row={r} tree={tree} onReplay={session.completed ? () => replay(tree) : undefined} /> : null
      })}
    </ul>
  )
  const stats = (
    <dl className="daily-stats">
      <div>
        <dt>Rating</dt>
        <dd data-testid="daily-rating" data-value={rating}>
          {rating}
        </dd>
      </div>
      <div>
        <dt>Streak</dt>
        <dd className="daily-streak" data-testid="daily-streak" data-value={streak}>
          {streak} {streak === 1 ? 'day' : 'days'}
        </dd>
      </div>
    </dl>
  )
  const intro = (
    <>
      <p className="muted" data-testid="daily-intro">
        Daily Lines is a short daily practice: replay lines from your repertoire move by move. Today&apos;s openings and your streak are below.
      </p>
      <p className="muted" data-testid="daily-date">
        Session of {session.date}
        {session.completed ? ': done' : ''}
      </p>
    </>
  )

  if (session.completed) {
    const toReview = reviewOpenings(session.openings, session.drills ?? []).filter((r) => r.needsPractice)
    const change = session.overallChange
    return (
      <section className="daily daily-finish" aria-labelledby="daily-heading" data-testid="daily-lines">
        {notices}
        <h2 id="daily-heading" tabIndex={-1} data-page-heading>
          Daily Lines: done for today
        </h2>
        <p className="daily-lead" data-testid="daily-done-today">
          Done for today. Well played. Come back tomorrow for new lines.
        </p>
        {intro}
        {stats}
        {change && (
          <p data-testid="daily-rating-change" data-value={displayRating(change.after) - displayRating(change.before)}>
            Rating change today: <strong>{signedRatingChange(change.before, change.after)}</strong>
          </p>
        )}
        {list}
        <section aria-labelledby="daily-review-heading" data-testid="daily-review-summary">
          <h3 id="daily-review-heading">What to review</h3>
          {toReview.length === 0 ? (
            <p className="muted">Nothing to review: every move you played was a repertoire move.</p>
          ) : (
            <ul className="daily-review-list">
              {toReview.map((r) => {
                const n = r.latest.moves.filter((m) => m.result !== 'correct').length
                return (
                  <li key={r.openingId} data-testid={`daily-review-${r.openingId}`}>
                    {names.get(r.openingId)?.opening.name ?? r.openingId}: {n} {n === 1 ? 'move' : 'moves'} to review
                  </li>
                )
              })}
            </ul>
          )}
          {(session.drills?.length ?? 0) > 0 && (
            <p>
              <button type="button" className="daily-secondary" data-testid="open-review" onClick={() => setReviewing(true)}>
                Review today&apos;s session
              </button>
            </p>
          )}
        </section>
      </section>
    )
  }

  const continuing = hasProgress(session)
  return (
    <section className="daily daily-start" aria-labelledby="daily-heading" data-testid="daily-lines">
      {notices}
      <h2 id="daily-heading" tabIndex={-1} data-page-heading>
        Daily Lines
      </h2>
      {intro}
      {stats}
      {list}
      <p>
        <button type="button" className="daily-primary" data-testid="daily-start" onClick={run}>
          {continuing ? 'Continue' : 'Start'}
          <span className="visually-hidden"> today&apos;s lines</span>
        </button>
      </p>
    </section>
  )
}

/** One of today's openings: its name, the colour you play, its status and (when done) its result. Never the moves. */
function OpeningRow({ row, tree, onReplay }: { row: OpeningProgress; tree: LineTree; onReplay?: () => void }) {
  const status =
    row.status === 'done'
      ? row.total > 0
        ? `Done: ${row.correct} of ${row.total} correct`
        : 'Done'
      : row.status === 'in-progress'
        ? 'In progress'
        : 'Not started'
  return (
    <li data-testid={`daily-opening-${row.openingId}`} data-done={row.status === 'done' ? 'true' : 'false'} data-status={row.status}>
      <span className="daily-name">
        <strong>{tree.opening.name}</strong> <span className="muted">you play {colourWord(tree.opening.colour)}</span>
      </span>
      <span className={`daily-status daily-status-${row.status}`} data-testid={`daily-status-${row.openingId}`}>
        {status}
      </span>
      {onReplay && row.status === 'done' && (
        <button type="button" className="daily-secondary" data-testid={`replay-${row.openingId}`} onClick={onReplay}>
          Replay<span className="visually-hidden"> {tree.opening.name} (practice, does not count)</span>
        </button>
      )}
    </li>
  )
}

function DrillView({
  drill,
  judge,
  tree,
  onPlay,
  onLeave,
  onNext,
  onReplay,
  hasNext,
  onEnded,
}: {
  onReplay: () => void
  drill: Drill
  judge: DrillFeedback
  tree: LineTree
  onPlay: (uci: string) => void
  onLeave: () => void
  onNext: () => void
  hasNext: () => boolean
  onEnded: (sessionCompleted: boolean) => void
}) {
  useSyncExternalStore(
    (cb) => drill.subscribe(cb),
    () => drill.getVersion(),
  )
  // The eval bar re-renders when a new analysis lands (T-608); it reads the cache only.
  const [analysisTick, setAnalysisTick] = useState(0)
  useEffect(() => judge.onAnalysis(() => setAnalysisTick((n) => n + 1)), [judge])
  const [selected, setSelected] = useState<Square | null>(null)
  // A new drill (Start, Continue, Next) takes focus on its prompt, so a keyboard user is not left on a button that has gone.
  const promptRef = useRef<HTMLParagraphElement>(null)
  useEffect(() => promptRef.current?.focus(), [])
  // A finished drill shown again (T-602) must not end a second time (streak, review).
  const ended = useRef(drill.restored)
  const summary = drill.summary
  useEffect(() => {
    if (!summary || ended.current) return
    ended.current = true
    onEnded(summary.sessionCompleted)
  }, [summary, onEnded])
  const fen = drill.fen
  // T-708: view-only stepping through the plies already played. null = the live position. It never touches the drill.
  const [viewPly, setViewPly] = useState<number | null>(null)
  const plyCount = drill.line.length
  useEffect(() => setViewPly(null), [plyCount])
  const viewing = viewPly !== null && viewPly < plyCount
  const shownPly = viewing ? viewPly : plyCount
  const stepTo = (p: number) => setViewPly(Math.max(0, Math.min(plyCount, p)) === plyCount ? null : Math.max(0, Math.min(plyCount, p)))
  const shownFen = viewing ? (viewPly === 0 ? drill.line[0].before : drill.line[viewPly - 1].after) : fen
  const game = useMemo(() => new Game(fen), [fen])
  const placement = parsePlacement(shownFen)
  const mine: Color = drill.colour === 'white' ? 'w' : 'b'
  const interactive = drill.phase === 'your-turn' && !viewing
  const targets = selected && interactive ? game.legalMoves(selected) : []
  const ownPiece = (sq: Square) => placement.get(sq)?.color === mine
  const last = viewing ? (viewPly === 0 ? null : drill.line[viewPly - 1]) : drill.lastPly
  const onBoardKey = (e: React.KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      stepTo(shownPly - 1)
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      stepTo(shownPly + 1)
    }
  }

  const attemptMove = (from: Square, to: Square) => {
    if (!interactive) return
    const options = game.legalMoves(from).filter((m) => m.to === to)
    setSelected(null)
    if (options.length === 0) return
    onPlay(`${from}${to}${options.some((m) => m.promotion) ? 'q' : ''}`)
  }
  const activate = (sq: Square) => {
    if (!interactive) return
    if (selected && targets.some((m) => m.to === sq)) attemptMove(selected, sq)
    else setSelected(ownPiece(sq) ? sq : null)
  }

  const status =
    drill.phase === 'judging'
      ? `Checking ${drill.pending?.san ?? 'your move'}\u2026`
      : drill.phase === 'correcting'
        ? `Not the repertoire move. Press Continue to take it back and play ${drill.correctionSan ?? 'the correct move'}.`
        : drill.phase === 'done'
          ? 'Line complete.'
          : 'Your move'
  const over = drill.phase === 'done'
  const dots = progressDots(drill.yourMoves, drill.targetLength, over)

  return (
    <div className="game drill" data-testid="drill" data-opening={drill.openingId} data-attempt={drill.attempt}>
      <div className="board-column">
        <div className="drill-head">
          <div className="drill-prompt-box">
            <p ref={promptRef} tabIndex={-1} className="drill-prompt" role="status" data-testid="drill-status" data-phase={drill.phase}>
              {status}
            </p>
            <p className="drill-title" data-testid="drill-title">
              {tree.opening.name}: you play {colourWord(drill.colour)}
            </p>
            {drill.unusualReply && (
              <p className="drill-unusual-tag" data-testid="drill-unusual-tag">
                Unusual reply
              </p>
            )}
            {drill.outOfBook && (
              <p className="drill-unusual-tag drill-out-of-book" data-testid="drill-out-of-book">
                Out of book: Stockfish&apos;s line
              </p>
            )}
            {drill.practice && (
              <p className="drill-practice-label" data-testid="drill-practice-label">
                <strong>Practice, does not count</strong>
              </p>
            )}
          </div>
          {!drill.summary && !(drill.practice && drill.phase === 'done') && (
            <button type="button" className="drill-exit" data-testid="drill-leave" onClick={onLeave}>
              Exit
              <span className="visually-hidden"> (your progress is kept)</span>
            </button>
          )}
        </div>
        <p className="muted drill-count" data-testid="drill-progress">
          Your moves: {drill.yourMoves} of up to {drill.targetLength}
        </p>
        <ol className="drill-dots" aria-label={`Your moves: ${drill.yourMoves} of up to ${drill.targetLength} played`} data-testid="drill-dots">
          {dots.map((d, i) => {
            const res = d === 'done' ? drill.results[i]?.result : undefined
            return (
              <li key={i} className={`drill-dot drill-dot-${d}${res ? ` drill-dot-${res}` : ''}`} data-state={d} data-result={res} aria-current={d === 'current' ? 'step' : undefined}>
                <span className="visually-hidden">
                  Move {i + 1}: {d === 'done' ? (res === 'correct' ? 'correct' : 'missed') : d === 'current' ? 'current' : 'upcoming'}
                </span>
              </li>
            )
          })}
        </ol>
        <div className="board-row" data-analysis-tick={analysisTick}>
          <EvalBar value={judge.evalFor(fen)} bottom={mine} />
          <div className="board-slot" onKeyDown={onBoardKey} data-viewing={viewing ? 'true' : 'false'}>
            <Board
              placement={placement}
              bottom={mine}
              selected={selected}
              targets={targets}
              lastMove={last ? { from: last.uci.slice(0, 2) as Square, to: last.uci.slice(2, 4) as Square } : null}
              checkSquare={!viewing && game.inCheck() ? kingSquare(placement, game.turn()) : null}
              canPickUp={(sq) => interactive && ownPiece(sq)}
              onPickUp={setSelected}
              onActivate={activate}
              onDrop={attemptMove}
              onEscape={() => setSelected(null)}
            />
          </div>
        </div>
      </div>
      <aside className="side-panel" aria-label="Drill">
        <div className="drill-top">
        {drill.takeBack && (
          <p className="muted" role="status" data-testid="drill-takeback" data-wrong={drill.takeBack.wrongSan} data-correct={drill.takeBack.correctSan}>
            Your move was taken back: play continues with {drill.takeBack.correctSan}
          </p>
        )}
        <DrillCard drill={drill} />
        {drill.phase === 'correcting' && (
          <button type="button" data-testid="drill-continue" onClick={() => drill.continueAfterMiss()}>
            Continue
          </button>
        )}
        {drill.summary && <DrillSummaryView drill={drill} onNext={onNext} onReplay={onReplay} nextLabel={hasNext() ? 'Next opening' : 'Finish'} />}
        {drill.practiceResult && (
          <section className="drill-summary" aria-labelledby="drill-practice-heading" data-testid="drill-practice-result">
            <h2 id="drill-practice-heading">Practice finished</h2>
            <p data-testid="drill-practice-counts">
              Practice finished, {drill.practiceResult.right} of {drill.practiceResult.total} moves right
            </p>
            <button type="button" className="daily-secondary" data-testid="drill-replay-again" onClick={onReplay}>
              Replay again
            </button>
            <button type="button" className="daily-primary" data-testid="drill-practice-back" onClick={onLeave}>
              Back
            </button>
          </section>
        )}
        </div>
        <MovesTable drill={drill} current={shownPly} viewing={viewing} onStep={stepTo} />
      </aside>
    </div>
  )
}

/**
 * The moves played so far (T-706, T-708): a chess.com-style table that fills the rest of the panel, number / White / Black,
 * the current move highlighted and kept in view, with first / previous / next / last pinned below. Stepping is view only.
 */
function MovesTable({ drill, current, viewing, onStep }: { drill: Drill; current: number; viewing: boolean; onStep: (ply: number) => void }) {
  const rows = buildMoveRows(drill.line.map((p) => p.san))
  const total = drill.line.length
  const scrollRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const box = scrollRef.current
    const el = box?.querySelector<HTMLElement>('[aria-current="step"]')
    if (!box || !el) return
    const b = box.getBoundingClientRect()
    const r = el.getBoundingClientRect()
    if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom + 4
    else if (r.top < b.top) box.scrollTop -= b.top - r.top + 4
  }, [current, total])
  const cell = (m: { ply: number; san: string } | null) => {
    if (!m) return <td />
    const p = drill.line[m.ply - 1]
    return (
      <td data-testid={`drill-ply-${m.ply}`} data-san={m.san} data-by={p.by} aria-current={m.ply === current ? 'step' : undefined} className={m.ply === current ? 'drill-move-current' : undefined}>
        {m.san}
      </td>
    )
  }
  return (
    <div className="drill-moves-panel" data-viewing={viewing ? 'true' : 'false'}>
      <div className="drill-moves-scroll" ref={scrollRef} data-testid="drill-moves-scroll">
        <table className="drill-moves" data-testid="drill-moves">
          <caption className="visually-hidden">Moves played so far</caption>
          <thead className="visually-hidden">
            <tr>
              <th scope="col">Move</th>
              <th scope="col">White</th>
              <th scope="col">Black</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.moveNumber}>
                <th scope="row">{r.moveNumber}</th>
                {cell(r.white)}
                {cell(r.black)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="drill-nav" role="group" aria-label="Step through the moves played (view only)">
        <button type="button" data-testid="drill-nav-first" aria-label="First move" disabled={current <= 0} onClick={() => onStep(0)}>
          <span aria-hidden="true">{'\u23EE'}</span>
        </button>
        <button type="button" data-testid="drill-nav-prev" aria-label="Previous move" disabled={current <= 0} onClick={() => onStep(current - 1)}>
          <span aria-hidden="true">{'\u25C0'}</span>
        </button>
        <button type="button" data-testid="drill-nav-next" aria-label="Next move" disabled={current >= total} onClick={() => onStep(current + 1)}>
          <span aria-hidden="true">{'\u25B6'}</span>
        </button>
        <button type="button" data-testid="drill-nav-last" aria-label="Last move" disabled={current >= total} onClick={() => onStep(total)}>
          <span aria-hidden="true">{'\u23ED'}</span>
        </button>
      </div>
    </div>
  )
}

/**
 * What the panel shows about the move you just played (T-706): the verdict as a coloured tag, the top 3
 * moves of the position you moved in, and one comment. No heading restates the verdict and no eval
 * appears in a sentence.
 */
function DrillCard({ drill }: { drill: Drill }) {
  const r: DrillMoveResult<DrillCardDetail> | null = drill.lastResult
  const judging = drill.phase === 'judging'
  const state = judging ? 'judging' : r ? r.result : 'none'
  return (
    // Nothing to show before your first move: the card stays mounted (it is a live region) but takes no room.
    <section className={`drill-card${state === 'none' ? ' drill-card-empty' : ''}`} aria-labelledby="drill-card-heading" aria-live="polite" aria-busy={judging} data-testid="drill-feedback" data-state={state}>
      <h2 id="drill-card-heading" className="visually-hidden">
        Your last move
      </h2>
      {!judging && r && <JudgedMove r={r} />}
    </section>
  )
}

function JudgedMove({ r }: { r: DrillMoveResult<DrillCardDetail> }) {
  const view = buildPanel({
    fenBefore: r.fenBefore,
    playedSan: r.playedSan,
    result: r.result,
    expected: r.expected,
    engine: r.detail?.panel ?? null,
    feedback: r.detail?.feedback ?? null,
    engineLine: r.item.engine === true,
  })
  // The rows wait for the engine search that lands just after the verdict (judge fills `panel`), so they never reshuffle.
  const ready = (r.detail?.panel ?? null) !== null
  return (
    <>
      <p className="drill-verdict-row">
        <span className={`drill-tag ${RESULT_META[r.result].className}`} data-testid="drill-result-label" data-engine-class={r.engineClass ?? 'none'}>
          {VERDICT_TAG[r.result]}
        </span>
      </p>
      {ready && view.rows.length > 0 && (
        <ul className="drill-lines" aria-label="Best moves here" data-testid="drill-lines">
          {view.rows.map((row) => (
            <li key={row.san} className={row.played ? 'drill-line-played' : undefined} data-testid="drill-line" data-san={row.san} data-played={row.played ? 'true' : 'false'}>
              <span className="drill-line-mark" aria-hidden="true">
                {row.played ? '\u25B6' : ''}
              </span>
              {row.played && <span className="visually-hidden">Your move: </span>}
              {row.evalLabel !== null && (
                <span className={`drill-line-eval ${row.evalLabel.startsWith('-') ? 'drill-eval-black' : 'drill-eval-white'}`} data-testid="drill-line-eval">
                  {row.evalLabel}
                </span>
              )}
              <span className="drill-line-text">
                <span className="drill-line-san">{row.san}</span>
                {(r.detail?.panel?.top?.lines.find((l) => l.san === row.san)?.pv ?? []).slice(1, 6).map((m, i) => (
                  <span key={i} className="drill-line-rest">
                    {' '}
                    {m}
                  </span>
                ))}
              </span>
              {row.tags.map((t) => (
                <span key={t} className="drill-line-tag" data-testid="drill-line-tag">
                  {t}
                </span>
              ))}
            </li>
          ))}
        </ul>
      )}
      <p className="drill-comment" data-testid="drill-comment">
        {view.comment}
      </p>
    </>
  )
}

/** The result card after an opening (T-601 content) with the Next button. */
function DrillSummaryView({ drill, onNext, onReplay, nextLabel }: { drill: Drill; onNext: () => void; onReplay: () => void; nextLabel: string }) {
  const s = drill.summary!
  const count = (x: AttemptResult) => s.record.moves.filter((m) => m.result === x).length
  const before = displayRating(s.record.ratingBefore)
  const after = displayRating(s.record.ratingAfter)
  return (
    <section className="drill-summary" aria-labelledby="drill-summary-heading" data-testid="drill-summary">
      <h2 id="drill-summary-heading">Drill complete</h2>
      <BookEndNote show={drill.bookEnded} />
      <p data-testid="drill-counts">
        {count('correct')} correct, {count('playable')} playable, {count('mistake')} mistakes
      </p>
      <p data-testid="drill-rating">
        Opening rating: {after} ({signed(after - before)})
      </p>
      {s.overallChange && (
        <p data-testid="drill-overall">
          Overall rating: {displayRating(s.overallChange.after)} ({signed(displayRating(s.overallChange.after) - displayRating(s.overallChange.before))})
        </p>
      )}
      <button type="button" className="daily-primary" data-testid="drill-next" onClick={onNext}>
        {nextLabel}
      </button>
      <button type="button" className="daily-secondary" data-testid="drill-replay" onClick={onReplay}>
        Replay (practice, does not count)
      </button>
    </section>
  )
}
