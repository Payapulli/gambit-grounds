/** Small original inline SVG icons for the move list (T-221). */
import type { MoveClass } from '../coach/classify'

/** Quality icon: a glyph on the badge background (colour comes from the .label-* class). */
export function MoveIcon({ label, name }: { label: MoveClass | null; name: string }) {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" role="img" aria-label={name} focusable="false">
      <title>{name}</title>
      {label === 'book' && (
        <path
          d="M2 3.5C4.5 3 6.5 3.3 8 4.5C9.5 3.3 11.5 3 14 3.5V12.5C11.5 12 9.5 12.3 8 13.5C6.5 12.3 4.5 12 2 12.5Z M8 4.5V13.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      )}
      {label === 'good' && (
        <path d="M3.5 8.5L6.8 11.8L12.5 4.8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      )}
      {label === 'inaccuracy' && <Marks text="?!" />}
      {label === 'mistake' && <Marks text="?" />}
      {label === 'blunder' && <Marks text="??" />}
      {label === null && <path d="M4 8H12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />}
    </svg>
  )
}

function Marks({ text }: { text: string }) {
  return (
    <text x="8" y="12.5" textAnchor="middle" fontSize="12" fontWeight="800" fill="currentColor" fontFamily="system-ui, sans-serif">
      {text}
    </text>
  )
}

/** Decorative book icon for the opening strip (T-302). */
export function BookIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
      <path
        d="M2 3.5C4.5 3 6.5 3.3 8 4.5C9.5 3.3 11.5 3 14 3.5V12.5C11.5 12 9.5 12.3 8 13.5C6.5 12.3 4.5 12 2 12.5Z M8 4.5V13.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** Chevron that points down, and up when `up` (expand/collapse of an engine line, T-302). */
export function ChevronIcon({ up }: { up: boolean }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
      <path d={up ? 'M3.5 10.5L8 6L12.5 10.5' : 'M3.5 5.5L8 10L12.5 5.5'} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function NavIcon({ kind }: { kind: 'first' | 'prev' | 'next' | 'last' }) {
  const bar = kind === 'first' ? 'M4 3.5V12.5' : kind === 'last' ? 'M12 3.5V12.5' : null
  const chevron =
    kind === 'first' || kind === 'prev' ? 'M11 3.5L5.5 8L11 12.5' : 'M5 3.5L10.5 8L5 12.5'
  const shift = kind === 'first' ? 'translate(1 0)' : kind === 'last' ? 'translate(-1 0)' : undefined
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
      {bar && <path d={bar} stroke="currentColor" strokeWidth="2" strokeLinecap="round" />}
      <path d={chevron} transform={shift} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
