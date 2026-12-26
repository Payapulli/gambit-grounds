/**
 * Daily Lines (T-406): today's session and the drill on the existing board.
 * It is the home screen (`#/daily`, also `/?daily`): today's openings, Start,
 * the streak, and the "done today" state (no practise again, T-602).
 *
 * The drill shows no free analysis tools at all: no engine arrows, no top
 * lines, no eval bar and no Explore tab (M4 section 2). The only engine
 * output is the feedback card of a move after it has been judged.
 * Opponent moves come from the drill walker (src/repertoire/drill.ts), never
 * from the Stockfish bot; the engine is used only to judge your moves
 * (src/coach/drillFeedback.ts). A pawn reaching the last rank is promoted to
 * a queen (no picker: opening lines end long before that).
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Game, type Color, type Square } from '../chess/game'
import type { MoveClass } from '../coach/classify'
import { DrillFeedback, type DrillCardDetail } from '../coach/drillFeedback'
import { parseTestDate } from '../coach/testMode'
import { createBrowserEngine } from '../engine/browser'
import { LocalStorageProgressStore } from '../progress/localStorage'
import type { AttemptResult, DailySession } from '../progress/types'
import { getOrCreateDailySession, systemClock, type Clock } from '../repertoire/dailySession'
import { DrillController, type DrillMoveResult } from '../repertoire/drill'
import { preferredNote } from '../repertoire/preferredNote'
import { displayRating, localDateString } from '../repertoire/strength'
import { displayStreakAt, recordCompletion } from '../repertoire/streak'
import { alternativeLabel } from '../repertoire/alternatives'
import { loadRepertoireEngine, loadRepertoireTrees } from '../repertoire/trees'
import type { LineTree, RepertoireEngineRecord } from '../repertoire/types'
import { ActionGuard, drillMoveOp } from './actionGuard'
import { Board } from './Board'
import { LABEL_META, moveName } from './feedbackView'
import { FeedbackBody } from './GamePage'
import { drillEvalText } from '../coach/drillEvals'
import { RESULT_META, resultName } from './resultMeta'
import { ReviewScreen } from './ReviewScreen'
import { StorageNotices } from './StorageNotices'
import { kingSquare, parsePlacement } from './view'
import './board.css'
import './drill.css'

type Drill = DrillController<DrillCardDetail>

const colourWord = (c: 'white' | 'black') => (c === 'white' ? 'White' : 'Black')

/** Ply number (1-based) of the move played in `fen`. */
function plyOf(fen: string): number {
  const [, turn, , , , full] = fen.split(' ')
  return (Number(full) - 1) * 2 + (turn === 'w' ? 1 : 2)
}

function signed(n: number): string {
  return n > 0 ? `+${n}` : `${n}`
}

