import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { arrowSpecs, lineRows, type LineRow } from './linesView'
import type { Color, PieceSymbol, PromotionPiece, Square } from '../chess/game'
import { BOOK_REPLY_DELAY_MS, GameSession, type EngineRecovery, type FeedbackState, type TopLinesState } from '../coach/session'
import type { TopLinesResult } from '../coach/topLines'
import { parseBotMode, parseEngineFault } from '../coach/testMode'
import { createBrowserEngine } from '../engine/browser'
import { parseExplorerLink } from '../route'
import type { EcoNames } from '../openings/eco'
import { injectFaults } from '../engine/faults'
import { ENGINE_ELO_STEP } from '../engine/strength'
import type { Sentence } from '../coach/templates'
import { coachCardFor, lineIdeaFor, sourcesForPosition } from '../coach/coachNotes'
import { ideasForPanel, lineNoteFor } from '../ideas/panel'
import type { Source } from '../ideas/schema'
import { Board } from './Board'
import { evalAria, evalLabel, leader, whiteShare, type BarEval } from './evalBar'
import { GlossaryText } from './GlossaryText'
import { cardSlots, LABEL_META, moveName, NOT_EVALUATED_META, type LabelMeta } from './feedbackView'
import { buildMoveRows } from './moveList'
import { BookIcon, ChevronIcon, MoveIcon, NavIcon } from './icons'
import { ANALYSIS_KEY, formatDepthHeader, nextTab, openingStripText, PANEL_TABS, parseAnalysisPref, type PanelTab } from './enginePanel'
import { Figurine, FigurineText } from './figurine'
import { exploreSource, exploreView, uciToMove, type BoardMove } from './exploreView'
import { describeResult, kingSquare, parsePlacement, pieceGlyph } from './view'
import './board.css'

const PROMOTION_CHOICES: { piece: PromotionPiece; label: string }[] = [
  { piece: 'q', label: 'Queen' },
  { piece: 'r', label: 'Rook' },
  { piece: 'b', label: 'Bishop' },
  { piece: 'n', label: 'Knight' },
]

const CAPTURE_ORDER: PieceSymbol[] = ['q', 'r', 'b', 'n', 'p']

function colorName(c: Color): string {
  return c === 'w' ? 'White' : 'Black'
}

const BOT_REPLIES_KEY = 'gambit-grounds.botReplies'

/** Bot replies are on unless the user switched them off (persisted in localStorage, T-218). */
function readBotRepliesPref(): boolean {
  try {
    return window.localStorage.getItem(BOT_REPLIES_KEY) !== 'off'
  } catch {
    return true
  }
}

function writeBotRepliesPref(on: boolean): void {
  try {
    window.localStorage.setItem(BOT_REPLIES_KEY, on ? 'on' : 'off')
  } catch {
    // storage unavailable: the choice lasts until reload
  }
}

function readAnalysisPref(): boolean {
  try {
    return parseAnalysisPref(window.localStorage.getItem(ANALYSIS_KEY))
  } catch {
    return true
  }
}

function writeAnalysisPref(on: boolean): void {
  try {
    window.localStorage.setItem(ANALYSIS_KEY, on ? 'on' : 'off')
  } catch {
    // storage unavailable: the choice lasts until reload
  }
}

const ARROWS_KEY = 'gambit-grounds.arrows'

function readArrowsPref(): boolean {
  try {
    return window.localStorage.getItem(ARROWS_KEY) !== 'off'
  } catch {
    return true
  }
}

function writeArrowsPref(on: boolean): void {
  try {
    window.localStorage.setItem(ARROWS_KEY, on ? 'on' : 'off')
  } catch {
    // storage unavailable: the choice lasts until reload
  }
}

/** Original SVG arrows over the board (best line prominent, the others subtle). */
function LineArrows({ rows, bottom }: { rows: LineRow[]; bottom: Color }) {
  const arrows = arrowSpecs(rows, bottom)
  return (
    <svg className="line-arrows" viewBox="0 0 8 8" aria-hidden="true" data-testid="line-arrows" focusable="false">
      <defs>
        <marker id="arrowhead-best" viewBox="0 0 4 4" refX="2.4" refY="2" markerWidth="0.9" markerHeight="0.9" orient="auto">
          <path d="M0.3,0.3 L3.8,2 L0.3,3.7 z" fill="#2fa84f" fillOpacity="0.85" stroke="#2fa84f" strokeOpacity="0.85" strokeWidth="0.5" strokeLinejoin="round" />
        </marker>
        <marker id="arrowhead-alt" viewBox="0 0 4 4" refX="2.4" refY="2" markerWidth="0.7" markerHeight="0.7" orient="auto">
          <path d="M0.3,0.3 L3.8,2 L0.3,3.7 z" fill="#e6c35c" fillOpacity="0.55" stroke="#e6c35c" strokeOpacity="0.55" strokeWidth="0.5" strokeLinejoin="round" />
        </marker>
      </defs>
      {[...arrows].reverse().map((a) => (
        <line
          key={a.uci}
          data-testid={a.best ? 'arrow-best' : 'arrow-alt'}
          data-uci={a.uci}
          x1={a.x1}
          y1={a.y1}
          x2={a.x2}
          y2={a.y2}
          stroke={a.best ? '#2fa84f' : '#e6c35c'}
          strokeOpacity={a.best ? 0.85 : 0.55}
          strokeWidth={a.best ? 0.14 : 0.09}
          strokeLinecap="round"
          markerEnd={`url(#arrowhead-${a.best ? 'best' : 'alt'})`}
        />
      ))}
    </svg>
  )
}

