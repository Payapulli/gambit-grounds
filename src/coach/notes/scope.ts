/**
 * Coach-note pilot scope (T-310, M3 Part B item 5, D45).
 *
 * Pure function of an explorer snapshot (data/raw/explorer/masters-<set>.json)
 * and, optionally, the recorded packet engine output
 * (data/coach/packets/<set>.engine.json). Computes exactly which
 * (position, move) pairs get a coach note and which positions get
 * commonMistakes, and renders the packet inputs and docs/COACH_SCOPE.md.
 *
 * Rule (the brief's, verbatim in intent):
 *   - in-scope NODES: every snapshot node with `total` >= SCOPE_MIN_TOTAL (2000);
 *   - for each, a note for every move with share >= 10 %, where
 *     share = (white + draws + black) of the move / the node's `total`
 *     (exact integer test: games * 100 >= total * SCOPE_MIN_SHARE_PERCENT);
 *   - commonMistakes for the SCOPE_COMMON_MISTAKES_POSITIONS (20) positions
 *     with the highest `total`.
 *
 * Transpositions: the snapshot stores one node per move ORDER, so the same
 * position can appear as several nodes (identical total and moves, because
 * the explorer counts positions). A note is keyed by positionKey (first four
 * FEN fields), so nodes are merged into POSITIONS: one per positionKey, with
 * the line of the first node in snapshot order that has the highest total
 * (the same node src/openings/explorer.ts keeps). The 20 commonMistakes
 * positions are ranked by total (most first), ties by first appearance in the
 * snapshot. Both node-level and position-level counts are reported.
 *
 * Candidate sub-entries (bounded rule, D45 T-310 sub-bullet): an alternative
 * move at a position gets its own fixed-budget engine search inside a packet
 * only when it is
 *   (1) an explorer move with at least ALT_MIN_GAMES (20) games, or
 *   (2) the first move of one of the engine's top lines (MultiPV 3) at the
 *       position, whatever its game count.
 * commonMistakes candidates of a position = its explorer moves below the 10 %
 * note threshold that pass (1), plus the engine top moves that are not
 * in-scope note moves and not already in that list. ifDeviates candidates of a
 * note = the packet's alternatives (every other sub-entry at the position).
 *
 * Node-loadable (scripts/notes-scope.ts runs it with type stripping): the only
 * import is chess.js; no JSON imports, no relative imports.
 */
import { Chess } from 'chess.js'

export const SCOPE_MIN_TOTAL = 2000
export const SCOPE_MIN_SHARE_PERCENT = 10
export const SCOPE_COMMON_MISTAKES_POSITIONS = 20
/** Minimum master games for an explorer alternative to get its own engine search (D45, T-310). */
export const ALT_MIN_GAMES = 20

// ---- snapshot shape (data/raw/explorer/masters-*.json) -------------------------------

export interface SnapshotMove {
  uci: string
  san: string
  white: number
  draws: number
  black: number
}

export interface SnapshotNode {
  play: string[]
  total: number
  opening?: string | null
  moves: SnapshotMove[]
}

export interface Snapshot {
  source?: string
  fetched?: string
  start: string[]
  nodes: SnapshotNode[]
}

/** The part of a recorded engine output (packet.ts EngineRecord) the scope report reads. */
export interface ScopeEngineRecord {
  engine: { name: string; package: string }
  positions: Record<string, { depth: number; lines: Array<{ uci: string; san: string }> } | null>
}

// ---- scope shape -------------------------------------------------------------------

export interface ScopeMove {
  san: string
  /** chess.js UCI (castling e1g1). */
  uci: string
  games: number
  /** Share of the position's total, percent with one decimal (display only; the rule uses integers). */
  percent: number
}

export interface ScopePosition {
  positionKey: string
  /** Full FEN reached by `line` (key of the engine record). */
  fen: string
  /** SAN moves from the initial position. */
  line: string[]
  total: number
  /** Snapshot nodes (move orders) with total >= SCOPE_MIN_TOTAL that reach this position. */
  nodes: number
  /** 1-based rank by total among the in-scope positions (ties: first appearance). */
  rank: number
  commonMistakes: boolean
  /** Moves with share >= 10 %: one note each. Most games first, ties by SAN. */
  notes: ScopeMove[]
  /** Explorer moves below 10 % with >= ALT_MIN_GAMES games (sub-entries; commonMistakes candidates when commonMistakes). */
  lesser: ScopeMove[]
  /** Explorer moves below ALT_MIN_GAMES games: no sub-entry of their own (unless an engine top move). */
  belowMin: ScopeMove[]
}