/** Creates the day's drill of `tree` (resumed or restored from the saved moves) with its judge; disposes the judge on failure. */
function makeDrill(tree: LineTree, store: LocalStorageProgressStore, clock: Clock, engine: Pick<RepertoireEngineRecord, 'positions'> | undefined) {
  const judge = new DrillFeedback({ createEngine: () => createBrowserEngine() })
  try {
    const drill: Drill = DrillController.begin(tree.opening.id, { store, tree, judge, clock, engine })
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
  /** Openings still to drill after the current one; the review follows the last one. */
  const queue = useRef<LineTree[]>([])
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
        // A drill left half-way is resumed on the same board (T-602); the rest of today's openings follow it.
        const resumeId = s.openings.find((id) => !s.completedOpenings.includes(id) && (s.drillProgress?.[id]?.moves.length ?? 0) > 0)
        const resumeTree = t.find((x) => x.opening.id === resumeId)
        if (resumeId && resumeTree) {
          try {
            setActive(makeDrill(resumeTree, store, clock, engines.current.get(resumeId) ?? undefined))
            queue.current = s.openings.slice(s.openings.indexOf(resumeId) + 1).flatMap((id) => {
              const tree = t.find((x) => x.opening.id === id)
              return tree && !s.completedOpenings.includes(id) ? [tree] : []
            })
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

  // Leaving the page releases the drill's engine.
  useEffect(
    () => () => {
      active?.drill.dispose()
      active?.judge.dispose()
    },
    [active],
  )

  const begin = (tree: LineTree) => {
    const cur = store.getSession()
    // A finished opening whose moves were never saved (before T-602) cannot be shown as a drill: open the review (no re-roll).
    if (cur?.completedOpenings.includes(tree.opening.id) && !cur.drillProgress?.[tree.opening.id]) {
      setReviewing(true)
      return
    }
    setActive(makeDrill(tree, store, clock, engines.current.get(tree.opening.id) ?? undefined))
  }
  /** Starts a drill; a failure is shown with Retry instead of escaping the click handler. */
  const start = (tree: LineTree) => {
    void guard.run(`${tree.opening.name} could not start`, () => begin(tree))
  }
  /** Plays your drill move; a failure is shown with Retry (the controller rolls the move back). */
  const playMove = (drill: Drill, uci: string) => {
    void guard.run('Your move could not be checked', drillMoveOp(drill, uci))
  }

  const leave = () => {
    guard.dismiss()
    queue.current = []
    setActive(null) // the effect cleanup disposes the drill and its engine
    setSession(store.getSession())
  }

  /** A drill ended: go on with the practise-again queue, or show the review once the session is complete. */
  const drillEnded = (sessionCompleted: boolean) => {
    if (sessionCompleted) store.setStreak(recordCompletion(store.getStreak(), localDateString(clock())))
    const next = queue.current.shift()
    if (next) {
      start(next)
      return
    }
    if (sessionCompleted) {
      setActive(null)
      setSession(store.getSession())
      setReviewing(true)
    }
  }

  /** Runs today's openings one after the other (the first now, the rest queued); there is no way to re-roll a line (T-602). */
  const run = (ids: string[]) => {
    const byTree = new Map((trees ?? []).map((t) => [t.opening.id, t]))
    const list = ids.flatMap((id) => (byTree.has(id) ? [byTree.get(id) as LineTree] : []))
    const first = list.shift()
    if (!first) return
    queue.current = list
    setReviewing(false)
    start(first)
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
          key={`${active.tree.opening.id}-${active.drill.attempt}`}
          drill={active.drill}
          tree={active.tree}
          onPlay={(uci) => playMove(active.drill, uci)}
          onLeave={leave}
          onEnded={drillEnded}
        />
      </>
    )
  }
  if (reviewing) return <>{notices}<ReviewScreen session={session} trees={trees} onBack={() => setReviewing(false)} /></>

  const byId = new Map(trees.map((t) => [t.opening.id, t]))
  const streak = displayStreakAt(store.getStreak(), clock())
  const todo = session.openings.filter((id) => !session.completedOpenings.includes(id))
  return (
    <section className="daily" aria-labelledby="daily-heading" data-testid="daily-lines">
      {notices}
      <h2 id="daily-heading" tabIndex={-1} data-page-heading>
        Daily Lines
      </h2>
      <p className="muted" data-testid="daily-intro">
        Daily Lines is a short daily practice: replay lines from your repertoire move by move. Today&apos;s openings and your streak are below.
      </p>
      <p className="muted" data-testid="daily-date">
        Session of {session.date}
        {session.completed ? ': done' : ''}
      </p>
      <p className="daily-streak" data-testid="daily-streak" data-value={streak}>
        Streak: {streak} {streak === 1 ? 'day' : 'days'}
      </p>
      {session.completed ? (
        <p data-testid="daily-done-today">
          Done for today. Well played. Come back tomorrow for new lines.
        </p>
      ) : (
        <p>
          <button type="button" data-testid="daily-start" onClick={() => run(todo)}>
            Start
            <span className="visually-hidden"> today&apos;s lines</span>
          </button>
        </p>
      )}
      <ul className="daily-list">
        {session.openings.map((id) => {
          const tree = byId.get(id)
          if (!tree) return null
          const done = session.completedOpenings.includes(id)
          return (
            <li key={id} data-testid={`daily-opening-${id}`} data-done={done ? 'true' : 'false'}>
              <span className="daily-name">
                {tree.opening.name} <span className="muted">(you play {colourWord(tree.opening.colour)}, up to {session.plans[id].targetLength} moves)</span>
              </span>
              {done && <span className="daily-done">Done</span>}
              <button type="button" data-testid={`start-${id}`} onClick={() => start(tree)}>
                {done ? 'View result' : 'Start'}
                <span className="visually-hidden"> {tree.opening.name}</span>
              </button>
            </li>
          )
        })}
      </ul>
      {session.completed && (session.drills?.length ?? 0) > 0 && (
        <p>
          <button type="button" data-testid="open-review" onClick={() => setReviewing(true)}>
            Review today&apos;s session
          </button>
        </p>
      )}
    </section>
  )
}

function DrillView({
  drill,
  tree,
  onPlay,
  onLeave,
  onEnded,
}: {
  drill: Drill
  tree: LineTree
  onPlay: (uci: string) => void
  onLeave: () => void
  onEnded: (sessionCompleted: boolean) => void
}) {
  useSyncExternalStore(
    (cb) => drill.subscribe(cb),
    () => drill.getVersion(),
  )
  const [selected, setSelected] = useState<Square | null>(null)
  // A finished drill shown again (T-602) must not end a second time (streak, review).
  const ended = useRef(drill.restored)
  const summary = drill.summary
  useEffect(() => {
    if (!summary || ended.current) return
    ended.current = true
    onEnded(summary.sessionCompleted)
  }, [summary, onEnded])
  const fen = drill.fen
  const game = useMemo(() => new Game(fen), [fen])
  const placement = parsePlacement(fen)
  const mine: Color = drill.colour === 'white' ? 'w' : 'b'
  const interactive = drill.phase === 'your-turn'
  const targets = selected && interactive ? game.legalMoves(selected) : []
  const ownPiece = (sq: Square) => placement.get(sq)?.color === mine
  const last = drill.lastPly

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
        ? `Your move is not the repertoire move. Press Continue to take it back and play ${drill.correctionSan ?? 'the correct move'}.`
        : drill.phase === 'done'
          ? 'Drill complete.'
          : 'Your move: play your repertoire move.'

  return (
    <div className="game drill" data-testid="drill" data-opening={drill.openingId} data-attempt={drill.attempt}>
      <div className="board-column">
        <p className="drill-title" data-testid="drill-title">
          {tree.opening.name}: you play {colourWord(drill.colour)}
        </p>
        <div className="board-slot">
          <Board
            placement={placement}
            bottom={mine}
            selected={selected}
            targets={targets}
            lastMove={last ? { from: last.uci.slice(0, 2) as Square, to: last.uci.slice(2, 4) as Square } : null}
            checkSquare={game.inCheck() ? kingSquare(placement, game.turn()) : null}
            canPickUp={(sq) => interactive && ownPiece(sq)}
            onPickUp={setSelected}
            onActivate={activate}
            onDrop={attemptMove}
            onEscape={() => setSelected(null)}
          />
        </div>
      </div>
      <aside className="side-panel">
        <p className="bot-status" role="status" data-testid="drill-status" data-phase={drill.phase}>
          {status}
        </p>
        <p className="muted" data-testid="drill-progress">
          Your moves: {drill.yourMoves} of up to {drill.targetLength}
        </p>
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
        <nav aria-label="Drill moves" className="moves">
          <ol className="drill-moves" data-testid="drill-moves">
            {drill.line.map((p, i) => (
              <li key={i} data-testid={`drill-ply-${i + 1}`} data-san={p.san} data-by={p.by}>
                {moveName(i + 1, p.san)}
              </li>
            ))}
          </ol>
        </nav>
        {drill.summary && <DrillSummaryView drill={drill} onLeave={onLeave} />}
        {!drill.summary && (
          <button type="button" data-testid="drill-leave" onClick={onLeave}>
            Leave drill
          </button>
        )}
      </aside>
    </div>
  )
}

function DrillCard({ drill }: { drill: Drill }) {
  const r: DrillMoveResult<DrillCardDetail> | null = drill.lastResult
  const judging = drill.phase === 'judging'
  const state = judging ? 'judging' : r ? r.result : 'none'
  return (
    <section className="feedback drill-card" aria-labelledby="drill-card-heading" aria-live="polite" aria-busy={judging} data-testid="drill-feedback" data-state={state}>
      <h2 id="drill-card-heading">Move feedback</h2>
      {judging && <p className="muted" data-testid="drill-judging">Checking your move&hellip;</p>}
      {!judging && !r && <p className="muted">Play your move to be judged.</p>}
      {!judging && r && <JudgedMove r={r} awaiting={drill.phase === 'correcting'} />}
    </section>
  )
}

function JudgedMove({ r, awaiting }: { r: DrillMoveResult<DrillCardDetail>; awaiting: boolean }) {
  const meta = RESULT_META[r.result]
  const fb = r.detail?.feedback ?? null
  const engineName = (c: MoveClass | null) => (c ? LABEL_META[c].name : 'not evaluated')
  // An owner-preferred move the engine rule alone would not accept: its real engine verdict (T-606).
  const note = preferredNote(r.item, r.playedSan)
  return (
    <>
      <p className="feedback-head">
        <span className={`label-badge ${meta.className}`} aria-hidden="true">
          {meta.symbol}
        </span>
        <strong data-testid="drill-result-label">{resultName(r.result, r.engineClass)}</strong>
        <span data-testid="drill-played">{moveName(plyOf(r.fenBefore), r.playedSan)}</span>
      </p>
      <p className="muted" data-testid="drill-engine-class" data-engine-class={r.engineClass ?? 'none'}>
        Engine verdict on your move: {engineName(r.engineClass)}
      </p>
      <DrillEvalsView r={r} />
      {note && (
        <p data-testid="drill-preferred-note">
          {note}
        </p>
      )}
      {fb && <FeedbackBody key={r.index} sentences={fb.sentences} engineDetails={fb.engineDetails} />}
      {r.stopped && (
        <>
          {awaiting && <p data-testid="drill-stopped">This is not the repertoire move. Press Continue: your move is taken back and the correct move is played.</p>}
          <p data-testid="drill-expected" data-expected={r.expected.join(' ')}>
            {r.expected.length === 1 ? 'Correct move' : 'Correct moves'}: <strong>{r.expected.map((s) => moveName(plyOf(r.fenBefore), s)).join(' or ')}</strong>
          </p>
          {r.alternatives.length > 0 && (
            <div data-testid="drill-alternatives">
              <p>Other playable moves:</p>
              <ul className="drill-alternatives">
                {r.alternatives.map((a) => (
                  <li key={a.san} data-testid="drill-alternative" data-san={a.san} data-source={a.source}>
                    <strong>{moveName(plyOf(r.fenBefore), a.san)}</strong> <span className="muted">({alternativeLabel(a)})</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </>
  )
}

/** The engine eval of your move and of the best move (T-607), so the verdict can be checked. */
function DrillEvalsView({ r }: { r: DrillMoveResult<DrillCardDetail> }) {
  const ev = r.detail?.evals ?? null
  if (!ev) {
    return (
      <p className="muted" data-testid="drill-evals" data-available="false">
        Engine evaluation: not available for this move.
      </p>
    )
  }
  const t = drillEvalText(ev, r.playedSan, (san) => moveName(plyOf(r.fenBefore), san))
  return (
    <div data-testid="drill-evals" data-available="true">
      <p data-testid="drill-eval-played">{t.played}</p>
      <p data-testid="drill-eval-best">{t.best}</p>
      {t.difference && <p data-testid="drill-eval-difference">{t.difference}</p>}
      <p className="muted">{t.scale}</p>
    </div>
  )
}

function DrillSummaryView({ drill, onLeave }: { drill: Drill; onLeave: () => void }) {
  const s = drill.summary!
  const count = (x: AttemptResult) => s.record.moves.filter((m) => m.result === x).length
  const before = displayRating(s.record.ratingBefore)
  const after = displayRating(s.record.ratingAfter)
  return (
    <section className="drill-summary" aria-labelledby="drill-summary-heading" data-testid="drill-summary">
      <h2 id="drill-summary-heading">Drill complete</h2>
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
      <button type="button" data-testid="drill-back" onClick={onLeave}>
        Back to Daily Lines
      </button>
    </section>
  )
}