function createSession(): GameSession {
  const search = typeof window === 'undefined' ? '' : window.location.search
  // Test-only fault injection (?testEngineFault=...); off by default.
  const fault = parseEngineFault(search)
  const wrap = fault ? injectFaults(fault) : undefined
  // Two engines (two workers, T-215): one for analyses, one for bot moves, so
  // the bot reply never waits for feedback or advance analysis; book replies
  // are paced like engine replies (D21).
  return new GameSession({
    createEngine: () => createBrowserEngine(undefined, undefined, wrap),
    createBotEngine: () => createBrowserEngine(undefined, undefined, wrap),
    bookReplyDelayMs: BOOK_REPLY_DELAY_MS,
    mode: parseBotMode(search),
    botReplies: typeof window === 'undefined' ? true : readBotRepliesPref(),
    // Top-3 engine lines (T-222): searched on the analysis engine after
    // feedback and advance analysis, stopped as soon as those need it.
    topLines: true,
    // The Analysis switch is remembered across reloads (T-302).
    analysisOn: typeof window === 'undefined' ? true : readAnalysisPref(),
  })
}

/** The session lives for the page; React re-renders on every session change. */
function useGameSession(): GameSession {
  const [store] = useState(() => {
    const session = createSession()
    return {
      session,
      subscribe: (cb: () => void) => session.subscribe(cb),
      version: () => session.getVersion(),
    }
  })
  const { session } = store
  useSyncExternalStore(store.subscribe, store.version)
  useEffect(() => {
    session.start()
    return () => session.stop()
  }, [session])
  return session
}

/** The M2b eval-bar preference is retired (T-220: the bar is always on); clear a stale value. */
function clearOldEvalBarPref(): void {
  try {
    window.localStorage.removeItem('gambit-grounds.evalBar')
  } catch {
    // storage unavailable: nothing to clear
  }
}

/** Vertical bar beside the board (T-216). White's segment grows from White's side. */
function EvalBar({ value, bottom }: { value: BarEval | null; bottom: Color }) {
  const share = value ? whiteShare(value) : 50
  const who = value ? leader(value) : null
  const label = value ? evalLabel(value) : '-'
  // The number sits at the winning side's end; equal and unknown sit at White's end.
  const labelSide: Color = who ?? 'w'
  const at = (c: Color) => (c === bottom ? 'bottom' : 'top')
  return (
    <div
      className="eval-bar"
      role="img"
      aria-label={evalAria(value)}
      data-testid="eval-bar"
      data-state={value ? 'ready' : 'none'}
      data-white-share={share.toFixed(1)}
      data-bottom={bottom}
    >
      <div className={`eval-white from-${at('w')}`} style={{ height: `${share}%` }} data-testid="eval-bar-white" />
      <span
        className={`eval-label at-${at(labelSide)} ${labelSide === 'w' ? 'on-white' : 'on-black'}`}
        data-testid="eval-bar-label"
        aria-hidden="true"
      >
        {label}
      </span>
    </div>
  )
}

function feedbackMeta(f: FeedbackState): LabelMeta | null {
  if (f.state !== 'ready') return null
  return f.feedback.kind === 'evaluated' ? LABEL_META[f.feedback.label] : NOT_EVALUATED_META
}