export interface Scope {
  rule: { minTotal: number; minSharePercent: number; commonMistakesPositions: number; altMinGames: number }
  /** Snapshot nodes with total >= minTotal (move orders, transpositions counted separately). */
  nodes: number
  /** Notes counted per node (what the planning estimate counted). */
  nodeNotes: number
  positions: ScopePosition[]
}

export interface ScopeInput {
  positionKey: string
  line: string[]
  move: string
}

// ---- helpers -----------------------------------------------------------------------

const CASTLING: Record<string, string> = { e1h1: 'e1g1', e1a1: 'e1c1', e8h8: 'e8g8', e8a8: 'e8c8' }

export function positionKeyOf(fen: string): string {
  return fen.trim().split(/\s+/).slice(0, 4).join(' ')
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

const gamesOf = (m: SnapshotMove): number => m.white + m.draws + m.black

/** Exact share test: games / total >= minSharePercent / 100, in integers. */
export function meetsShare(games: number, total: number, minSharePercent = SCOPE_MIN_SHARE_PERCENT): boolean {
  return total > 0 && games * 100 >= total * minSharePercent
}

function replayUci(play: string[]): { chess: Chess; line: string[] } {
  const chess = new Chess()
  const line: string[] = []
  for (const raw of play) {
    const uci = CASTLING[raw] ?? raw
    let m
    try {
      m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), ...(uci.length > 4 ? { promotion: uci[4] } : {}) })
    } catch {
      throw new Error(`scope: illegal snapshot move ${raw} in ${play.join(' ')}`)
    }
    line.push(m.san)
  }
  return { chess, line }
}

// ---- computation -------------------------------------------------------------------

export function computeScope(snapshot: Snapshot): Scope {
  interface Acc {
    node: SnapshotNode
    fen: string
    line: string[]
    first: number
    nodes: number
  }
  const byKey = new Map<string, Acc>()
  let nodes = 0
  let nodeNotes = 0
  snapshot.nodes.forEach((node, i) => {
    if (node.total < SCOPE_MIN_TOTAL) return
    nodes++
    nodeNotes += node.moves.filter((m) => meetsShare(gamesOf(m), node.total)).length
    const { chess, line } = replayUci(node.play)
    const fen = chess.fen()
    const key = positionKeyOf(fen)
    const acc = byKey.get(key)
    if (!acc) {
      byKey.set(key, { node, fen, line, first: i, nodes: 1 })
      return
    }
    acc.nodes++
    if (node.total > acc.node.total) Object.assign(acc, { node, fen, line })
  })

  const ranked = [...byKey.entries()].sort((a, b) => b[1].node.total - a[1].node.total || a[1].first - b[1].first)
  const rankOf = new Map(ranked.map(([k], i) => [k, i + 1]))

  const positions: ScopePosition[] = [...byKey.entries()]
    .sort((a, b) => a[1].first - b[1].first)
    .map(([positionKey, acc]) => {
      const total = acc.node.total
      const moves: ScopeMove[] = acc.node.moves
        .map((m) => {
          let played
          try {
            played = new Chess(acc.fen).move(m.san)
          } catch {
            throw new Error(`scope: explorer move ${m.san} is not legal after ${acc.line.join(' ')}`)
          }
          const games = gamesOf(m)
          return { san: played.san, uci: `${played.from}${played.to}${played.promotion ?? ''}`, games, percent: Math.round((games / total) * 1000) / 10 }
        })
        .sort((a, b) => b.games - a.games || cmp(a.san, b.san))
      const rank = rankOf.get(positionKey)!
      return {
        positionKey,
        fen: acc.fen,
        line: acc.line,
        total,
        nodes: acc.nodes,
        rank,
        commonMistakes: rank <= SCOPE_COMMON_MISTAKES_POSITIONS,
        notes: moves.filter((m) => meetsShare(m.games, total)),
        lesser: moves.filter((m) => !meetsShare(m.games, total) && m.games >= ALT_MIN_GAMES),
        belowMin: moves.filter((m) => !meetsShare(m.games, total) && m.games < ALT_MIN_GAMES),
      }
    })

  return {
    rule: {
      minTotal: SCOPE_MIN_TOTAL,
      minSharePercent: SCOPE_MIN_SHARE_PERCENT,
      commonMistakesPositions: SCOPE_COMMON_MISTAKES_POSITIONS,
      altMinGames: ALT_MIN_GAMES,
    },
    nodes,
    nodeNotes,
    positions,
  }
}

