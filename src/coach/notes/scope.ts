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
 * Sub-entries (bounded rule, D45 T-310; capped and restricted in T-315): only
 * positions that can carry commonMistakes (the top positions by total) or
 * ifDeviates (at least two note moves) get per-alternative engine searches in
 * their packets, at most `maxAlternatives` (4) per packet, chosen by
 * `pickAlternativeUcis`: explorer moves with at least `altMinGames` games by
 * games, plus the engine's best other move. Other positions keep only the
 * parent top-3 lines and explorer counts. commonMistakes candidates of a
 * position = the searched alternatives of its packets that are not note
 * moves; ifDeviates candidates of a note = its packet's alternatives.
 *
 * The thresholds are a parameter (`ScopeRule`, per-set values in ./sets.ts);
 * the defaults are the Vienna pilot's. A set may also fix the note side
 * (`noteSide`, T-422): then only nodes with that side to move are in scope.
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
/** At most this many alternatives (sub-entries) per packet (T-315). */
export const MAX_ALTERNATIVES = 4

/** Side to move, as chess.js reports it. */
export type NoteSide = 'w' | 'b'

/** The thresholds of one set (src/coach/notes/sets.ts holds the per-set values). */
export interface ScopeRule {
  minTotal: number
  minSharePercent: number
  commonMistakesPositions: number
  altMinGames: number
  maxAlternatives: number
  /**
   * T-422: when set, only snapshot nodes where this side is to move are in
   * scope, so every note move is a move of this side (the side the owner plays;
   * the opponent's main moves only lead to the positions). Unset (the Vienna
   * pilot): nodes of both sides are in scope.
   */
  noteSide?: NoteSide
}

const SIDE_NAME: Record<NoteSide, string> = { w: 'White', b: 'Black' }

/** The Vienna pilot rule; sets.ts DEFAULT_SET_RULE is equal (tested). */
export const DEFAULT_SCOPE_RULE: ScopeRule = {
  minTotal: SCOPE_MIN_TOTAL,
  minSharePercent: SCOPE_MIN_SHARE_PERCENT,
  commonMistakesPositions: SCOPE_COMMON_MISTAKES_POSITIONS,
  altMinGames: ALT_MIN_GAMES,
  maxAlternatives: MAX_ALTERNATIVES,
}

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
  /** Notes here may carry ifDeviates: at least two moves have a note (a real choice between main moves). */
  ifDeviates: boolean
  /** commonMistakes || ifDeviates: only these positions get per-alternative engine searches in their packets. */
  subEntries: boolean
  /** Moves with share >= minSharePercent: one note each. Most games first, ties by SAN. */
  notes: ScopeMove[]
  /** Explorer moves below the note share with >= altMinGames games (sub-entries; commonMistakes candidates when commonMistakes). */
  lesser: ScopeMove[]
  /** Explorer moves below altMinGames games: no sub-entry of their own (unless an engine top move). */
  belowMin: ScopeMove[]
}

export interface Scope {
  rule: ScopeRule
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

/**
 * Lichess king-takes-rook castling (e1h1) -> chess.js (e1g1), only when the
 * piece on the from-square is that side's king on its start square (T-420). Same rule
 * as src/chess/explorerUci.ts, inlined because this module may not use
 * relative imports (see the header); tested against it in src/chess/explorerUci.test.ts.
 */
export function scopeUci(chess: Chess, raw: string): string {
  const to = CASTLING[raw]
  if (to === undefined) return raw
  const p = chess.get(raw.slice(0, 2) as Parameters<Chess['get']>[0])
  return p && p.type === 'k' && p.color === (raw[1] === '1' ? 'w' : 'b') ? to : raw
}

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
    const uci = scopeUci(chess, raw)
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

export function computeScope(snapshot: Snapshot, rule: ScopeRule = DEFAULT_SCOPE_RULE): Scope {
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
    if (node.total < rule.minTotal) return
    const { chess, line } = replayUci(node.play)
    if (rule.noteSide !== undefined && chess.turn() !== rule.noteSide) return
    nodes++
    nodeNotes += node.moves.filter((m) => meetsShare(gamesOf(m), node.total, rule.minSharePercent)).length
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
      const share = (m: ScopeMove) => meetsShare(m.games, total, rule.minSharePercent)
      const notes = moves.filter(share)
      const commonMistakes = rank <= rule.commonMistakesPositions
      const ifDeviates = notes.length >= 2
      return {
        positionKey,
        fen: acc.fen,
        line: acc.line,
        total,
        nodes: acc.nodes,
        rank,
        commonMistakes,
        ifDeviates,
        subEntries: commonMistakes || ifDeviates,
        notes,
        lesser: moves.filter((m) => !share(m) && m.games >= rule.altMinGames),
        belowMin: moves.filter((m) => !share(m) && m.games < rule.altMinGames),
      }
    })

  return {
    rule: { ...rule },
    nodes,
    nodeNotes,
    positions,
  }
}

