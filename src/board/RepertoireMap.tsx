/**
 * Repertoire map (T-702, M5b): a tree of the chosen opening next to a board,
 * every branch coloured by how well you know it (drilled, real games or both).
 * The colours come from src/repertoire/mapColour.ts and the real-game signal
 * of src/import/realSignal.ts; a click shows the position and its numbers.
 */
import { useEffect, useMemo, useState } from 'react'
import { createEvaluator } from '../import/engineEvaluate'
import { checkStems } from '../import/match'
import { computeRealGameSignal, realGameSignal, storeDeviationCache, type NodeSignal, type SignalByOpening } from '../import/realSignal'
import { createBrowserEngine } from '../engine/browser'
import type { ProgressStore } from '../progress/store'
import { BAND_LABEL, COLOUR_MODES, drilledValue, nodeColour, type Band, type ColourMode } from '../repertoire/mapColour'
import type { LineTree, TreeNode } from '../repertoire/types'
import { explorerLineHref } from '../route'
import { Board } from './Board'
import { parsePlacement } from './view'
import './repertoireMap.css'

const noop = () => undefined
const BANDS: Band[] = ['green', 'amber', 'red', 'grey']
const INITIAL_DEPTH = 3

/** "1.e4" for White's plies and "1...e5" for Black's, from the ply index in the whole game. */
export function plyLabel(plyIndex: number, san: string): string {
  const n = Math.floor(plyIndex / 2) + 1
  return plyIndex % 2 === 0 ? `${n}.${san}` : `${n}...${san}`
}

const pct = (v: number | null): string => (v === null ? 'n/a' : `${Math.round(v)}`)

export function RepertoireMap({ trees, store, today }: { trees: readonly LineTree[]; store: ProgressStore; today: string }) {
  const [openingId, setOpeningId] = useState(trees[0].opening.id)
  const [mode, setMode] = useState<ColourMode>('combined')
  const tree = trees.find((t) => t.opening.id === openingId) ?? trees[0]
  const [selected, setSelected] = useState<string>(tree.rootKey)
  const [pins, setPins] = useState<Record<string, string[]>>(() => store.getPinnedLines())
  const hasGames = useMemo(() => store.getImportedGames().games.length > 0, [store])

  // Real-game signal: the cached numbers at once, then again once the missing engine losses are in.
  const [signal, setSignal] = useState<SignalByOpening>(() => cachedSignal(store, trees))
  useEffect(() => {
    if (!hasGames) return
    const ev = createEvaluator(() => createBrowserEngine())
    let live = true
    computeRealGameSignal(store, trees, ev.evaluate)
      .then((s) => live && Object.keys(s).length > 0 && setSignal(s))
      .catch(() => undefined)
      .finally(() => ev.dispose())
    return () => {
      live = false
      ev.dispose()
    }
  }, [store, trees, hasGames])

  const states = useMemo(() => store.getItemStates(tree.opening.id), [store, tree])
  const sig = signal[tree.opening.id] ?? {}
  const drilledOf = useMemo(() => {
    const cache = new Map<string, number | null>()
    return (key: string): number | null => {
      if (!cache.has(key)) cache.set(key, drilledValue(tree, key, states, today))
      return cache.get(key) ?? null
    }
  }, [tree, states, today])
  const colourOf = (key: string) => nodeColour(mode, drilledOf(key), sig[key]?.health ?? null)

  const pick = (id: string) => {
    setOpeningId(id)
    const t = trees.find((x) => x.opening.id === id) ?? trees[0]
    setSelected(t.rootKey)
  }
  const node = tree.nodes[selected] ?? tree.nodes[tree.rootKey]
  const modeInfo = COLOUR_MODES.find((m) => m.mode === mode) ?? COLOUR_MODES[0]
  const bottom = tree.opening.colour === 'white' ? 'w' : 'b'

  return (
    <div className="rmap" data-testid="repertoire-map">
      <div className="rmap-controls">
        <div role="group" aria-label="Opening" className="rmap-seg">
          {trees.map((t) => (
            <button key={t.opening.id} type="button" aria-pressed={t.opening.id === tree.opening.id} data-testid={`map-opening-${t.opening.id}`} onClick={() => pick(t.opening.id)}>
              {t.opening.name}
            </button>
          ))}
        </div>
        <div role="group" aria-label="Colour by" className="rmap-seg">
          {COLOUR_MODES.map((m) => (
            <button key={m.mode} type="button" aria-pressed={m.mode === mode} data-testid={`map-mode-${m.mode}`} onClick={() => setMode(m.mode)}>
              {m.label}
            </button>
          ))}
        </div>
        <p className="rmap-help" data-testid="map-mode-help">{modeInfo.help}</p>
        {mode !== 'drilled' && !hasGames && (
          <p>
            <a className="rmap-import" href="#/gaps" data-testid="map-import">Import your games to colour this</a>
          </p>
        )}
        <ul className="rmap-legend" aria-label="Colour legend" data-testid="map-legend">
          {BANDS.map((b) => (
            <li key={b}>
              <span className={`rmap-chip rmap-${b}`} aria-hidden="true" /> {BAND_LABEL[b]}
            </li>
          ))}
        </ul>
      </div>

      <div className="rmap-body">
        <div className="rmap-board">
          <div className="rmap-boardwrap">
            <Board
              placement={parsePlacement(node.fen)}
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
          <NodePanel
            tree={tree}
            node={node}
            sig={sig[node.key]}
            drilled={drilledOf(node.key)}
            pinned={pins[tree.opening.id]?.join(' ') === node.line.join(' ')}
            onPin={(on) => {
              store.setPinnedLine(tree.opening.id, on ? node.line : null)
              setPins(store.getPinnedLines())
            }}
          />
        </div>
        <div className="rmap-tree" data-testid="map-tree" role="tree" aria-label={`${tree.opening.name} map`}>
          <Branch key={tree.opening.id} tree={tree} nodeKey={tree.rootKey} depth={0} path={[]} selected={selected} onSelect={setSelected} colourOf={colourOf} />
        </div>
      </div>
    </div>
  )
}