/** Packet inputs: one per (position, note move), positions in snapshot order, moves most games first. */
export function scopeInputs(scope: Scope): ScopeInput[] {
  return scope.positions.flatMap((p) => p.notes.map((m) => ({ positionKey: p.positionKey, line: [...p.line], move: m.san })))
}

// ---- counts with the engine record -------------------------------------------------

export interface EngineCandidates {
  /** Engine top moves (rank order) at the position; null when the position is not recorded. */
  top: string[] | null
  /** commonMistakes candidates: lesser explorer moves, then engine top moves not already listed and not note moves. */
  commonMistakes: string[] | null
  /** Packet sub-entries per note move (packet.ts alternatives), null when not recorded. */
  alternativesPerNote: number[] | null
}

/** Mirrors packet.ts's alternatives rule from the scope and the recorded top lines. */
export function engineCandidates(p: ScopePosition, record: ScopeEngineRecord | null): EngineCandidates {
  const rec = record && Object.prototype.hasOwnProperty.call(record.positions, p.fen) ? record.positions[p.fen] : undefined
  if (!rec) return { top: null, commonMistakes: null, alternativesPerNote: null }
  const top = rec.lines.map((l) => l.san)
  const topUci = rec.lines.map((l) => l.uci)
  const noteUci = new Set(p.notes.map((m) => m.uci))
  const lesserUci = new Set(p.lesser.map((m) => m.uci))
  const commonMistakes = [...p.lesser.map((m) => m.san)]
  rec.lines.forEach((l) => {
    if (!noteUci.has(l.uci) && !lesserUci.has(l.uci) && !commonMistakes.includes(l.san)) commonMistakes.push(l.san)
  })
  const explorerSub = [...p.notes, ...p.lesser].filter((m) => m.games >= ALT_MIN_GAMES).map((m) => m.uci)
  const alternativesPerNote = p.notes.map((n) => {
    const subs = new Set(explorerSub.filter((u) => u !== n.uci))
    for (const u of topUci) if (u !== n.uci) subs.add(u)
    return subs.size
  })
  return { top, commonMistakes, alternativesPerNote }
}

export interface ScopeTotals {
  nodes: number
  nodeNotes: number
  positions: number
  notes: number
  commonMistakesPositions: number
  /** Sum over commonMistakes positions of their candidates (null if any position lacks engine data). */
  commonMistakesCandidates: number | null
  /** Sum of packet alternatives (sub-entries) over all notes (null if any position lacks engine data). */
  subEntries: number | null
  /** Distinct positions in the engine record (null without a record). */
  engineSearches: number | null
}

export function scopeTotals(scope: Scope, record: ScopeEngineRecord | null): ScopeTotals {
  const c = scope.positions.map((p) => ({ p, e: engineCandidates(p, record) }))
  const complete = c.every((x) => x.e.top !== null)
  return {
    nodes: scope.nodes,
    nodeNotes: scope.nodeNotes,
    positions: scope.positions.length,
    notes: scope.positions.reduce((s, p) => s + p.notes.length, 0),
    commonMistakesPositions: scope.positions.filter((p) => p.commonMistakes).length,
    commonMistakesCandidates: complete ? c.filter((x) => x.p.commonMistakes).reduce((s, x) => s + x.e.commonMistakes!.length, 0) : null,
    subEntries: complete ? c.reduce((s, x) => s + x.e.alternativesPerNote!.reduce((a, b) => a + b, 0), 0) : null,
    engineSearches: record ? Object.keys(record.positions).length : null,
  }
}

// ---- rendering ---------------------------------------------------------------------

/** Numbered SAN line, e.g. "1.e4 e5 2.Nc3 Nc6". */
export function numbered(line: readonly string[]): string {
  return line.map((san, i) => (i % 2 === 0 ? `${i / 2 + 1}.${san}` : san)).join(' ')
}

const fmtMoves = (ms: readonly ScopeMove[]): string => (ms.length === 0 ? '-' : ms.map((m) => `${m.san} ${m.games} (${m.percent}%)`).join(', '))

