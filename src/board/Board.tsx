import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import type { Color, LegalMove, Square } from '../chess/game'
import {
  displaySquares,
  isLightSquare,
  pieceGlyph,
  pieceName,
  squareFromPoint,
  type BoardPiece,
} from './view'

export interface BoardProps {
  placement: Map<Square, BoardPiece>
  /** Colour shown at the bottom of the board. */
  bottom: Color
  selected: Square | null
  /** Legal moves from the selected square. */
  targets: LegalMove[]
  lastMove: { from: Square; to: Square } | null
  checkSquare: Square | null
  /** Whether the piece on `sq` may be picked up right now. */
  canPickUp: (sq: Square) => boolean
  /** Piece picked up (pointer down on a movable piece). */
  onPickUp: (sq: Square) => void
  /** Click or keyboard activation of a square. */
  onActivate: (sq: Square) => void
  /** Piece dragged from one square and dropped on another. */
  onDrop: (from: Square, to: Square) => void
  onEscape: () => void
  children?: ReactNode
}

interface DragState {
  from: Square
  piece: BoardPiece
  x: number
  y: number
  moved: boolean
}

const DRAG_THRESHOLD_PX = 4

export function Board(props: BoardProps) {
  const { placement, bottom, selected, targets, lastMove, checkSquare } = props
  const boardRef = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<DragState | null>(null)
  const [focusSq, setFocusSq] = useState<Square>('e2')
  const start = useRef({ x: 0, y: 0, moved: false })
  const latest = useRef(props)
  useEffect(() => {
    latest.current = props
  })

  const dragFrom = drag?.from ?? null
  useEffect(() => {
    if (!dragFrom) return
    const onMove = (e: PointerEvent) => {
      if (
        !start.current.moved &&
        Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > DRAG_THRESHOLD_PX
      ) {
        start.current.moved = true
      }
      const moved = start.current.moved
      setDrag((d) => (d ? { ...d, x: e.clientX, y: e.clientY, moved } : d))
    }
    const onUp = (e: PointerEvent) => {
      const rect = boardRef.current?.getBoundingClientRect()
      const moved = start.current.moved
      setDrag(null)
      if (!moved || !rect) return
      const to = squareFromPoint(e.clientX, e.clientY, rect, latest.current.bottom)
      if (to && to !== dragFrom) latest.current.onDrop(dragFrom, to)
    }
    const onCancel = () => setDrag(null)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
    }
  }, [dragFrom])

  const squares = displaySquares(bottom)
  const targetMap = new Map<Square, LegalMove>()
  for (const m of targets) if (!targetMap.has(m.to)) targetMap.set(m.to, m)

  const onPointerDown = (e: ReactPointerEvent, sq: Square) => {
    if (e.button !== 0 || !e.isPrimary) return
    const piece = placement.get(sq)
    if (!piece || !props.canPickUp(sq)) return
    props.onPickUp(sq)
    start.current = { x: e.clientX, y: e.clientY, moved: false }
    setDrag({ from: sq, piece, x: e.clientX, y: e.clientY, moved: false })
  }

  const onKeyDown = (e: KeyboardEvent, sq: Square) => {
    if (e.key === 'Escape') {
      props.onEscape()
      return
    }
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    }
    const d = delta[e.key]
    if (!d) return
    // Plain Left/Right step through the game (GamePage); square focus moves
    // with Up/Down, or with Alt+Arrow in any direction.
    if (d[1] === 0 && !e.altKey) return
    e.preventDefault()
    const idx = squares.indexOf(sq)
    const col = (idx % 8) + d[0]
    const row = Math.floor(idx / 8) + d[1]
    if (col < 0 || col > 7 || row < 0 || row > 7) return
    const next = squares[row * 8 + col]
    setFocusSq(next)
    boardRef.current?.querySelector<HTMLButtonElement>(`[data-square="${next}"]`)?.focus()
  }

  const squareLabel = (sq: Square): string => {
    const p = placement.get(sq)
    const parts: string[] = [sq, p ? pieceName(p) : 'empty']
    if (selected === sq) parts.push('selected')
    const t = targetMap.get(sq)
    if (t) parts.push(t.captured ? 'capture target' : 'legal move')
    return parts.join(', ')
  }

  return (
    <div className="board-wrap">
      <div
        ref={boardRef}
        className="board"
        role="group"
        aria-label="Chess board"
        data-testid="board"
        data-orientation={bottom === 'w' ? 'white' : 'black'}
      >
        {squares.map((sq, i) => {
          const piece = placement.get(sq)
          const target = targetMap.get(sq)
          const isLast = lastMove !== null && (lastMove.from === sq || lastMove.to === sq)
          const dragging = drag?.moved === true && drag.from === sq
          const classes = ['square', isLightSquare(sq) ? 'light' : 'dark']
          if (isLast) classes.push('last-move')
          if (checkSquare === sq) classes.push('in-check')
          if (selected === sq) classes.push('selected')
          const col = i % 8
          const row = Math.floor(i / 8)
          return (
            <button
              key={sq}
              type="button"
              className={classes.join(' ')}
              data-testid={`square-${sq}`}
              data-square={sq}
              data-last-move={isLast ? 'true' : undefined}
              data-check={checkSquare === sq ? 'true' : undefined}
              data-selected={selected === sq ? 'true' : undefined}
              aria-label={squareLabel(sq)}
              tabIndex={focusSq === sq ? 0 : -1}
              onFocus={() => setFocusSq(sq)}
              onClick={() => props.onActivate(sq)}
              onPointerDown={(e) => onPointerDown(e, sq)}
              onKeyDown={(e) => onKeyDown(e, sq)}
            >
              {col === 0 && (
                <span className="coord coord-rank" data-testid={`coord-rank-${sq[1]}`} aria-hidden="true">
                  {sq[1]}
                </span>
              )}
              {row === 7 && (
                <span className="coord coord-file" data-testid={`coord-file-${sq[0]}`} aria-hidden="true">
                  {sq[0]}
                </span>
              )}
              {target && (
                <span
                  className={target.captured ? 'marker capture' : 'marker dot'}
                  data-testid={target.captured ? `legal-capture-${sq}` : `legal-dot-${sq}`}
                  aria-hidden="true"
                />
              )}
              {piece && (
                <span
                  className={`piece ${piece.color === 'w' ? 'white' : 'black'}${dragging ? ' dragging' : ''}`}
                  data-testid={`piece-${sq}`}
                  data-piece={`${piece.color}${piece.type}`}
                  aria-hidden="true"
                >
                  {pieceGlyph(piece.type)}
                </span>
              )}
            </button>
          )
        })}
      </div>
      {drag?.moved && (
        <span
          className={`piece ghost ${drag.piece.color === 'w' ? 'white' : 'black'}`}
          style={{ left: drag.x, top: drag.y }}
          aria-hidden="true"
          data-testid="drag-ghost"
        >
          {pieceGlyph(drag.piece.type)}
        </span>
      )}
      {props.children}
    </div>
  )
}
