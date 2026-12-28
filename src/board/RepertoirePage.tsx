/**
 * Repertoire screen (T-408), opened with `/?repertoire`: every opening of the
 * repertoire with its strength and rating; an opening opens into its lines
 * (your decision positions), weakest first. Read-only: it never writes
 * progress. Values come from src/repertoire/repertoireView.ts (T-404 functions).
 */
import { useEffect, useMemo, useState } from 'react'
import { parseTestDate } from '../coach/testMode'
import { LocalStorageProgressStore } from '../progress/localStorage'
import { systemClock } from '../repertoire/dailySession'
import { repertoireView, type LineRowView, type OpeningView } from '../repertoire/repertoireView'
import { localDateString } from '../repertoire/strength'
import { loadRepertoireTrees } from '../repertoire/trees'
import type { LineTree } from '../repertoire/types'
import { RepertoireMap } from './RepertoireMap'
import './drill.css'

const colourWord = (c: 'white' | 'black') => (c === 'white' ? 'White' : 'Black')

export function RepertoirePage() {
  const today = useMemo(() => {
    const fixed = typeof window === 'undefined' ? null : parseTestDate(window.location.search)
    return localDateString(fixed ?? systemClock())
  }, [])
  const [trees, setTrees] = useState<LineTree[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    loadRepertoireTrees()
      .then((t) => live && setTrees(t))
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      live = false
    }
  }, [])

  const store = useMemo(() => new LocalStorageProgressStore(), [])
  const openings = useMemo(() => (trees ? repertoireView(trees, store, today) : null), [trees, store, today])

  if (error) return <p role="alert" data-testid="repertoire-error">The repertoire could not load: {error}</p>
  if (!openings) return <p data-testid="repertoire-loading">Loading the repertoire&hellip;</p>

  if (openings.length === 0) {
    return <p data-testid="repertoire-empty">No openings are in the repertoire yet.</p>
  }

  return (
    <section className="repertoire" aria-labelledby="repertoire-heading" data-testid="repertoire">
      <h2 id="repertoire-heading" tabIndex={-1} data-page-heading>Repertoire</h2>
      <RepertoireMap trees={trees as LineTree[]} store={store} today={today} />
      <h3>All lines</h3>
      <ul className="repertoire-list">
        {openings.map((o) => (
          <OpeningItem key={o.id} o={o} expanded={open === o.id} onToggle={() => setOpen(open === o.id ? null : o.id)} />
        ))}
      </ul>
      <p>
        <a href="#/daily" data-testid="to-daily">
          Daily Lines
        </a>{' '}
        <a href="#/explorer" data-testid="to-explorer">
          Explorer mode
        </a>
      </p>
    </section>
  )
}

function OpeningItem({ o, expanded, onToggle }: { o: OpeningView; expanded: boolean; onToggle: () => void }) {
  const panelId = `repertoire-lines-${o.id}`
  return (
    <li className="repertoire-opening" data-testid={`repertoire-opening-${o.id}`}>
      <button type="button" className="repertoire-toggle" aria-expanded={expanded} aria-controls={panelId} onClick={onToggle} data-testid={`repertoire-toggle-${o.id}`}>
        <span className="repertoire-name">{o.name}</span>
        <span className="muted" data-testid="repertoire-colour">
          you play {colourWord(o.colour)}
        </span>
        <span data-testid="repertoire-strength" data-value={o.strength}>
          Strength {o.strength}
        </span>
        <span data-testid="repertoire-rating" data-value={o.rating}>
          Rating {o.rating}
        </span>
      </button>
      <div id={panelId} hidden={!expanded} data-testid={`repertoire-lines-${o.id}`}>
        {expanded && (
          <ul className="repertoire-lines" aria-label={`${o.name} lines, weakest first`}>
            {o.lines.map((l) => (
              <LineRow key={l.key} l={l} />
            ))}
          </ul>
        )}
      </div>
    </li>
  )
}

function LineRow({ l }: { l: LineRowView }) {
  return (
    <li className="repertoire-line" data-testid="repertoire-line" data-strength={l.strength} data-new={l.lastSeen === null ? 'true' : 'false'}>
      <span className="repertoire-line-name" data-testid="line-name">
        {l.name}
        {l.named && <span className="muted"> ({l.moves})</span>}
      </span>
      <span data-testid="line-strength">Strength {l.strength}</span>
      <span data-testid="line-last-seen">Last seen: {l.lastSeen ?? 'new'}</span>
      <span data-testid="line-next-due">Next due: {l.nextDue ?? 'not scheduled yet'}</span>
    </li>
  )
}
