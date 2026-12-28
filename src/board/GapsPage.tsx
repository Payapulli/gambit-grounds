/**
 * Games and gaps screen (T-507), `#/gaps`: import your Chess.com games, see how
 * they met your repertoire, where you left your lines and which opponent
 * replies you have not prepared for. All numbers come from src/import/*
 * (match, gaps, scores); this file only shows them. Clearing imported games
 * leaves repertoire progress untouched.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { parseTestDate } from '../coach/testMode'
import { importGames, loadOlder, ImportError, type ImportOptions, type ImportProgress, type ImportResult } from '../import/chesscom'
import { createBrowserEngine } from '../engine/browser'
import { gaps as computeGaps, scores as computeScores, type Gap, type MastersData, type EcoNameSource } from '../import/gaps'
import { Board } from './Board'
import { FigurineText } from './figurine'
import { GapAnalysis, recordText, type GapAnalysisState } from './gapAnalysis'
import { parsePlacement } from './view'
import { leftLines, movesText } from '../import/leftLines'
import { rankLeaks, coverageScore, type Leak } from '../import/leaks'
import { matchGames,MATCH_OPENING_IDS } from '../import/match'
import { loadEcoNames, loadMastersData } from '../import/mastersData'
import { LocalStorageProgressStore } from '../progress/localStorage'
import { REPERTOIRE_OPENINGS } from '../repertoire/openings'
import { loadRepertoireTrees } from '../repertoire/trees'
import type { LineTree } from '../repertoire/types'
import { explorerLineHref } from '../route'
import './gaps.css'

const pct = (r: number | null): string => (r === null ? 'n/a' : `${Math.round(r * 100)}%`)
const colourWord = (c: 'white' | 'black') => (c === 'white' ? 'White' : 'Black')
const openingName = (id: string | null) => REPERTOIRE_OPENINGS.find((o) => o.id === id)?.name ?? 'Outside the repertoire'
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function Bar({ value, label }: { value: number | null; label: string }) {
  return (
    <span className="gaps-bar" role="img" aria-label={`${label}: ${pct(value)}`}>
      <span className="gaps-bar-fill" style={{ width: `${Math.round((value ?? 0) * 100)}%` }} />
    </span>
  )
}

function ScoreLine({ label, s }: { label: string; s: { games: number; wins: number; draws: number; losses: number; scoreRate: number | null } }) {
  return (
    <p data-testid={`score-${label.toLowerCase()}`}>
      Score as {label}: {s.games === 0 ? 'no games yet' : `${pct(s.scoreRate)} (${s.wins} won, ${s.draws} drawn, ${s.losses} lost)`}
    </p>
  )
}

type Failure = { message: string; retry: 'import' | 'older' }

const noop = () => {}

/**
 * Gap view (T-508): the gap position on the board (your colour at the bottom),
 * your record there and the engine's top 3 replies at the existing fixed
 * top-3 budget. Nothing is added to the repertoire. The engine is created when
 * the view opens and disposed when it closes (GapAnalysis.dispose).
 */
