import { useEffect, useRef, useState } from 'react'
import { Game } from '../chess/game'
import type { Color, PieceSymbol, PromotionPiece, Square } from '../chess/game'
import { Board } from './Board'
import {
  describeResult,
  kingSquare,
  movePairs,
  parsePlacement,
  pieceGlyph,
} from './view'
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

export function GamePage() {
  // Game is a mutable class; `rev` forces a re-render after each mutation.
  const [game, setGame] = useState(() => new Game())
  const [, setRev] = useState(0)
  const refresh = () => setRev((r) => r + 1)

  // Until the bot arrives (T-107) one human plays both sides; `playerColor`
  // decides the default orientation and who resigns.
  const [playerColor, setPlayerColor] = useState<Color>('w')
  const [flipped, setFlipped] = useState(false)
  const [selected, setSelected] = useState<Square | null>(null)
  const [pending, setPending] = useState<{ from: Square; to: Square } | null>(null)

  const status = game.status()
  const result = describeResult(status)
  const atLatest = game.ply === game.length
  const interactive = !status.over && atLatest && pending === null
  const bottom: Color = flipped ? (playerColor === 'w' ? 'b' : 'w') : playerColor

  const placement = parsePlacement(game.fen())
  const targets = selected && interactive ? game.legalMoves(selected) : []
  const history = game.moves()
  const last = game.ply > 0 ? history[game.ply - 1] : null
  const checkSquare = game.inCheck() ? kingSquare(placement, game.turn()) : null
  const captured = game.captured()
  const canUndo = game.ply > 0 || status.over

  const attemptMove = (from: Square, to: Square) => {
    const options = game.legalMoves(from).filter((m) => m.to === to)
    if (options.length === 0) {
      setSelected(null) // illegal: piece snaps back
      return
    }
    if (options.some((m) => m.promotion)) {
      setPending({ from, to })
      return
    }
    game.move({ from, to })
    setSelected(null)
    refresh()
  }

  const completePromotion = (promotion: PromotionPiece) => {
    if (!pending) return
    game.move({ from: pending.from, to: pending.to, promotion })
    setPending(null)
    setSelected(null)
    refresh()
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
    setGame(new Game())
    setPlayerColor(color)
    setFlipped(false)
    setSelected(null)
    setPending(null)
  }

  const jumpTo = (ply: number) => {
    game.jumpTo(ply)
    setSelected(null)
    setPending(null)
    refresh()
  }

  const undo = () => {
    game.undo()
    setSelected(null)
    setPending(null)
    refresh()
  }

  const resign = () => {
    game.resign(playerColor)
    setSelected(null)
    refresh()
  }

  const topColor: Color = bottom === 'w' ? 'b' : 'w'
  const pairs = movePairs(game.sanHistory())

  const strip = (color: Color) => {
    const pieces = [...captured[color]].sort(
      (a, b) => CAPTURE_ORDER.indexOf(a) - CAPTURE_ORDER.indexOf(b),
    )
    const lost: Color = color === 'w' ? 'b' : 'w'
    return (
      <div
        className="player-strip"
        data-testid={`player-${color}`}
        role="group"
        aria-label={`${colorName(color)} player`}
      >
        <span className="player-name">{colorName(color)}</span>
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
      <div className="board-column">
        {strip(topColor)}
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
        </Board>
        {strip(bottom)}
      </div>

      <aside className="side-panel">
        <p className="turn" data-testid="turn-indicator" aria-live="polite">
          {status.over ? 'Game over' : `${colorName(game.turn())} to move`}
          {game.inCheck() && !status.over ? ' (check)' : ''}
        </p>

        {result && (
          <div className="game-over" role="status" data-testid="game-over">
            <strong data-testid="game-over-headline">{result.headline}</strong>
            <span>
              Result <span data-testid="game-over-result">{result.result}</span>, by{' '}
              <span data-testid="game-over-reason">{result.reason}</span>
            </span>
          </div>
        )}

        {!atLatest && (
          <p className="viewing" data-testid="viewing-earlier">
            Viewing an earlier position.{' '}
            <button type="button" data-testid="jump-latest" onClick={() => jumpTo(game.length)}>
              Back to latest
            </button>
          </p>
        )}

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
          <ol data-testid="move-list">
            {pairs.map((row) => (
              <li key={row.number} data-testid={`move-row-${row.number}`}>
                <span className="move-number">{row.number}.</span>
                {[row.white, row.black].map((m, i) =>
                  m ? (
                    <button
                      key={m.ply}
                      type="button"
                      className="move"
                      data-testid={`move-${m.ply}`}
                      aria-current={game.ply === m.ply ? 'step' : undefined}
                      aria-label={`Go to move ${row.number}${i === 0 ? '.' : '...'} ${m.san}`}
                      onClick={() => jumpTo(m.ply)}
                    >
                      {m.san}
                    </button>
                  ) : (
                    <span key={`empty-${i}`} className="move" />
                  ),
                )}
              </li>
            ))}
          </ol>
        </nav>

        <div className="controls">
          <button type="button" data-testid="undo" onClick={undo} disabled={!canUndo}>
            Undo
          </button>
          <button type="button" data-testid="flip" onClick={() => setFlipped((f) => !f)}>
            Flip board
          </button>
          <button
            type="button"
            data-testid="resign"
            onClick={resign}
            disabled={status.over || !atLatest}
          >
            Resign
          </button>
        </div>

        <fieldset className="new-game">
          <legend>New game</legend>
          <button type="button" data-testid="new-game-white" onClick={() => newGame('w')}>
            Play as White
          </button>
          <button type="button" data-testid="new-game-black" onClick={() => newGame('b')}>
            Play as Black
          </button>
        </fieldset>
      </aside>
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