export function GamePage() {
  const session = useGameSession()
  const game = session.game

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return
      const t = e.target as HTMLElement | null
      if (t && (t.closest('input, select, textarea, [contenteditable]') || t.closest('[role="dialog"]'))) return
      const g = session.game
      if (e.key === 'ArrowLeft') session.stepView(-1)
      else if (e.key === 'ArrowRight') session.stepView(1)
      else if (e.key === 'Home') session.jumpTo(0)
      else if (e.key === 'End') session.jumpTo(g.length)
      else return
      e.preventDefault()
      setSelected(null)
      setPending(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [session])

  const [flipped, setFlipped] = useState(false)
  const [linkNotice, setLinkNotice] = useState<string | null>(null)
  // Deep link (T-506, format in src/route.ts): applied on open and on every hash change.
  useEffect(() => {
    const apply = () => {
      const link = parseExplorerLink(window.location.hash)
      if (link.kind === 'none') return
      const fail = () => {
        session.newGame('w')
        setLinkNotice('That line could not be opened (a move is not legal or the link is malformed), so the Explorer starts from the beginning.')
      }
      if (link.kind === 'invalid') return fail()
      // Without `side`, the user plays the side to move after the line.
      const color: Color = link.side ?? (link.sans.length % 2 === 0 ? 'w' : 'b')
      if (session.loadLine(color, link.sans)) setLinkNotice(null)
      else fail()
      setFlipped(false)
      setSelected(null)
      setPending(null)
    }
    apply()
    window.addEventListener('hashchange', apply)
    return () => window.removeEventListener('hashchange', apply)
  }, [session])
  useEffect(clearOldEvalBarPref, [])
  const [selected, setSelected] = useState<Square | null>(null)
  const [pending, setPending] = useState<{ from: Square; to: Square } | null>(null)

  const playerColor = session.userColor
  const status = game.status()
  const result = describeResult(status)
  const atStart = game.ply === 0
  const atLatest = game.ply === game.length
  // One rule for the live end and earlier positions (T-217): a move at an
  // earlier position branches (the later moves are discarded).
  const canMoveHere = session.canMoveAt(game.ply)
  const interactive = canMoveHere && pending === null
  const bottom: Color = flipped ? (playerColor === 'w' ? 'b' : 'w') : playerColor

  const placement = parsePlacement(game.fen())
  const targets = selected && interactive ? game.legalMoves(selected) : []
  const history = game.moves()
  const last = game.ply > 0 ? history[game.ply - 1] : null
  const checkSquare = game.inCheck() ? kingSquare(placement, game.turn()) : null
  const captured = game.captured()
  const botStatus = session.botStatus()

  const attemptMove = (from: Square, to: Square) => {
    if (!interactive) return
    const options = game.legalMoves(from).filter((m) => m.to === to)
    if (options.length === 0) {
      setSelected(null) // illegal: piece snaps back
      return
    }
    if (options.some((m) => m.promotion)) {
      setPending({ from, to })
      return
    }
    session.userMove({ from, to })
    setSelected(null)
  }

  // Engine suggestions (T-224): only for the shown position, never in the bot's turn.
  const linesVisible = session.topLinesVisible()
  const linesResult = linesVisible ? session.topLinesFor(game.fen()) : null
  const lineRowsNow = linesResult && linesResult.fen === game.fen() ? lineRows(linesResult) : []
  const [arrowsOn, setArrowsOnState] = useState(readArrowsPref)
  const setArrowsOn = (on: boolean) => {
    setArrowsOnState(on)
    writeArrowsPref(on)
  }
  const setAnalysisOn = (on: boolean) => {
    session.setAnalysisOn(on)
    writeAnalysisPref(on)
  }
  const ecoNames = useEcoNames()
  const openingText = openingStripText(game.ply, ecoNames?.lookup(game.fen())?.name ?? null)
  const [tab, setTab] = useState<PanelTab>('analysis')
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const toggleExpanded = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  const playLine = (r: LineRow) => {
    if (!interactive) return
    session.userMove({ from: r.from, to: r.to, promotion: r.promotion })
    setSelected(null)
  }

  const completePromotion = (promotion: PromotionPiece) => {
    if (!pending) return
    session.userMove({ from: pending.from, to: pending.to, promotion })
    setPending(null)
    setSelected(null)
  }

  const cancelPromotion = () => {
    setPending(null)
    setSelected(null)
  }

  const ownPiece = (sq: Square): boolean => placement.get(sq)?.color === game.turn()

  const activate = (sq: Square) => {
    if (!interactive) return
    if (selected && targets.some((m) => m.to === sq)) {
      attemptMove(selected, sq)
    } else if (ownPiece(sq)) {
      setSelected(sq)
    } else {
      setSelected(null)
    }
  }

  const newGame = (color: Color) => {
    session.newGame(color)
    setFlipped(false)
    setSelected(null)
    setPending(null)
  }

  const jumpTo = (ply: number) => {
    session.jumpTo(ply)
    setSelected(null)
    setPending(null)
  }

  const undo = () => {
    session.undo()
    setSelected(null)
    setPending(null)
  }

  const resign = () => {
    session.resign()
    setSelected(null)
    setPending(null)
  }

  const setBotReplies = (on: boolean) => {
    session.setBotReplies(on)
    writeBotRepliesPref(on)
    setSelected(null)
    setPending(null)
  }

  const topColor: Color = bottom === 'w' ? 'b' : 'w'
  const rows = buildMoveRows(game.sanHistory(), (ply) => {
    const fb = session.feedbackFor(ply)
    return fb?.state === 'ready' && fb.feedback.kind === 'evaluated' ? fb.feedback.label : null
  })
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Keep the current move visible inside the scrolling list (without scrolling the page).
    const box = listRef.current
    if (!box) return
    if (game.ply === 0) {
      box.scrollTop = 0
      return
    }
    const cur = box.querySelector<HTMLElement>('[aria-current="step"]')
    if (!cur) return
    const b = box.getBoundingClientRect()
    const c = cur.getBoundingClientRect()
    if (c.top < b.top) box.scrollTop -= b.top - c.top
    else if (c.bottom > b.bottom) box.scrollTop += c.bottom - b.bottom
  }, [game.ply, game.length])

  const strip = (color: Color) => {
    const pieces = [...captured[color]].sort(
      (a, b) => CAPTURE_ORDER.indexOf(a) - CAPTURE_ORDER.indexOf(b),
    )
    const lost: Color = color === 'w' ? 'b' : 'w'
    // Bot mode: "You" / "Bot (Elo)"; manual mode (and the test bots) show the colour names.
    const label =
      session.coaching && !session.manual
        ? color === playerColor
          ? 'You'
          : `Bot (${session.elo})`
        : colorName(color)
    return (
      <div
        className="player-strip"
        data-testid={`player-${color}`}
        role="group"
        aria-label={`${colorName(color)} player`}
      >
        <span className="player-name" data-testid={`player-name-${color}`}>
          {label}
        </span>
        <span
          className="captured"
          data-testid={`captured-by-${color}`}
          aria-label={`Pieces captured by ${colorName(color)}: ${pieces.length === 0 ? 'none' : pieces.join(' ')}`}
          role="img"
        >
          {pieces.map((p, i) => (
            <span
              key={i}
              className={`piece small ${lost === 'w' ? 'white' : 'black'}`}
              data-piece={`${lost}${p}`}
              aria-hidden="true"
            >
              {pieceGlyph(p)}
            </span>
          ))}
        </span>
      </div>
    )
  }

  return (
    <div className="game">
      <h2 className="visually-hidden" tabIndex={-1} data-page-heading>
        Explorer
      </h2>
      {linkNotice && (
        <p className="bot-status error" role="status" data-testid="link-notice">
          {linkNotice}
        </p>
      )}
      <div className="board-column">
        {strip(topColor)}
        <div className="board-row">
          <EvalBar value={session.evalFor(game.fen())} bottom={bottom} />
          <div className="board-slot">
            <Board
              placement={placement}
              bottom={bottom}
              selected={selected}
              targets={targets}
              lastMove={last ? { from: last.from, to: last.to } : null}
              checkSquare={checkSquare}
              canPickUp={(sq) => interactive && ownPiece(sq)}
              onPickUp={setSelected}
              onActivate={activate}
              onDrop={attemptMove}
              onEscape={() => setSelected(null)}
            >
              {pending && (
                <PromotionPicker
                  color={game.turn()}
                  onPick={completePromotion}
                  onCancel={cancelPromotion}
                />
              )}
              {arrowsOn && lineRowsNow.length > 0 && <LineArrows rows={lineRowsNow} bottom={bottom} />}
            </Board>
          </div>
        </div>
        {strip(bottom)}
      </div>

      <aside className="side-panel">
        <Toolbar
          session={session}
          setBotReplies={setBotReplies}
          arrowsOn={arrowsOn}
          setArrowsOn={setArrowsOn}
          onFlip={() => setFlipped((f) => !f)}
          newGame={newGame}
          undo={undo}
          resign={resign}
        />

        <p className="turn" data-testid="turn-indicator" aria-live="polite">
          {status.over ? 'Game over' : `${colorName(game.turn())} to move`}
          {game.inCheck() && !status.over ? ' (check)' : ''}
        </p>

        <BotStatusLine status={botStatus} recovery={session.engineRecovery()} />

        {result && (
          <div className="game-over" role="status" data-testid="game-over">
            <strong data-testid="game-over-headline">{result.headline}</strong>
            <span>
              Result <span data-testid="game-over-result">{result.result}</span>, by{' '}
              <span data-testid="game-over-reason">{result.reason}</span>
            </span>
          </div>
        )}

        <section className="lines-box engine-panel" aria-label="Engine suggestions" data-testid="lines-box">
          <div className="panel-tabs" role="tablist" aria-label="Right panel" data-testid="panel-tabs">
            {PANEL_TABS.map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                id={`tab-${t}`}
                data-testid={`tab-${t}`}
                aria-selected={tab === t}
                aria-controls={`tabpanel-${t}`}
                tabIndex={tab === t ? 0 : -1}
                onClick={() => setTab(t)}
                onKeyDown={(e) => {
                  const to = nextTab(t, e.key)
                  if (!to) return
                  e.preventDefault()
                  setTab(to)
                  document.getElementById(`tab-${to}`)?.focus()
                }}
              >
                {t === 'analysis' ? 'Analysis' : 'Explore'}
              </button>
            ))}
            <button type="button" role="tab" className="tab-games" data-testid="tab-games" aria-selected="false" aria-disabled="true" tabIndex={-1} title="Games: coming later" onClick={(e) => e.preventDefault()}>
              Games
            </button>
          </div>

          <div role="tabpanel" id="tabpanel-analysis" aria-labelledby="tab-analysis" hidden={tab !== 'analysis'} data-testid="tabpanel-analysis">
            <div className="engine-header">
              <label className="switch">
                <input
                  type="checkbox"
                  role="switch"
                  data-testid="analysis-toggle"
                  checked={session.analysisOn}
                  aria-checked={session.analysisOn}
                  onChange={(e) => setAnalysisOn(e.target.checked)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      setAnalysisOn(!session.analysisOn)
                    }
                  }}
                />
                <span className="switch-track" aria-hidden="true">
                  <span className="switch-thumb" />
                </span>
                <span className="switch-label">Analysis</span>
              </label>
              <span className="engine-meta" data-testid="engine-meta" data-depth={linesResult?.depth ?? ''}>
                {session.analysisOn ? formatDepthHeader(lineRowsNow.length ? linesResult!.depth : null, session.engineName) : ''}
              </span>
            </div>
            <h2 className="visually-hidden">Engine suggestions</h2>
            {session.analysisOn ? (
              <ol className="lines-list" data-testid="lines-list" data-state={linesVisible ? (lineRowsNow.length ? 'ready' : 'searching') : 'hidden'}>
                {[0, 1, 2].map((i) => {
                  const r = linesVisible ? lineRowsNow[i] : undefined
                  if (!r) return <li key={i} className="line-row placeholder" data-testid={`line-row-${i}`} aria-hidden="true" />
                  const key = `${game.fen()}|${r.uci}`
                  const open = expanded.has(key)
                  const eval0 = r.eval.startsWith('-')
                  return (
                    <li
                      key={r.uci}
                      className={`line-row${open ? ' open' : ''}`}
                      data-testid={`line-row-${i}`}
                      data-dimmed={r.dimmed ? 'true' : 'false'}
                      data-uci={r.uci}
                    >
                      <span className={`line-eval ${eval0 ? 'neg' : 'pos'}`} data-testid={`line-eval-${i}`}>{r.eval}</span>
                      <button
                        type="button"
                        className="line-play"
                        data-testid={`line-play-${i}`}
                        disabled={!interactive}
                        aria-label={`Play ${r.san}: engine eval ${r.eval}, line ${r.text}`}
                        onClick={() => playLine(r)}
                      >
                        <span className="line-text" data-testid={`line-text-${i}`}>
                          <FigurineText text={open ? r.text : r.collapsed} />
                        </span>
                      </button>
                      <button
                        type="button"
                        className="line-chevron"
                        data-testid={`line-chevron-${i}`}
                        aria-expanded={open}
                        aria-label={open ? `Collapse line ${i + 1}` : `Expand line ${i + 1}`}
                        onClick={() => toggleExpanded(key)}
                      >
                        <ChevronIcon up={open} />
                      </button>
                    </li>
                  )
                })}
              </ol>
            ) : (
              <p className="note engine-off" data-testid="analysis-off">Analysis is off.</p>
            )}
            <p className="opening-strip" data-testid="opening-strip">
              <BookIcon />
              <span data-testid="opening-name">{openingText}</span>
            </p>
          </div>

          <div role="tabpanel" id="tabpanel-explore" aria-labelledby="tab-explore" hidden={tab !== 'explore'} data-testid="tabpanel-explore" tabIndex={0}>
            <ExplorePanel
              fen={game.fen()}
              disabled={!interactive}
              onPlay={(m) => {
                session.userMove(m)
                setSelected(null)
              }}
            />
          </div>
        </section>

        <nav aria-label="Moves" className="moves">
          <button
            type="button"
            className="move-start"
            data-testid="jump-start"
            aria-current={game.ply === 0 ? 'step' : undefined}
            onClick={() => jumpTo(0)}
          >
            Start position
          </button>
          <div className="move-scroll" ref={listRef}>
            <table className="move-table" data-testid="move-list">
              <caption className="visually-hidden">Moves</caption>
              <thead className="visually-hidden">
                <tr>
                  <th scope="col">Move</th>
                  <th scope="col">White</th>
                  <th scope="col">Black</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.moveNumber} data-testid={`move-row-${row.moveNumber}`}>
                    <th scope="row" className="move-number">
                      {row.moveNumber}.
                    </th>
                    {[row.white, row.black].map((m, i) => {
                      if (!m) return <td key={`empty-${i}`} className="move-cell" />
                      const fb = session.feedbackFor(m.ply)
                      const meta = fb ? feedbackMeta(fb) : null
                      return (
                        <td key={m.ply} className="move-cell">
                          <button
                            type="button"
                            className="move"
                            data-testid={`move-${m.ply}`}
                            aria-current={game.ply === m.ply ? 'step' : undefined}
                            aria-label={`Go to move ${row.moveNumber}${m.ply % 2 === 1 ? '.' : '...'} ${m.san}${meta ? `, ${meta.name}` : ''}`}
                            onClick={() => jumpTo(m.ply)}
                          >
                            <Figurine san={m.san} />
                          </button>
                          {meta && fb?.state === 'ready' && (
                            <span
                              className={`label-badge small ${meta.className}`}
                              data-testid={`move-label-${m.ply}`}
                              data-label={fb.feedback.kind === 'evaluated' ? fb.feedback.label : 'not-evaluated'}
                              title={meta.name}
                            >
                              <MoveIcon
                                label={fb.feedback.kind === 'evaluated' ? fb.feedback.label : null}
                                name={meta.name}
                              />
                            </span>
                          )}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="move-nav" role="group" aria-label="Move navigation" data-testid="move-nav">
            {(
              [
                ['first', 'First move', atStart, () => jumpTo(0)],
                ['prev', 'Previous move', atStart, () => jumpTo(game.ply - 1)],
                ['next', 'Next move', atLatest, () => jumpTo(game.ply + 1)],
                ['last', 'Last move', atLatest, () => jumpTo(game.length)],
              ] as const
            ).map(([id, name, disabled, go]) => (
              <button
                key={id}
                type="button"
                data-testid={`nav-${id}`}
                aria-label={name}
                title={name}
                disabled={disabled}
                onClick={go}
              >
                <NavIcon kind={id} />
              </button>
            ))}
          </div>
        </nav>

        {session.coaching && <FeedbackPanel session={session} />}
        {session.coaching && <LineNoteStrip fen={game.fen()} />}
        {session.coaching && <IdeasPanel fen={game.fen()} />}
      </aside>
      <TopLinesProbe fen={game.fen()} state={session.topLinesState(game.fen())} result={session.topLinesFor(game.fen())} />
    </div>
  )
}

/** Toolbar (T-223): the Bot replies switch, the flip button and the gear menu are the only extra controls. */
function Toolbar(props: {
  session: GameSession
  setBotReplies: (on: boolean) => void
  arrowsOn: boolean
  setArrowsOn: (on: boolean) => void
  onFlip: () => void
  newGame: (c: Color) => void
  undo: () => void
  resign: () => void
}) {
  const { session, setBotReplies } = props
  const [open, setOpen] = useState(false)
  const menuId = useId()
  const gearRef = useRef<HTMLButtonElement>(null)
  const close = () => {
    setOpen(false)
    gearRef.current?.focus()
  }
  // A press outside the menu closes it (focus stays where the user put it).
  const wrapRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])
  // Game actions close the menu and return focus to the gear button.
  const act = (fn: () => void) => {
    fn()
    close()
  }
  return (
    <div className="toolbar" data-testid="toolbar">
        {session.coaching && (
          <div className="bot-toggle">
            <label className="switch">
              <input
                type="checkbox"
                role="switch"
                data-testid="bot-replies-toggle"
                checked={session.botReplies}
                aria-checked={session.botReplies}
                aria-describedby="bot-replies-note"
                onChange={(e) => setBotReplies(e.target.checked)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    setBotReplies(!session.botReplies)
                  }
                }}
              />
              <span className="switch-track" aria-hidden="true">
                <span className="switch-thumb" />
              </span>
              <span className="switch-label">Bot replies</span>
            </label>{' '}
            <span className="bot-toggle-state" data-testid="bot-replies-state" aria-hidden="true">
              {session.botReplies ? 'On' : 'Off'}
            </span>
            <p id="bot-replies-note" className="note" data-testid="bot-replies-note">
              {session.botReplies
                ? 'On: the bot answers your moves.'
                : 'Off: you move both sides; every move gets feedback.'}
            </p>
          </div>
        )}

        <button type="button" data-testid="flip" aria-label="Flip board" title="Flip board" onClick={props.onFlip}>
          Flip
        </button>

        <div
          className="gear"
          ref={wrapRef}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && open) {
              e.stopPropagation()
              close()
            }
          }}
        >
          <button
            type="button"
            ref={gearRef}
            data-testid="gear"
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-controls={menuId}
            onClick={() => setOpen(!open)}
          >
            Settings
          </button>
          <div id={menuId} className="gear-menu" role="dialog" aria-label="Settings" data-testid="gear-menu" hidden={!open}>
            <fieldset className="new-game">
              <legend>New game</legend>
              <button type="button" data-testid="new-game-white" onClick={() => act(() => props.newGame('w'))}>
                Play as White
              </button>
              <button type="button" data-testid="new-game-black" onClick={() => act(() => props.newGame('b'))}>
                Play as Black
              </button>
            </fieldset>
            <div className="controls">
              <button type="button" data-testid="undo" onClick={() => act(props.undo)} disabled={!session.canUndo()}>
                Undo
              </button>
              <button type="button" data-testid="resign" onClick={() => act(props.resign)} disabled={!session.canResign()}>
                Resign
              </button>
            </div>
            <label className="arrows-setting">
              <input
                type="checkbox"
                data-testid="arrows-toggle"
                checked={props.arrowsOn}
                onChange={(e) => props.setArrowsOn(e.target.checked)}
              />{' '}
              Arrows
            </label>
            <GearStrength session={session} />
          </div>
        </div>
      </div>
  )
}