function GapView({ gap, onClose }: { gap: Gap; onClose: () => void }) {
  const [state, setState] = useState<GapAnalysisState>({ kind: 'loading' })
  useEffect(() => {
    const a = new GapAnalysis(() => createBrowserEngine(), gap.fen, setState)
    a.start()
    return () => a.dispose()
  }, [gap.fen])
  const placement = useMemo(() => parsePlacement(gap.fen), [gap.fen])
  const bottom = gap.userColour === 'white' ? 'w' : 'b'
  return (
    <div className="gap-view" data-testid="gap-view" role="region" aria-label="Gap view">
      <h3 tabIndex={-1} data-testid="gap-view-heading">{gap.name ?? `After ${movesText(gap.moves)}`}</h3>
      <p>
        Opponent played {gap.played} ({movesText(gap.moves)}). You play {colourWord(gap.userColour)}.
      </p>
      <p data-testid="gap-view-record">Your record here: {recordText(gap)}</p>
      <div className="gap-view-board">
        <Board
          placement={placement}
          bottom={bottom}
          selected={null}
          targets={[]}
          lastMove={null}
          checkSquare={null}
          canPickUp={() => false}
          onPickUp={noop}
          onActivate={noop}
          onDrop={noop}
          onEscape={noop}
        />
      </div>
      <h4>Ideas to consider, not a repertoire yet</h4>
      {state.kind === 'loading' && <p data-testid="gap-view-loading" role="status">The engine is looking at this position&hellip;</p>}
      {state.kind === 'failed' && <p data-testid="gap-view-failed" role="alert">The engine could not analyse this position.</p>}
      {state.kind === 'ready' && (
        <ol className="gap-view-lines" data-testid="gap-view-lines">
          {state.rows.map((r, i) => (
            <li key={r.uci} data-testid={`gap-view-line-${i}`} className={r.dimmed ? 'dimmed' : undefined}>
              <span className="gap-view-eval" data-testid={`gap-view-eval-${i}`}>{r.eval}</span>{' '}
              <FigurineText text={r.collapsed} />
            </li>
          ))}
        </ol>
      )}
      <p>
        <a href={explorerLineHref(gap.moves, gap.userColour)} data-testid="gap-view-explorer">Open in the Explorer</a>{' '}
        <button type="button" data-testid="gap-view-close" onClick={onClose}>Close gap view</button>
      </p>
    </div>
  )
}

/**
 * One of the biggest holes (T-703): position, who plays what, your count and
 * the masters share, the engine's top 3 replies and the pin button. The
 * engine runs one card at a time (`active`), so five cards never start five
 * workers at once.
 */
function LeakCard({
  leak,
  index,
  active,
  onDone,
  pinned,
  onPin,
}: {
  leak: Leak
  index: number
  active: boolean
  onDone: () => void
  pinned: boolean
  onPin: (on: boolean) => void
}) {
  const gap = leak.gap
  const [state, setState] = useState<GapAnalysisState>({ kind: 'loading' })
  const done = useRef(onDone)
  done.current = onDone
  useEffect(() => {
    if (!active) return
    const a = new GapAnalysis(() => createBrowserEngine(), gap.fen, setState)
    a.start()
    return () => a.dispose()
  }, [active, gap.fen])
  useEffect(() => {
    if (active && state.kind !== 'loading') done.current()
  }, [active, state.kind])
  const placement = useMemo(() => parsePlacement(gap.fen), [gap.fen])
  const share = gap.masterShare === null ? 'not in the masters data' : `${pct(gap.masterShare)} of masters games`
  return (
    <li className="leak-card" data-testid={`leak-${index}`}>
      <div className="leak-board" aria-hidden="true">
        <Board
          placement={placement}
          bottom={gap.userColour === 'white' ? 'w' : 'b'}
          selected={null}
          targets={[]}
          lastMove={null}
          checkSquare={null}
          canPickUp={() => false}
          onPickUp={noop}
          onActivate={noop}
          onDrop={noop}
          onEscape={noop}
        />
      </div>
      <div className="leak-body">
        <h4>{gap.name ?? `After ${movesText(gap.moves)}`}</h4>
        <p>
          Against {openingName(gap.openingId)} you are {colourWord(gap.userColour)}. The opponent plays {gap.played} ({movesText(gap.moves)}).
        </p>
        <p data-testid={`leak-count-${index}`}>
          {plural(gap.games, 'time', 'times')} in your games, your score {pct(gap.scoreRate)}; masters play it in {share}.
        </p>
        {active || state.kind !== 'loading' ? null : <p className="muted">Waiting for the engine&hellip;</p>}
        {active && state.kind === 'loading' && <p role="status" data-testid={`leak-loading-${index}`}>The engine is looking at this position&hellip;</p>}
        {state.kind === 'failed' && <p role="alert">The engine could not analyse this position.</p>}
        {state.kind === 'ready' && (
          <ol className="gap-view-lines" data-testid={`leak-lines-${index}`}>
            {state.rows.map((r) => (
              <li key={r.uci} className={r.dimmed ? 'dimmed' : undefined}>
                <span className="gap-view-eval">{r.eval}</span> <FigurineText text={r.collapsed} />
              </li>
            ))}
          </ol>
        )}
        {gap.openingId ? (
          <button type="button" data-testid={`leak-pin-${index}`} aria-pressed={pinned} onClick={() => onPin(!pinned)}>
            {pinned ? 'Pinned for tomorrow (undo)' : 'Add to Daily Lines'}
          </button>
        ) : (
          <a href={explorerLineHref(gap.moves, gap.userColour)}>Open in Explorer</a>
        )}
      </div>
    </li>
  )
}