/** Packet inputs: one per (position, note move), positions in snapshot order, moves most games first. */
export function scopeInputs(scope: Scope): ScopeInput[] {
  return scope.positions.flatMap((p) => p.notes.map((m) => ({ positionKey: p.positionKey, line: [...p.line], move: m.san })))
}

/** positionKeys whose packets get per-alternative engine searches (commonMistakes or ifDeviates positions). */
export function subEntryPositionKeys(scope: Scope): string[] {
  return scope.positions.filter((p) => p.subEntries).map((p) => p.positionKey)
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

/**
 * The alternatives (UCI) a packet searches for the played move `playedUci`
 * (T-315 cap rule; packet.ts uses this same function):
 *   - `explorer`: the other explorer moves with >= altMinGames games, most games
 *     first; `engineTop`: the first moves of the engine top lines, rank order;
 *   - take the first cap - 1 explorer moves, plus the best-ranked engine move
 *     that is not the played move and not already taken (the engine's best
 *     move); when there is no such engine move, the next explorer move fills
 *     the last slot;
 *   - order: explorer moves by games, then engine-only moves by rank.
 * At most `cap` alternatives.
 */
export function pickAlternativeUcis(explorer: readonly string[], engineTop: readonly string[], playedUci: string, cap: number): string[] {
  if (cap <= 0) return []
  const ex = explorer.filter((u) => u !== playedUci)
  const base = ex.slice(0, cap - 1)
  const extra = engineTop.find((u) => u !== playedUci && !base.includes(u))
  const taken = extra ? [...base, extra] : ex.slice(0, cap)
  return [...ex.filter((u) => taken.includes(u)), ...taken.filter((u) => !ex.includes(u))]
}

/** Mirrors packet.ts's alternatives rule from the scope and the recorded top lines. */
export function engineCandidates(p: ScopePosition, record: ScopeEngineRecord | null, rule: ScopeRule = DEFAULT_SCOPE_RULE): EngineCandidates {
  const rec = record && Object.prototype.hasOwnProperty.call(record.positions, p.fen) ? record.positions[p.fen] : undefined
  if (!rec) return { top: null, commonMistakes: null, alternativesPerNote: null }
  const top = rec.lines.map((l) => l.san)
  const topUci = rec.lines.map((l) => l.uci)
  const explorerUci = [...p.notes, ...p.lesser].filter((m) => m.games >= rule.altMinGames).map((m) => m.uci)
  const noteUci = new Set(p.notes.map((m) => m.uci))
  const sanOf = new Map<string, string>([...[...p.notes, ...p.lesser, ...p.belowMin].map((m) => [m.uci, m.san] as [string, string]), ...rec.lines.map((l) => [l.uci, l.san] as [string, string])])
  const commonMistakes: string[] = []
  const alternativesPerNote = p.notes.map((n) => {
    if (!p.subEntries) return 0
    const picked = pickAlternativeUcis(explorerUci, topUci, n.uci, rule.maxAlternatives)
    if (p.commonMistakes) for (const u of picked) if (!noteUci.has(u) && !commonMistakes.includes(sanOf.get(u)!)) commonMistakes.push(sanOf.get(u)!)
    return picked.length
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
  const c = scope.positions.map((p) => ({ p, e: engineCandidates(p, record, scope.rule) }))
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
  out.push(`Generated by \`npm run notes:scope\` (scripts/notes-scope.ts, src/coach/notes/scope.ts) from \`${snapshotPath}\` (${snapshot.source ?? 'explorer'}, fetched ${snapshot.fetched ?? 'unknown'})${record ? ` and the recorded engine output \`${enginePath}\` (${record.engine.name}, ${record.engine.package})` : ''}. Do not edit the generated part by hand: \`npm run notes:scope -- --check\` and src/coach/notes/scope.test.ts fail when it is stale. The generated part ends with the marker line \`${SCOPE_GENERATED_END}\`; everything after that line is hand-written and is kept when the file is regenerated.`)
  out.push('')
  out.push(`## Rule (set \`${set}\`, M3 Part B item 5, D45)`)
  out.push('')
  const side = scope.rule.noteSide
  if (side !== undefined)
    out.push(
      `- Note side: ${SIDE_NAME[side]} (the side the owner plays). Only snapshot nodes with ${SIDE_NAME[side]} to move are in scope, so every note move is a ${SIDE_NAME[side]} move; ${SIDE_NAME[side === 'w' ? 'b' : 'w']}'s main moves only lead to the positions and get no notes.`,
    )
  out.push(`- Positions: every snapshot node with ${side !== undefined ? `${SIDE_NAME[side]} to move and ` : ''}\`total\` >= ${scope.rule.minTotal}. Nodes that are the same position reached by another move order (same positionKey) are merged; the position keeps the line of the first node in snapshot order with the highest total.`)
  out.push(`- Notes: for each position, every move with share >= ${scope.rule.minSharePercent}%, share = (white + draws + black) of the move / the node's \`total\` (exact integer comparison).`)
  out.push(`- commonMistakes: the ${scope.rule.commonMistakesPositions} positions with the highest \`total\` (ties: first appearance in the snapshot). Candidates = the searched alternatives of the position's packets (below) that are not note moves.`)
  out.push(`- ifDeviates: positions with at least two note moves (a real choice between main moves). ifDeviates candidates of a note = its packet's alternatives.`)
  out.push(`- Sub-entries (bounded, D45 T-310, capped in T-315): only commonMistakes and ifDeviates positions get per-alternative engine searches; every other position keeps the parent top-3 lines and explorer counts only. In such a packet the alternatives are at most ${scope.rule.maxAlternatives}: the explorer moves with at least ${scope.rule.altMinGames} games, most games first (the first ${scope.rule.maxAlternatives - 1}), plus the engine's best move that is not the note's move and not already taken (when there is none, the next explorer move). Moves below ${scope.rule.altMinGames} games keep their counts in \`explorer.moves\` but get no search unless they are that engine move.`)
  out.push('')
  out.push('## Counts')
  out.push('')
  out.push('| Measure | Count |')
  out.push('| --- | --- |')
  out.push(`| Snapshot nodes with total >= ${scope.rule.minTotal}${side !== undefined ? ` (${SIDE_NAME[side]} to move)` : ''} | ${t.nodes} |`)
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
  out.push(`| # | Line | Total | Nodes | Rank | Notes (>= ${scope.rule.minSharePercent}%) | Lesser (>= min games) | Below min | Sub-entries | Engine top 3 | commonMistakes candidates |`)
  out.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
  scope.positions.forEach((p, i) => {
    const e = engineCandidates(p, record, scope.rule)
    const subs = [p.commonMistakes ? 'commonMistakes' : '', p.ifDeviates ? 'ifDeviates' : ''].filter(Boolean).join(' + ') || '-'
    const below = p.belowMin.length === 0 ? '-' : p.belowMin.map((m) => `${m.san} ${m.games}`).join(', ')
    const top = e.top === null ? 'pending' : e.top.join(', ')
    const cm = !p.commonMistakes ? '-' : e.commonMistakes === null ? 'pending' : e.commonMistakes.length === 0 ? 'none' : e.commonMistakes.join(', ')
    out.push(`| ${i + 1} | ${numbered(p.line)} | ${p.total} | ${p.nodes} | ${p.rank} | ${fmtMoves(p.notes)} | ${fmtMoves(p.lesser)} | ${below} | ${subs} | ${top} | ${cm} |`)
  })
  out.push('')
  out.push(SCOPE_GENERATED_END)
  out.push('')
  return out.join('\n')
}

/**
 * T-311: the scope doc is a generated part followed by hand-written notes (the
 * note drafting log). The generated part (renderScopeMarkdown) ends with this
 * marker line; `npm run notes:scope -- --check` and scope.test.ts compare the
 * doc exactly up to and including the marker line, and regeneration keeps
 * everything after it.
 */
export const SCOPE_GENERATED_END = '<!-- end of generated part; hand-written notes below -->'

/** Index just past the marker line (its newline included), or -1 when the doc has no marker line. */
function generatedEnd(doc: string): number {
  const line = `${SCOPE_GENERATED_END}\n`
  if (doc.startsWith(line)) return line.length
  const at = doc.indexOf(`\n${line}`)
  return at < 0 ? -1 : at + 1 + line.length
}

/** The generated part of a scope doc: everything up to and including the marker line; null when the doc has no marker line. */
export function scopeDocGeneratedPart(doc: string): string | null {
  const end = generatedEnd(doc)
  return end < 0 ? null : doc.slice(0, end)
}

/** The hand-written tail of a scope doc: everything after the marker line ('' when there is none or no marker). */
export function scopeDocTail(doc: string): string {
  const end = generatedEnd(doc)
  return end < 0 ? '' : doc.slice(end)
}

/** Whether `doc`'s generated part is exactly `generated` (the hand-written tail is ignored). */
export function scopeDocIsFresh(doc: string, generated: string): boolean {
  return scopeDocGeneratedPart(doc) === generated
}

/** The doc to write on regeneration: the new generated part plus the existing doc's hand-written tail. */
export function mergeScopeDoc(generated: string, existing: string | null): string {
  return generated + (existing === null ? '' : scopeDocTail(existing))
}

/** inputs.json with `set` replaced by the scope inputs (other sets kept), serialised with sorted set names. */
export function renderInputs(existing: { sets: Record<string, ScopeInput[]> } | null, set: string, inputs: readonly ScopeInput[]): string {
  const sets: Record<string, ScopeInput[]> = { ...(existing?.sets ?? {}), [set]: inputs.map((i) => ({ positionKey: i.positionKey, line: [...i.line], move: i.move })) }
  const sorted: Record<string, ScopeInput[]> = {}
  for (const k of Object.keys(sets).sort()) sorted[k] = sets[k]
  return `${JSON.stringify({ sets: sorted }, null, 2)}\n`
}
