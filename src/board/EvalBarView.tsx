import type { Color } from '../chess/game'
import { evalAria, evalLabel, leader, whiteShare, type BarEval } from './evalBar'

/** Vertical bar beside the board (T-216), shared by Play and Daily Lines (T-608). White's segment grows from White's side. */
export function EvalBar({ value, bottom }: { value: BarEval | null; bottom: Color }) {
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