function GearStrength({ session }: { session: GameSession }) {
  return (
    <>
        {session.mode.kind === 'engine' && session.botReplies && (
          <div className="strength">
            <label htmlFor="elo-slider">
              Bot strength (approx. Elo): <output data-testid="elo-value" htmlFor="elo-slider">{session.elo}</output>
            </label>
            <input
              id="elo-slider"
              type="range"
              data-testid="elo-slider"
              min={session.eloRange.min}
              max={session.eloRange.max}
              step={ENGINE_ELO_STEP}
              value={session.elo}
              aria-valuetext={`about ${session.elo} (approximate)`}
              aria-describedby="elo-note"
              onChange={(e) => session.setElo(Number(e.target.value))}
            />
            <p id="elo-note" className="note" data-testid="elo-note">
              Approximate: Stockfish&apos;s own strength scale ({session.eloRange.min} to {session.eloRange.max}, roughly CCRL
              Blitz), not a Lichess or Chess.com rating. Applies from the bot&apos;s next move.
            </p>
          </div>
        )}
    </>
  )
}

/** Explore tab (T-303): book moves of the position from the explorer snapshot; a click plays the move. */
function ExplorePanel({ fen, disabled, onPlay }: { fen: string; disabled: boolean; onPlay: (m: BoardMove) => void }) {
  const view = exploreView(fen)
  return (
    <div className="explore" data-testid="explore">
      {view.rows.length === 0 ? (
        <p className="note" data-testid="explore-empty">No explorer data for this position</p>
      ) : (
        <ul className="explore-list" data-testid="explore-list">
          {view.rows.map((r) => (
            <li key={r.uci} className="explore-row" data-testid="explore-row" data-uci={r.uci}>
              <button
                type="button"
                className="explore-play"
                disabled={disabled}
                aria-label={`Play ${r.san}: ${r.games} games, ${r.percentText}`}
                onClick={() => onPlay(uciToMove(fen, r.uci))}
              >
                <span className="explore-san"><Figurine san={r.san} /></span>
                <span className="explore-games" data-testid="explore-games">{r.games.toLocaleString('en-US')}</span>
                <span className="explore-pct" data-testid="explore-pct">{r.percentText}</span>
                <span className="result-bar" role="img" aria-label={`White ${r.whitePct}%, draws ${r.drawPct}%, Black ${r.blackPct}%`}>
                  <span className="rb-w" style={{ width: `${r.whitePct}%` }}>{r.whitePct >= 12 ? `${r.whitePct}%` : ''}</span>
                  <span className="rb-d" style={{ width: `${r.drawPct}%` }}>{r.drawPct >= 12 ? `${r.drawPct}%` : ''}</span>
                  <span className="rb-b" style={{ width: `${r.blackPct}%` }}>{r.blackPct >= 12 ? `${r.blackPct}%` : ''}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="explore-source" data-testid="explore-source">{exploreSource()}</p>
    </div>
  )
}

/**
 * Test-only, hidden (T-222): the top-3 search state of the shown position as
 * data attributes, for the e2e tests. Nothing is visible; T-224 builds the
 * lines box.
 */
function TopLinesProbe({ fen, state, result }: { fen: string; state: TopLinesState; result: TopLinesResult | null }) {
  const lines = result ? result.lines.map((l) => `${l.uci}:${'cp' in l.score ? `cp${l.score.cp}` : `mate${l.score.mate}`}`).join(' ') : ''
  return <div hidden aria-hidden="true" data-testid="top-lines-probe" data-fen={fen} data-state={state} data-lines={lines} />
}

/** Sources as a small collapsed footnote (T-312): never in the main text. */
function SourceList({ sources, testId }: { sources: readonly Source[]; testId: string }) {
  if (sources.length === 0) return null
  return (
    <Disclosure label="Sources" testId={`${testId}-footnote`}>
      <ul className="idea-sources" data-testid={testId}>
        {sources.map((s, i) => (
          <li key={i}>
            Source:{' '}
            <a href={s.url} target="_blank" rel="noreferrer noopener">
              {s.attribution}
            </a>
            , read {s.accessed}. Licence: {s.licence}.
          </li>
        ))}
      </ul>
    </Disclosure>
  )
}

/** The Coach section of the feedback card (T-312): line idea, why, watch for, or the ifDeviates text. */
function CoachSection({ fenBefore, san }: { fenBefore: string; san: string }) {
  const card = coachCardFor(fenBefore, san)
  if (!card) return null
  return (
    <section className="coach-card" aria-label="Coach" data-testid="coach-card" data-kind={card.why ? 'note' : card.ifDeviates ? 'deviation' : 'line'}>
      <h3>Coach</h3>
      <p data-testid="coach-line-idea">
        <strong>The plan:</strong> {card.lineIdea}
      </p>
      {card.why && (
        <p data-testid="coach-why">
          <strong>Why:</strong> {card.why}
        </p>
      )}
      {card.watchFor && (
        <p data-testid="coach-watch">
          <strong>Watch for:</strong> {card.watchFor}
        </p>
      )}
      {card.ifDeviates && (
        <p data-testid="coach-deviates">
          <strong>Compared with {card.deviatesFrom.join(' or ')}:</strong> {card.ifDeviates}
        </p>
      )}
      {card.commonMistakes.length > 0 && (
        <div data-testid="coach-mistakes">
          <strong>Common mistakes:</strong>
          <ul>
            {card.commonMistakes.map((m) => (
              <li key={m.move} data-testid={`coach-mistake-${m.move}`}>
                <strong>{m.move}</strong>
                {m.margin && (
                  <>
                    {' '}
                    (margin vs {san}: <span data-testid={`coach-mistake-margin-${m.move}`}>{m.margin}</span>)
                  </>
                )}
                : {m.text}
              </li>
            ))}
          </ul>
        </div>
      )}
      <SourceList sources={card.sources} testId="coach-sources" />
    </section>
  )
}

/** "Ideas in this position" (T-213): plans from data/ideas for the viewed position. */
function IdeasPanel({ fen }: { fen: string }) {
  const ideas = ideasForPanel(fen)
  return (
    <section className="ideas" aria-labelledby="ideas-heading" data-testid="ideas-panel" data-count={ideas.length}>
      <h2 id="ideas-heading">Ideas in this position</h2>
      {ideas.length === 0 ? (
        <p className="muted" data-testid="ideas-empty">
          No plan is known for this position.
        </p>
      ) : (
        <ul>
          {ideas.map((idea) => (
            <li key={idea.id} data-testid="idea" data-idea-id={idea.id}>
              <strong>{idea.side === 'white' ? 'White' : 'Black'}:</strong> {idea.plan}
              <SourceList sources={idea.sources} testId="idea-sources" />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** "Line note" (T-213): shown only when the viewed position has a note. */
function LineNoteStrip({ fen }: { fen: string }) {
  const idea = lineIdeaFor(fen)
  if (idea) {
    // A position with a coach note: its long-term idea in coach voice (T-312).
    return (
      <section className="line-note" aria-labelledby="line-note-heading" data-testid="line-note" data-note-id="coach">
        <h2 id="line-note-heading">Line note</h2>
        <p data-testid="line-note-text">{idea}</p>
        <SourceList sources={sourcesForPosition(fen)} testId="line-note-sources" />
      </section>
    )
  }
  const note = lineNoteFor(fen)
  if (!note) return null
  return (
    <section className="line-note" aria-labelledby="line-note-heading" data-testid="line-note" data-note-id={note.id}>
      <h2 id="line-note-heading">Line note</h2>
      <p data-testid="line-note-text">{note.note}</p>
      {note.deviations.length > 0 && (
        <ul>
          {note.deviations.map((d, i) => (
            <li key={i}>
              If {d.san}: {d.note}
            </li>
          ))}
        </ul>
      )}
      <SourceList sources={note.sources} testId="line-note-sources" />
    </section>
  )
}

function BotStatusLine({ status, recovery }: { status: ReturnType<GameSession['botStatus']>; recovery: EngineRecovery | null }) {
  switch (status.kind) {
    case 'error':
      return (
        <p className="bot-status error" role="alert" data-testid="bot-status" data-status="error" data-recovery={recovery ?? 'none'}>
          Engine error: {status.message}.{' '}
          {recovery === 'restarting'
            ? 'Restarting the engine; this message goes away once it answers. New game also restarts it.'
            : recovery === 'needs-action'
              ? 'The engine did not restart. Your next move, Undo or New game tries again.'
              : 'Start a new game to try again.'}
        </p>
      )
    case 'thinking':
      return (
        <p className="bot-status" role="status" data-testid="bot-status" data-status="thinking">
          Bot is thinking&hellip;
        </p>
      )
    case 'manual':
      return (
        <p className="bot-status" role="status" data-testid="bot-status" data-status="manual">
          Bot replies are off: you move both sides.
        </p>
      )
    case 'your-move':
      return (
        <p className="bot-status" role="status" data-testid="bot-status" data-status="your-move">
          Your move.
        </p>
      )
    case 'script-finished':
      return (
        <p className="bot-status" role="status" data-testid="bot-status" data-status="script-finished">
          Test script finished: the bot has no more scripted moves.
        </p>
      )
    default:
      return null
  }
}

/**
 * The full opening-name dataset (T-204) is large, so it is loaded lazily and
 * kept out of the initial bundle; null until the chunk has loaded.
 */
function useEcoNames(): EcoNames | null {
  const [names, setNames] = useState<EcoNames | null>(null)
  useEffect(() => {
    let live = true
    import('../openings/eco')
      .then((m) => {
        if (live) setNames(m.ecoNames)
      })
      .catch(() => {
        // No dataset names if the chunk cannot load; the book status still works.
      })
    return () => {
      live = false
    }
  }, [])
  return names
}

function FeedbackPanel({ session }: { session: GameSession }) {
  const ply = session.feedbackPly()
  const book = session.bookStatus()
  const ecoNames = useEcoNames()
  // Dataset name of the shown position, for positions the Vienna book does not name.
  const dataset = book.kind === 'none' ? ecoNames?.lookup(session.game.fen()) ?? null : null
  const bookLine =
    book.kind === 'start'
      ? 'Opening: starting position'
      : book.kind === 'book'
        ? `Opening: ${book.name}`
        : 'No book data for this line'
  const fb = ply === null ? null : session.feedbackFor(ply)
  const san = ply === null ? '' : session.game.sanHistory()[ply - 1]
  // Manual mode (T-218): both sides get feedback, so the card says which side moved.
  const side = session.manual && ply !== null ? `${colorName(session.game.moves()[ply - 1].color)}: ` : ''
  const name = ply === null ? '' : `${side}${moveName(ply, san)}`
  const meta = fb ? feedbackMeta(fb) : null
  const state = fb === null ? 'none' : fb.state === 'ready' ? (fb.feedback.kind === 'evaluated' ? fb.feedback.label : 'not-evaluated') : fb.state

  return (
    <section
      className="feedback"
      aria-labelledby="feedback-heading"
      aria-live="polite"
      aria-busy={fb?.state === 'pending'}
      data-testid="feedback"
      data-state={state}
      data-eco={ecoNames ? 'ready' : 'loading'}
    >
      <h2 id="feedback-heading">Move feedback</h2>
      <p className="book-status" data-testid="book-status">
        {bookLine}
      </p>
      {dataset && (
        <p className="book-status" data-testid="dataset-opening">
          Opening (Lichess dataset): {dataset.name} ({dataset.eco})
        </p>
      )}
      {fb === null && <p className="muted">Make a move to get feedback.</p>}
      {fb?.state === 'pending' && (
        <p className="muted" data-testid="feedback-pending">
          Analysing {name}&hellip;
        </p>
      )}
      {fb?.state === 'error' && (
        <p className="muted" data-testid="feedback-error">
          {name}: no feedback (engine error).
        </p>
      )}
      {fb?.state === 'ready' && meta && (
        <>
          <p className="feedback-head">
            <span className={`label-badge ${meta.className}`} aria-hidden="true">
              {meta.symbol}
            </span>
            <strong data-testid="feedback-label">{meta.name}</strong>
            <span data-testid="feedback-move">{name}</span>
          </p>
          {fb.feedback.kind === 'evaluated' && fb.feedback.opening && (
            <p data-testid="feedback-opening">Opening: {fb.feedback.opening}</p>
          )}
          <FeedbackBody key={ply} sentences={fb.feedback.sentences} engineDetails={fb.feedback.engineDetails} />
          {ply !== null && <CoachSection key={`coach-${ply}`} fenBefore={session.game.moves()[ply - 1].before} san={san} />}
        </>
      )}
    </section>
  )
}

/**
 * Card body (T-208), slots from `cardSlots` (see REASON_PRIORITY in
 * feedbackView.ts): a small book-data line, exactly one reason sentence, an
 * "Idea" line (only when an idea sentence exists), at most one better
 * alternative (its engine line is already capped at 3 moves by the
 * template), a collapsed "More about this move" region with every other
 * sentence (so nothing is lost), and the long engine line only inside a
 * collapsed "Engine details" section.
 */
export function FeedbackBody(props: { sentences: Sentence[]; engineDetails: Sentence | null }) {
  const slots = cardSlots(props.sentences)
  return (
    <>
      <div data-testid="feedback-text">
        {slots.book.length > 0 && (
          <p className="muted" data-testid="feedback-book">
            <GlossaryText text={slots.book.map((s) => s.text).join(' ')} />
          </p>
        )}
        {slots.reason && (
          <p className="feedback-reason" data-testid="feedback-reason">
            <GlossaryText text={slots.reason.text} />
          </p>
        )}
        {slots.idea && (
          <p data-testid="feedback-idea">
            <strong>Idea:</strong> <GlossaryText text={slots.idea.text} />
          </p>
        )}
        {slots.alternative && (
          <p data-testid="feedback-alternative">
            <GlossaryText text={slots.alternative.text} />
          </p>
        )}
        {slots.more.length > 0 && (
          <Disclosure label="More about this move" testId="feedback-more">
            <ul className="feedback-more-list">
              {slots.more.map((s, i) => (
                <li key={i}>
                  <GlossaryText text={s.text} />
                </li>
              ))}
            </ul>
          </Disclosure>
        )}
      </div>
      {props.engineDetails && (
        <Disclosure label="Engine details" testId="engine-details">
          <p>{props.engineDetails.text}</p>
        </Disclosure>
      )}
    </>
  )
}

/** A collapsed-by-default section with a keyboard-operable toggle button (aria-expanded / aria-controls). */
function Disclosure(props: { label: string; testId: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const bodyId = useId()
  return (
    <div className="disclosure" data-testid={props.testId}>
      <button
        type="button"
        className="engine-details-toggle"
        data-testid={`${props.testId}-toggle`}
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen(!open)}
      >
        {props.label}
      </button>
      <div id={bodyId} role="region" aria-label={props.label} data-testid={`${props.testId}-body`} hidden={!open}>
        {props.children}
      </div>
    </div>
  )
}

function PromotionPicker(props: {
  color: Color
  onPick: (p: PromotionPiece) => void
  onCancel: () => void
}) {
  const first = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    first.current?.focus()
  }, [])
  return (
    <div
      className="promotion"
      role="dialog"
      aria-label="Choose promotion piece"
      data-testid="promotion-picker"
      onKeyDown={(e) => {
        if (e.key === 'Escape') props.onCancel()
      }}
    >
      {PROMOTION_CHOICES.map((c, i) => (
        <button
          key={c.piece}
          ref={i === 0 ? first : undefined}
          type="button"
          data-testid={`promote-${c.piece}`}
          aria-label={c.label}
          onClick={() => props.onPick(c.piece)}
        >
          <span className={`piece ${props.color === 'w' ? 'white' : 'black'}`} aria-hidden="true">
            {pieceGlyph(c.piece)}
          </span>
          <span className="promo-label">{c.label}</span>
        </button>
      ))}
      <button type="button" data-testid="promote-cancel" onClick={props.onCancel}>
        Cancel
      </button>
    </div>
  )
}