export function GapsPage() {
  const store = useMemo(() => new LocalStorageProgressStore(), [])
  const nowMs = useMemo(() => {
    const fixed = typeof window === 'undefined' ? null : parseTestDate(window.location.search)
    return (fixed ?? new Date()).getTime()
  }, [])
  const [version, setVersion] = useState(0)
  const imported = useMemo(() => store.getImportedGames(), [store, version]) // eslint-disable-line react-hooks/exhaustive-deps
  const [name, setName] = useState(imported.username)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<ImportProgress | null>(null)
  const [last, setLast] = useState<ImportResult | null>(null)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const [data, setData] = useState<{ trees: LineTree[]; masters: MastersData; eco: EcoNameSource } | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    Promise.all([loadRepertoireTrees(), loadMastersData(), loadEcoNames()])
      .then(([trees, masters, eco]) => alive.current && setData({ trees, masters, eco }))
      .catch((e: unknown) => alive.current && setLoadError(e instanceof Error ? e.message : String(e)))
    return () => {
      alive.current = false
    }
  }, [])

  const options = useCallback(
    (username: string): ImportOptions => ({
      username,
      fetch: (url) => window.fetch(url),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      now: () => nowMs,
      store,
      onProgress: (p) => alive.current && setProgress(p),
    }),
    [store, nowMs],
  )

  const run = useCallback(
    async (kind: 'import' | 'older') => {
      setBusy(true)
      setFailure(null)
      setProgress(null)
      try {
        const opts = options(name.trim())
        const result = kind === 'older' && last ? await loadOlder(opts, last) : await importGames(opts)
        if (!alive.current) return
        setLast(result)
        setVersion((v) => v + 1)
      } catch (e) {
        if (!alive.current) return
        const message = e instanceof ImportError ? e.message : 'Something went wrong while importing. Nothing was stored.'
        setFailure({ message, retry: kind })
      } finally {
        if (alive.current) setBusy(false)
      }
    },
    [options, name, last],
  )

  const view = useMemo(() => {
    if (!data || imported.games.length === 0) return null
    const match = matchGames(imported.games, data.trees)
    return {
      match,
      scores: computeScores(match.results, data.trees, data.masters),
      gapList: computeGaps(match.results, data.trees, data.masters, data.eco),
      left: leftLines(match.results),
    }
  }, [data, imported])

  const leaks = useMemo(() => {
    if (!view) return []
    const coverage = Object.fromEntries(MATCH_OPENING_IDS.map((id) => [id, view.scores.perOpening[id].replyCoverage]))
    return rankLeaks(view.gapList, coverage)
  }, [view])
  const [pins, setPins] = useState<Record<string, string[]>>(() => store.getPinnedLines())
  const [engineIx, setEngineIx] = useState(0)
  const nextEngine = useCallback(() => setEngineIx((i) => i + 1), [])
  const score = view ? coverageScore(view.scores.overallCoverage) : null

  const [openGap, setOpenGap] = useState<string | null>(null)
  const openGapRow = view?.gapList.find((g) => g.id === openGap) ?? null

  const clear = () => {
    setOpenGap(null)
    store.clearImportedGames()
    setConfirmClear(false)
    setLast(null)
    setVersion((v) => v + 1)
  }

  return (
    <section className="gaps" aria-labelledby="gaps-heading" data-testid="gaps">
      <h2 id="gaps-heading" tabIndex={-1} data-page-heading>Games and gaps</h2>
      <p className="muted">
        Import your recent Chess.com games to see where they left your repertoire and which replies you have not prepared for. Games stay in this browser.
      </p>

      <form
        className="gaps-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy) void run('import')
        }}
      >
        <label htmlFor="gaps-username">Chess.com username</label>
        <input id="gaps-username" data-testid="gaps-username" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" spellCheck={false} />
        <button type="submit" data-testid="gaps-import" disabled={busy || name.trim() === ''}>
          {imported.games.length > 0 ? 'Import again' : 'Import games'}
        </button>
      </form>

      {busy && (
        <div data-testid="gaps-progress" role="status">
          <progress max={Math.max(progress?.archivesTotal ?? 1, 1)} value={progress?.archivesDone ?? 0} aria-label="Import progress" />
          <p>
            {progress
              ? `${progress.archivesDone} of ${plural(progress.archivesTotal, 'month', 'months')} done, ${plural(progress.gamesParsed, 'game', 'games')} read`
              : 'Contacting Chess.com\u2026'}
          </p>
        </div>
      )}

      {failure && (
        <div role="alert" data-testid="gaps-error" className="gaps-error">
          <p>{failure.message}</p>
          <button type="button" data-testid="gaps-retry" onClick={() => void run(failure.retry)} disabled={busy}>Retry</button>
        </div>
      )}

      {last && !busy && !failure && (
        <p data-testid="gaps-result" role="status">
          Imported {plural(last.added, 'new game', 'new games')} ({last.duplicate} already stored) from {plural(last.archivesDone, 'month', 'months')}.
          Skipped: {plural(last.skippedVariant, 'variant game', 'variant games')}, {plural(last.skippedUnparsable, 'game that failed to parse', 'games that failed to parse')}.
          {last.capped ? ' Stopped at the 1500-game limit.' : ''}
        </p>
      )}
      {last?.hasOlder && !busy && (
        <p>
          <button type="button" data-testid="gaps-older" onClick={() => void run('older')}>Load older</button>
        </p>
      )}

      {loadError && <p role="alert" data-testid="gaps-load-error">The repertoire data could not load: {loadError}</p>}

      {imported.games.length === 0 ? (
        <p data-testid="gaps-empty">No games imported yet. Enter your Chess.com username above and press Import games.</p>
      ) : !view ? (
        <p data-testid="gaps-loading">Working out your games&hellip;</p>
      ) : (
        <>
          <p data-testid="leak-score">
            Preparation score: <strong>{score === null ? 'n/a' : `${score}%`}</strong> of the replies you meet are covered.
          </p>
          <h3>Your biggest holes</h3>
          {leaks.length === 0 ? (
            <p data-testid="leaks-empty">No holes yet: none of your games met a reply you have not prepared. Import more games to look again.</p>
          ) : (
            <ol className="leak-list" data-testid="leak-list">
              {leaks.map((l, i) => (
                <LeakCard
                  key={l.gap.id}
                  leak={l}
                  index={i}
                  active={engineIx === i}
                  onDone={nextEngine}
                  pinned={!!l.gap.openingId && pins[l.gap.openingId]?.join(' ') === l.gap.moves.join(' ')}
                  onPin={(on) => {
                    if (!l.gap.openingId) return
                    store.setPinnedLine(l.gap.openingId, on ? l.gap.moves : null)
                    setPins(store.getPinnedLines())
                  }}
                />
              ))}
            </ol>
          )}

          <h3>Summary</h3>
          <p data-testid="gaps-summary-games">
            {plural(imported.games.length, 'game', 'games')} imported for {imported.username}.
          </p>
          <ul className="gaps-openings">
            {MATCH_OPENING_IDS.map((id) => {
              const o = view.scores.perOpening[id]
              return (
                <li key={id} data-testid={`opening-${id}`}>
                  <strong>{openingName(id)}</strong>: {plural(o.games, 'game', 'games')}, in book {pct(o.inBookRate)}
                  <br />
                  Reply coverage {pct(o.replyCoverage)} <Bar value={o.replyCoverage} label={`${openingName(id)} reply coverage`} />
                </li>
              )
            })}
          </ul>
          <p data-testid="coverage-overall">Overall reply coverage: {pct(view.scores.overallCoverage)}</p>
          <p data-testid="outside-rate">
            Games outside the repertoire: {pct(view.scores.outsideRepertoireRate)} ({view.scores.noRepertoire} of {view.scores.total})
          </p>
          <ScoreLine label="White" s={view.scores.asWhite} />
          <ScoreLine label="Black" s={view.scores.asBlack} />

          <h3>Where you left your lines</h3>
          {view.left.length === 0 ? (
            <p data-testid="left-empty">None of your imported games left your lines on your own move.</p>
          ) : (
            <ul className="gaps-list" data-testid="left-list">
              {view.left.map((l, i) => (
                <li key={l.id} data-testid={`left-row-${i}`}>
                  <a href={explorerLineHref(l.moves, l.userColour)} data-testid={`left-open-${i}`}>
                    {openingName(l.openingId)}: after {movesText(l.moves)}
                  </a>
                  <br />
                  You played {l.played}; the repertoire expected {l.expected.join(' or ')}. {plural(l.times, 'time', 'times')} as {colourWord(l.userColour)}.{' '}
                  <a href={explorerLineHref(l.moves, l.userColour)} data-testid={`left-explorer-${i}`}>Open in Explorer</a>
                </li>
              ))}
            </ul>
          )}

          <h3>Gaps</h3>
          {openGapRow && <GapView key={openGapRow.id} gap={openGapRow} onClose={() => setOpenGap(null)} />}
          {view.gapList.length === 0 ? (
            <p data-testid="gaps-none">No gaps found.</p>
          ) : (
            <ul className="gaps-list" data-testid="gap-list">
              {view.gapList.map((g, i) => (
                <li key={g.id} data-testid={`gap-row-${i}`}>
                  <a href={explorerLineHref(g.moves, g.userColour)} data-testid={`gap-open-${i}`}>
                    {g.name ?? `After ${movesText(g.moves)}`}
                  </a>
                  <br />
                  Opponent played {g.played} ({movesText(g.moves)}) &middot; {plural(g.games, 'game', 'games')} &middot; your score {pct(g.scoreRate)}
                  {g.notSeen && <span className="gaps-flag" data-testid={`gap-unseen-${i}`}> Not yet seen in your games</span>}
                  <br />
                  <button type="button" data-testid={`gap-view-open-${i}`} onClick={() => setOpenGap(g.id)}>View gap</button>
                </li>
              ))}
            </ul>
          )}

          <p className="gaps-clear">
            {confirmClear ? (
              <>
                Remove all imported games from this browser? Your repertoire progress stays as it is.{' '}
                <button type="button" data-testid="gaps-clear-confirm" onClick={clear}>Yes, clear imported games</button>{' '}
                <button type="button" data-testid="gaps-clear-cancel" onClick={() => setConfirmClear(false)}>Cancel</button>
              </>
            ) : (
              <button type="button" data-testid="gaps-clear" onClick={() => setConfirmClear(true)}>Clear imported games</button>
            )}
          </p>
        </>
      )}
    </section>
  )
}