function cachedSignal(store: ProgressStore, trees: readonly LineTree[]): SignalByOpening {
  const games = store.getImportedGames().games
  if (games.length === 0) return {}
  try {
    checkStems(trees)
    return realGameSignal(games, trees, storeDeviationCache(store))
  } catch {
    return {}
  }
}

interface BranchProps {
  tree: LineTree
  nodeKey: string
  depth: number
  /** Node keys from the root to here (cycle guard). */
  path: readonly string[]
  selected: string
  onSelect: (key: string) => void
  colourOf: (key: string) => { value: number | null; band: Band }
}

/** The moves out of a node as rows; each row expands into the moves after it. */
function Branch({ tree, nodeKey, depth, path, selected, onSelect, colourOf }: BranchProps) {
  const node = tree.nodes[nodeKey]
  const nextPath = [...path, nodeKey]
  return (
    <ul className="rmap-list" role="group">
      {node.moves
        .filter((m) => !m.repeats && tree.nodes[m.to] && !nextPath.includes(m.to))
        .map((m) => (
          <Row key={m.san} tree={tree} san={m.san} to={m.to} from={node} depth={depth} path={nextPath} selected={selected} onSelect={onSelect} colourOf={colourOf} />
        ))}
    </ul>
  )
}

function Row({ tree, san, to, from, depth, path, selected, onSelect, colourOf }: Omit<BranchProps, 'nodeKey'> & { san: string; to: string; from: TreeNode }) {
  const child = tree.nodes[to]
  const [open, setOpen] = useState(depth < INITIAL_DEPTH)
  const c = colourOf(to)
  const expandable = child.moves.some((m) => !m.repeats && tree.nodes[m.to] && !path.includes(m.to))
  const label = plyLabel(from.line.length, san)
  return (
    <li role="treeitem" aria-expanded={expandable ? open : undefined} aria-selected={selected === to}>
      <div className="rmap-row">
        {expandable ? (
          <button type="button" className="rmap-toggle" aria-label={`${open ? 'Collapse' : 'Expand'} ${label}`} onClick={() => setOpen(!open)}>
            {open ? '\u25BE' : '\u25B8'}
          </button>
        ) : (
          <span className="rmap-toggle" aria-hidden="true" />
        )}
        <button
          type="button"
          className="rmap-node"
          data-testid="map-node"
          data-band={c.band}
          data-value={c.value === null ? '' : Math.round(c.value)}
          data-selected={selected === to ? 'true' : 'false'}
          aria-current={selected === to ? 'true' : undefined}
          onClick={() => onSelect(to)}
        >
          <span className={`rmap-chip rmap-${c.band}`} aria-hidden="true" />
          <span className="rmap-san">{label}</span>
          <span className="rmap-val">{c.value === null ? '' : Math.round(c.value)}</span>
          <span className="rmap-sr">{BAND_LABEL[c.band]}</span>
        </button>
      </div>
      {expandable && open && <Branch tree={tree} nodeKey={to} depth={depth + 1} path={path} selected={selected} onSelect={onSelect} colourOf={colourOf} />}
    </li>
  )
}

function NodePanel({
  tree,
  node,
  sig,
  drilled,
  pinned,
  onPin,
}: {
  tree: LineTree
  node: TreeNode
  sig: NodeSignal | undefined
  drilled: number | null
  pinned: boolean
  onPin: (on: boolean) => void
}) {
  const reached = sig?.gamesReached ?? 0
  const decisions = (sig?.followedCount ?? 0) + (sig?.deviatedCount ?? 0)
  const followed = decisions > 0 ? `${Math.round(((sig?.followedCount ?? 0) / decisions) * 100)}%` : 'n/a'
  const title = node.name ?? (node.line.length === 0 ? tree.opening.name : node.line.join(' '))
  return (
    <section className="rmap-panel" data-testid="map-panel" aria-label="Selected line">
      <h3 tabIndex={-1}>{title}</h3>
      <dl>
        <dt>Drill strength</dt>
        <dd data-testid="panel-drilled">{pct(drilled)}</dd>
        <dt>Games reached</dt>
        <dd data-testid="panel-games">{reached}</dd>
        <dt>Followed the line</dt>
        <dd data-testid="panel-followed">{followed}</dd>
        <dt>Cost when you left it</dt>
        <dd data-testid="panel-cost">{sig?.avgDeviationLossCp == null ? 'n/a' : `${Math.round(sig.avgDeviationLossCp)} cp`}</dd>
        <dt>Score</dt>
        <dd data-testid="panel-score">{sig?.scorePercent == null ? 'n/a' : `${Math.round(sig.scorePercent)}%`}</dd>
      </dl>
      <div className="rmap-actions">
        <button type="button" data-testid="map-drill" aria-pressed={pinned} onClick={() => onPin(!pinned)}>
          {pinned ? 'Pinned for tomorrow (undo)' : 'Drill this line'}
        </button>
        <a href={explorerLineHref(node.line, tree.opening.colour)} data-testid="map-explorer">
          Open in Explorer
        </a>
      </div>
    </section>
  )
}