export function renderScopeMarkdown(set: string, snapshotPath: string, snapshot: Snapshot, scope: Scope, record: ScopeEngineRecord | null, enginePath: string): string {
  const t = scopeTotals(scope, record)
  const pend = (n: number | null) => (n === null ? 'pending (run npm run notes:packets, then npm run notes:scope)' : String(n))
  const out: string[] = []
  out.push('# Coach note scope (generated)')
  out.push('')
  out.push(`Generated by \`npm run notes:scope\` (scripts/notes-scope.ts, src/coach/notes/scope.ts) from \`${snapshotPath}\` (${snapshot.source ?? 'explorer'}, fetched ${snapshot.fetched ?? 'unknown'})${record ? ` and the recorded engine output \`${enginePath}\` (${record.engine.name}, ${record.engine.package})` : ''}. Do not edit by hand: \`npm run notes:scope -- --check\` and src/coach/notes/scope.test.ts fail when this file is stale.`)
  out.push('')
  out.push(`## Rule (set \`${set}\`, M3 Part B item 5, D45)`)
  out.push('')
  out.push(`- Positions: every snapshot node with \`total\` >= ${scope.rule.minTotal}. Nodes that are the same position reached by another move order (same positionKey) are merged; the position keeps the line of the first node in snapshot order with the highest total.`)
  out.push(`- Notes: for each position, every move with share >= ${scope.rule.minSharePercent}%, share = (white + draws + black) of the move / the node's \`total\` (exact integer comparison).`)
  out.push(`- commonMistakes: the ${scope.rule.commonMistakesPositions} positions with the highest \`total\` (ties: first appearance in the snapshot). Candidates = the position's explorer moves below ${scope.rule.minSharePercent}% with at least ${scope.rule.altMinGames} games, plus the engine's top-line moves (MultiPV 3, D44 budget) that are not note moves and not already listed.`)
  out.push(`- Sub-entries (bounded, D45 T-310): inside each packet an alternative move gets its own fixed-budget search only if it is an explorer move with at least ${scope.rule.altMinGames} games or the first move of an engine top line. Explorer moves below ${scope.rule.altMinGames} games keep their counts in \`explorer.moves\` but get no search. ifDeviates candidates of a note = its packet's alternatives.`)
  out.push('')
  out.push('## Counts')
  out.push('')
  out.push('| Measure | Count |')
  out.push('| --- | --- |')
  out.push(`| Snapshot nodes with total >= ${scope.rule.minTotal} | ${t.nodes} |`)
  out.push(`| Notes counted per node (transpositions double-counted) | ${t.nodeNotes} |`)
  out.push(`| Positions (distinct positionKey) | ${t.positions} |`)
  out.push(`| Notes = packets (distinct position + move) | ${t.notes} |`)
  out.push(`| commonMistakes positions | ${t.commonMistakesPositions} |`)
  out.push(`| commonMistakes candidates (sum over those positions) | ${pend(t.commonMistakesCandidates)} |`)
  out.push(`| Packet sub-entries (alternatives, summed over all packets) | ${pend(t.subEntries)} |`)
  out.push(`| Engine searches (distinct FENs in the engine record) | ${pend(t.engineSearches)} |`)
  out.push('')
  out.push('## Positions')
  out.push('')
  out.push('Moves are listed as SAN, master games and share of the position total. "Below min" moves have no sub-entry of their own.')
  out.push('')
  out.push('| # | Line | Total | Nodes | Rank | Notes (>= 10%) | Lesser (>= min games) | Below min | Engine top 3 | commonMistakes candidates |')
  out.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
  scope.positions.forEach((p, i) => {
    const e = engineCandidates(p, record)
    const below = p.belowMin.length === 0 ? '-' : p.belowMin.map((m) => `${m.san} ${m.games}`).join(', ')
    const top = e.top === null ? 'pending' : e.top.join(', ')
    const cm = !p.commonMistakes ? '-' : e.commonMistakes === null ? 'pending' : e.commonMistakes.length === 0 ? 'none' : e.commonMistakes.join(', ')
    out.push(`| ${i + 1} | ${numbered(p.line)} | ${p.total} | ${p.nodes} | ${p.rank} | ${fmtMoves(p.notes)} | ${fmtMoves(p.lesser)} | ${below} | ${top} | ${cm} |`)
  })
  out.push('')
  return out.join('\n')
}

/** inputs.json with `set` replaced by the scope inputs (other sets kept), serialised with sorted set names. */
export function renderInputs(existing: { sets: Record<string, ScopeInput[]> } | null, set: string, inputs: readonly ScopeInput[]): string {
  const sets: Record<string, ScopeInput[]> = { ...(existing?.sets ?? {}), [set]: inputs.map((i) => ({ positionKey: i.positionKey, line: [...i.line], move: i.move })) }
  const sorted: Record<string, ScopeInput[]> = {}
  for (const k of Object.keys(sets).sort()) sorted[k] = sets[k]
  return `${JSON.stringify({ sets: sorted }, null, 2)}\n`
}
