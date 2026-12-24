import { useId, useState } from 'react'
import { splitByTerms, type GlossaryEntry } from '../coach/glossary'

/**
 * Text in which glossary terms show a definition tooltip (T-208). The term is
 * focusable (tabIndex 0) and points at its tooltip with aria-describedby; the
 * tooltip opens on hover and on keyboard focus, and Escape closes it.
 */
function Term({ entry, children }: { entry: GlossaryEntry; children: string }) {
  const id = useId()
  const [hover, setHover] = useState(false)
  const [focus, setFocus] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const open = (hover || focus) && !dismissed
  return (
    <span className="glossary">
      <span
        className="glossary-term"
        tabIndex={0}
        aria-describedby={id}
        data-testid="glossary-term"
        data-term={entry.term}
        onMouseEnter={() => {
          setHover(true)
          setDismissed(false)
        }}
        onMouseLeave={() => setHover(false)}
        onFocus={() => {
          setFocus(true)
          setDismissed(false)
        }}
        onBlur={() => setFocus(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setDismissed(true)
        }}
      >
        {children}
      </span>
      <span id={id} role="tooltip" className="glossary-tip" data-testid="glossary-tooltip" hidden={!open}>
        <strong>{entry.term}:</strong> {entry.definition}
      </span>
    </span>
  )
}

export function GlossaryText({ text }: { text: string }) {
  return (
    <>
      {splitByTerms(text).map((p, i) =>
        p.entry ? (
          <Term key={i} entry={p.entry}>
            {p.text}
          </Term>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  )
}
