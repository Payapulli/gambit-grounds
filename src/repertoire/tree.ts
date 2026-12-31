/**
 * Pure line-tree builder (docs/milestones/M4-daily-lines.md section 1, D47).
 *
 * buildLineTree(openingConfig, snapshot, book, engineRecord) turns an explorer
 * snapshot plus RECORDED engine data into the opening's line tree. No engine,
 * no network: every input is a plain value, so the result is reproducible.
 *
 * Rules (normative in the milestone; constants below, extra choices in D47):
 * - Share of a move = (white + draws + black games of the move) / node
 *   `total`, tested with exact integers (games * 100 >= pct * total).
 * - YOUR positions (side to move = opening colour): candidates = explorer
 *   moves with share >= 5 %. A candidate is ACCEPTED when it is one of the
 *   recorded engine top lines (MultiPV 3) and, from the side-to-move view
 *   (`scoreStm`), within 50 cp of the best line. Mate: if the best line mates
 *   for the side to move, only mating lines are accepted (any mate length); a
 *   line in which the side to move gets mated is never accepted. MAIN = the
 *   most played accepted move; if none is accepted, the most played candidate,
 *   flagged `engineDisagrees`. The tree continues after every accepted move
 *   and after the main move; other candidates are listed but not followed.
 * - PREFERRED moves (T-606, openings.json `prefer`): every move of yours on
 *   a preferred line is accepted at its position whatever the engine says
 *   (added as a candidate even below 5 %), marked `preferred`, and followed
 *   like any accepted move. MAIN stays the most played ENGINE-accepted move;
 *   only when the engine accepts none is it the most played preferred move.
 *   A preferred move outside the recorded top lines is scored from the
 *   recorded search (same D44 budget) of the position after it, so the item
 *   carries the engine's real verdict (`LineItem.preferred`). Every preferred
 *   line must be followed by the tree move by move, else the build throws.
 * - OPPONENT positions: replies = explorer moves with share >= 2 % AND >= 20
 *   games; weight = games / sum of the reply games.
 * - A move to a position that is not a snapshot node ends the line there
 *   (the leaf is kept with `end: 'not-in-snapshot'`, it is not a line item).
 * - Positions are keyed by the first four FEN fields, so transpositions are one
 *   node. If several snapshot nodes have the same key, the one with the
 *   largest `total` is used (first in snapshot order on ties), as
 *   src/openings/explorer.ts. A move back to a position on the current line (a
 *   cycle) is kept as an edge with `repeats: true` and never followed.
 * - Ties in game counts are broken by SAN (ascending).
 * - Missing engine data for a YOUR position with candidates throws an Error
 *   naming the FEN (never a guess); `engineFensNeeded` lists what to record.
 * - Line items = your positions in the snapshot that have candidates. Reach
 *   weight w: root 1, an opponent node passes w * weight along each reply, your
 *   node passes all of w along its main move only; a merged node sums its
 *   incoming paths. Items reached only through non-main accepted moves have w 0.
 * - ENGINE CONTINUATION (T-707, D57): when the record has `continuation`
 *   set and the book tree is complete, the
 *   short `not-in-snapshot` leaves a drill can reach are continued with
 *   Stockfish's own line from the recorded D44 searches (continuation.ts:
 *   your move = best, accepted = top 3 within 50 cp, opponent = best reply)
 *   until 8 of your moves from the root, a decided position or a repeat,
 *   within the 2.5 MB tree file budget. Engine edges, nodes and items carry
 *   `engine: true`, no names and no candidates. Reach weights are recomputed
 *   over the extended tree.
 * - UNUSUAL replies (T-661, D56): when the record has `unusual` searches the
 *   tree also gets `unusual` branches (src/repertoire/unusual.ts), kept apart
 *   from `nodes` and `items`; without them the tree is exactly as before.
 */
import { Chess } from 'chess.js'
import { explorerUciToStandard } from '../chess/explorerUci'
import type { Score } from '../engine/uci'
import { normaliseFen } from '../openings/book'
import type { ExplorerSnapshot, ExplorerNode } from '../openings/explorer'
import { ACCEPT_MAX_CP_LOSS, acceptedScore, isMate } from './engineRule'
import { preferredLineMoves } from './openings'
import { buildUnusualBranches, recordUnusualEngine } from './unusual'
import { CONTINUE_TARGET_YOUR_MOVES, continueTree, engineAccepted } from './continuation'
import type {
  Candidate,
  PreferredMove,
  Colour,
  LineItem,
  LineTree,
  NameSource,
  OpeningConfig,
  RepertoireEngineBudget,
  RepertoireEnginePosition,
  RepertoireEngineRecord,
  TreeMove,
  TreeNode,
} from './types'

/** Candidate threshold at your positions, percent of the node's games. */
export const CANDIDATE_MIN_SHARE_PCT = 5
/** Accepted: within this many centipawns of the engine's best line (engineRule.ts). */
export { ACCEPT_MAX_CP_LOSS }
/** Opponent reply thresholds. */
export const REPLY_MIN_SHARE_PCT = 2
export const REPLY_MIN_GAMES = 20

/** The D44 top-3 budget every recorded position must use (equal to PACKET_ENGINE_BUDGET; tested). */
export const REPERTOIRE_ENGINE_BUDGET: RepertoireEngineBudget = {
  depth: 16,
  nodes: 1_500_000,
  multiPv: 3,
  clearHash: true,
  go: 'go depth 16 nodes 1500000',
}

/**
 * Lichess writes castling as king-takes-rook (e1h1); chess.js wants e1g1. Only
 * a king on its start square is translated (src/chess/explorerUci.ts, T-420).
 */
export function standardUci(position: string | { fen(): string }, raw: string): string {
  return explorerUciToStandard(position, raw)
}

interface Played {
  san: string
  uci: string
  fen: string
}

/** Play a UCI move on a copy of `fen`; throws on an illegal move. */
function playUci(fen: string, raw: string): Played {
  const uci = standardUci(fen, raw)
  const c = new Chess(fen)
  let m
  try {
    m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), ...(uci.length > 4 ? { promotion: uci[4] } : {}) })
  } catch {
    throw new Error(`illegal move ${raw} in ${fen}`)
  }
  return { san: m.san, uci: m.lan, fen: c.fen() }
}

function colourOf(fen: string): Colour {
  return fen.split(' ')[1] === 'w' ? 'white' : 'black'
}

function gamesOf(m: { white: number; draws: number; black: number }): number {
  return m.white + m.draws + m.black
}

/** share >= pct % of total, exact integer test. */
function atLeastPct(games: number, total: number, pct: number): boolean {
  return total > 0 && games * 100 >= pct * total
}

/**
 * True when `san` is an explorer book move at `node` (T-607): one of its
 * candidates with share >= CANDIDATE_MIN_SHARE_PCT (exact integer test on the
 * node total). A preferred candidate below 5 % does not count (it is accepted anyway).
 */
export function isExplorerBookMove(node: Pick<TreeNode, 'candidates' | 'total'> | undefined, san: string): boolean {
  if (!node) return false
  return node.candidates.some((c) => c.san === san && atLeastPct(c.games, node.total, CANDIDATE_MIN_SHARE_PCT))
}

function byGamesThenSan<T extends { games: number; san: string }>(a: T, b: T): number {
  return b.games - a.games || (a.san < b.san ? -1 : a.san > b.san ? 1 : 0)
}

function sameBudget(a: RepertoireEngineBudget, b: RepertoireEngineBudget): boolean {
  return a.depth === b.depth && a.nodes === b.nodes && a.multiPv === b.multiPv && a.clearHash === b.clearHash && a.go === b.go
}

// ---- snapshot index -----------------------------------------------------------------

interface SnapshotIndex {
  rootFen: string
  rootLine: string[]
  nodes: Map<string, ExplorerNode>
}

function indexSnapshot(config: OpeningConfig, snapshot: ExplorerSnapshot): SnapshotIndex {
  // The config's SAN start must be the snapshot's UCI start.
  const c = new Chess()
  const startUci: string[] = []
  for (const san of config.start) {
    let m
    try {
      m = c.move(san)
    } catch {
      throw new Error(`opening ${config.id}: illegal start move ${san}`)
    }
    startUci.push(m.lan)
  }
  const snapStart: string[] = []
  let startFen = new Chess().fen()
  for (const raw of snapshot.start) {
    let p: Played
    try {
      p = playUci(startFen, raw)
    } catch {
      throw new Error(`opening ${config.id}: illegal snapshot start move ${raw}`)
    }
    snapStart.push(p.uci)
    startFen = p.fen
  }
  if (startUci.join(' ') !== snapStart.join(' ')) {
    throw new Error(`opening ${config.id}: start ${startUci.join(' ')} does not match snapshot start ${snapStart.join(' ')}`)
  }
  const nodes = new Map<string, ExplorerNode>()
  for (const node of snapshot.nodes) {
    let fen = new Chess().fen()
    for (const uci of node.play) fen = playUci(fen, uci).fen
    const key = normaliseFen(fen)
    const existing = nodes.get(key)
    if (!existing || existing.total < node.total) nodes.set(key, node)
  }
  return { rootFen: c.fen(), rootLine: [...config.start], nodes }
}

// ---- engine rule -------------------------------------------------------------------

/** The recorded search of `fen`, checked; null when missing. Throws when present but inconsistent. */
function recordedPosition(fen: string, record: RepertoireEngineRecord): RepertoireEnginePosition | null {
  const key = normaliseFen(fen)
  if (!Object.prototype.hasOwnProperty.call(record.positions, key)) return null
  const r = record.positions[key]
  if (normaliseFen(r.fen) !== key) throw new Error(`engine record entry ${key} holds the FEN ${r.fen}`)
  const legal = new Chess(fen).moves().length
  const want = Math.min(record.budget.multiPv, legal)
  if (r.lines.length !== want) throw new Error(`expected ${want} engine lines for ${fen}, got ${r.lines.length}`)
  for (const l of r.lines) {
    const p = playUci(fen, l.uci)
    if (p.san !== l.san) throw new Error(`recorded line ${l.uci} is ${p.san}, not ${l.san}, in ${fen}`)
  }
  return r
}

/**
 * Whether a move with side-to-move score `s` is accepted against the best
 * line's score `best` (both side-to-move view). See the header rule; the
 * code lives in engineRule.ts (shared with unusual.ts, T-661).
 */
export { acceptedScore }

/** Candidates of your position with their engine verdicts, most games first. */
export function judgeCandidates(fen: string, node: ExplorerNode, engine: RepertoireEnginePosition): Candidate[] {
  const best = engine.lines[0].scoreStm
  const out: Candidate[] = []
  for (const m of node.moves) {
    const games = gamesOf(m)
    if (!atLeastPct(games, node.total, CANDIDATE_MIN_SHARE_PCT)) continue
    const p = playUci(fen, m.uci)
    const rank = engine.lines.findIndex((l) => l.uci === p.uci)
    const scoreStm = rank >= 0 ? engine.lines[rank].scoreStm : null
    out.push({
      san: p.san,
      uci: p.uci,
      games,
      share: games / node.total,
      engineRank: rank >= 0 ? rank + 1 : null,
      scoreStm,
      accepted: scoreStm !== null && acceptedScore(scoreStm, best),
    })
  }
  return out.sort(byGamesThenSan)
}

/**
 * The candidate of preferred move `san` at your position `fen` (T-606),
 * added to `candidates` when it is below the candidate share (games from the
 * snapshot, 0 when absent). A preferred move outside the recorded top lines
 * gets its score from the recorded search of the position AFTER it (negated
 * to your view); when that record is missing it is listed in `missing`
 * (collect mode) or the build throws.
 */
function preferredCandidate(
  fen: string,
  san: string,
  snap: ExplorerNode,
  engine: RepertoireEnginePosition,
  candidates: Candidate[],
  record: RepertoireEngineRecord,
  collectMissing: boolean,
  missing: string[],
): Candidate {
  const c = new Chess(fen)
  const m = c.move(san) // legal: validated by preferredLineMoves on the same line
  let cand = candidates.find((x) => x.uci === m.lan)
  if (!cand) {
    const snapMove = snap.moves.find((x) => standardUci(fen, x.uci) === m.lan)
    const games = snapMove ? gamesOf(snapMove) : 0
    const rank = engine.lines.findIndex((l) => l.uci === m.lan)
    cand = {
      san: m.san,
      uci: m.lan,
      games,
      share: snap.total > 0 ? games / snap.total : 0,
      engineRank: rank >= 0 ? rank + 1 : null,
      scoreStm: rank >= 0 ? engine.lines[rank].scoreStm : null,
      accepted: false,
    }
    candidates.push(cand)
  }
  if (cand.engineRank === null) {
    const after = c.fen()
    const r = recordedPosition(after, record)
    if (!r) {
      if (!collectMissing) throw new Error(`no recorded engine data for ${after}, the position after the preferred move ${san} (opening tree)`)
      if (c.moves().length > 0) missing.push(after)
    } else if (r.lines.length > 0) {
      cand.scoreStm = negate(r.lines[0].scoreStm)
    }
  }
  return cand
}

function negate(s: Score): Score {
  return isMate(s) ? { mate: s.mate === 0 ? 0 : -s.mate } : { cp: s.cp === 0 ? 0 : -s.cp }
}

// ---- builder -----------------------------------------------------------------------

interface Walk {
  tree: LineTree
  missing: string[]
}

function walk(
  config: OpeningConfig,
  snapshot: ExplorerSnapshot,
  book: NameSource | null,
  record: RepertoireEngineRecord,
  collectMissing: boolean,
): Walk {
  if (!sameBudget(record.budget, REPERTOIRE_ENGINE_BUDGET)) {
    throw new Error(`engine record budget ${JSON.stringify(record.budget)} is not the D44 budget ${JSON.stringify(REPERTOIRE_ENGINE_BUDGET)}`)
  }
  const idx = indexSnapshot(config, snapshot)
  const rootKey = normaliseFen(idx.rootFen)
  if (!idx.nodes.has(rootKey)) throw new Error(`opening ${config.id}: the root position is not in the snapshot`)

  const nodes: Record<string, TreeNode> = {}
  const order: string[] = []
  const onPath = new Set<string>()
  const missing: string[] = []
  // T-606: your preferred moves per position key (SAN).
  const preferredAt = new Map<string, Set<string>>()
  for (const line of config.prefer ?? []) {
    for (const p of preferredLineMoves(config, line)) {
      if (!p.yours) continue
      const s = preferredAt.get(p.key) ?? new Set<string>()
      s.add(p.san)
      preferredAt.set(p.key, s)
    }
  }
  /** Engine top lines per your node with a preferred move (for the item's PreferredMove data). */
  const engineTopAt = new Map<string, { san: string; scoreStm: Score }[]>()

  const visit = (fen: string, line: string[]): void => {
    const key = normaliseFen(fen)
    const snap = idx.nodes.get(key)
    const sideToMove = colourOf(fen)
    const looked = book ? book.lookup(fen) : null
    const node: TreeNode = {
      key,
      fen,
      line,
      sideToMove,
      yours: sideToMove === config.colour,
      inSnapshot: snap !== undefined,
      total: snap ? snap.total : 0,
      name: looked?.name ?? snap?.opening ?? null,
      eco: looked?.name ? looked.eco : null,
      end: null,
      moves: [],
      candidates: [],
      main: null,
      engineDisagrees: false,
      w: 0,
    }
    nodes[key] = node
    order.push(key)
    if (!snap) {
      node.end = 'not-in-snapshot'
      return
    }

    const outgoing: { m: TreeMove; fen: string }[] = []
    if (node.yours) {
      const preferred = preferredAt.get(key)
      const hasCandidate = snap.moves.some((m) => atLeastPct(gamesOf(m), snap.total, CANDIDATE_MIN_SHARE_PCT)) || preferred !== undefined
      if (hasCandidate) {
        const engine = recordedPosition(fen, record)
        if (!engine) {
          if (!collectMissing) throw new Error(`no recorded engine data for ${fen} (opening ${config.id})`)
          missing.push(fen)
          node.end = 'no-moves'
          return
        }
        node.candidates = judgeCandidates(fen, snap, engine)
        // Main move: the engine's choice (most played engine-accepted move) before any preferred move is added.
        const engineMain = node.candidates.find((c) => c.accepted)
        if (preferred) {
          engineTopAt.set(key, engine.lines.map((l) => ({ san: l.san, scoreStm: l.scoreStm })))
          for (const san of preferred) {
            const c = preferredCandidate(fen, san, snap, engine, node.candidates, record, collectMissing, missing)
            c.preferred = true
            c.accepted = true
          }
          node.candidates.sort(byGamesThenSan)
        }
        const accepted = node.candidates.filter((c) => c.accepted)
        const main = engineMain ?? accepted[0] ?? node.candidates[0]
        node.main = main.san
        node.engineDisagrees = accepted.length === 0
        const follow = [main, ...accepted.filter((c) => c !== main)]
        for (const c of follow) {
          const p = playUci(fen, c.uci)
          outgoing.push({
            m: { san: c.san, uci: c.uci, games: c.games, share: c.share, weight: null, accepted: c.accepted, main: c === main, to: normaliseFen(p.fen), repeats: false },
            fen: p.fen,
          })
        }
      }
    } else {
      const replies = snap.moves
        .filter((m) => gamesOf(m) >= REPLY_MIN_GAMES && atLeastPct(gamesOf(m), snap.total, REPLY_MIN_SHARE_PCT))
        .map((m) => ({ ...playUci(fen, m.uci), games: gamesOf(m) }))
        .sort(byGamesThenSan)
      const sum = replies.reduce((s, r) => s + r.games, 0)
      for (const r of replies) {
        outgoing.push({
          m: { san: r.san, uci: r.uci, games: r.games, share: r.games / snap.total, weight: r.games / sum, accepted: null, main: false, to: normaliseFen(r.fen), repeats: false },
          fen: r.fen,
        })
      }
    }
    if (outgoing.length === 0) {
      node.end = 'no-moves'
      return
    }
    node.moves = outgoing.map((o) => o.m)
    onPath.add(key)
    for (const o of outgoing) {
      if (onPath.has(o.m.to)) {
        o.m.repeats = true
        continue
      }
      if (nodes[o.m.to]) continue // transposition: already built
      visit(o.fen, [...line, o.m.san])
    }
    onPath.delete(key)
  }

  visit(idx.rootFen, idx.rootLine)
  computeReach(nodes, rootKey)

  // T-707 (D57): continue the short not-in-snapshot leaves with Stockfish's line (continuation.ts), only
  // once the book tree is complete (the plan depends on the book tree's main moves and reach weights).
  if (missing.length === 0 && record.continuation) {
    if (record.continuation.targetYourMoves !== CONTINUE_TARGET_YOUR_MOVES) {
      throw new Error(`engine record continuation target ${record.continuation.targetYourMoves} is not ${CONTINUE_TARGET_YOUR_MOVES}`)
    }
    const bookBytes = JSON.stringify({ nodes, items: buildItems(nodes, order, engineTopAt) }).length
    const engine = (fen: string) => recordedPosition(fen, record)
    const r = continueTree({ nodes, order, rootKey, colour: config.colour }, engine, bookBytes, collectMissing)
    for (const f of r.missing) missing.push(f)
    for (const n of Object.values(nodes)) n.w = 0
    computeReach(nodes, rootKey)
  }

  const items = buildItems(nodes, order, engineTopAt)
  const tree: LineTree = { opening: config, rootKey, nodes, items }
  if (missing.length === 0) checkPreferredLines(tree)
  // T-661: unusual replies only when the record has the MultiPV 10 searches; missing data throws (never a guess).
  if (!collectMissing && missing.length === 0 && record.unusual) {
    tree.unusual = buildUnusualBranches(tree, recordUnusualEngine(record), false).branches
  }
  return { tree, missing }
}

/** Line items in first-discovery order: your positions with a main move (book items, then T-707 engine items). */
function buildItems(nodes: Record<string, TreeNode>, order: readonly string[], engineTopAt: ReadonlyMap<string, { san: string; scoreStm: Score }[]>): LineItem[] {
  const items: LineItem[] = []
  for (const key of order) {
    const n = nodes[key]
    if (!n.yours || n.main === null) continue
    if (n.engine && n.engineTop) {
      // T-707: past the end of the explorer data. main = Stockfish's best, accepted = top 3 within 50 cp; no name, never book.
      items.push({
        key,
        fen: n.fen,
        line: n.line,
        moveNumber: Number(n.fen.split(' ')[5]),
        main: n.main,
        accepted: engineAccepted(n),
        engineDisagrees: false,
        w: n.w,
        name: null,
        eco: null,
        engine: true,
      })
      continue
    }
    const item: LineItem = {
      key,
      fen: n.fen,
      line: n.line,
      moveNumber: Number(n.fen.split(' ')[5]),
      main: n.main,
      accepted: n.candidates.filter((c) => c.accepted).map((c) => c.san),
      engineDisagrees: n.engineDisagrees,
      w: n.w,
      name: n.name,
      eco: n.eco,
    }
    const top = engineTopAt.get(key)
    const pref = n.candidates.filter((c) => c.preferred)
    if (top && pref.length > 0) {
      item.preferred = pref.map((c): PreferredMove => {
        const to = n.moves.find((m) => m.uci === c.uci)?.to
        return {
          san: c.san,
          engineAccepted: c.engineRank !== null && c.scoreStm !== null && acceptedScore(c.scoreStm, top[0].scoreStm),
          engineRank: c.engineRank,
          scoreStm: c.scoreStm,
          engineTop: top,
          games: c.games,
          share: c.share,
          name: to && nodes[to] ? nodes[to].name : null,
        }
      })
    }
    items.push(item)
  }
  return items
}

/**
 * Every preferred line must be followed by the tree move by move (T-606):
 * your moves are accepted edges, the opponent's moves are snapshot replies.
 * Throws naming the line and the first move that is not an edge.
 */
function checkPreferredLines(tree: LineTree): void {
  const o = tree.opening
  for (const line of o.prefer ?? []) {
    let key = tree.rootKey
    for (const p of preferredLineMoves(o, line)) {
      const n = tree.nodes[key]
      const edge = n?.moves.find((m) => m.san === p.san && !m.repeats)
      if (!edge) throw new Error(`opening ${o.id}: prefer line "${line}" leaves the tree at ${p.san} (not a ${p.yours ? 'followed move' : 'snapshot reply'} there)`)
      key = edge.to
    }
  }
}

/**
 * Reach weights over the DAG (repeat edges excluded): root 1; opponent nodes
 * pass w * weight per reply, your nodes pass w along the main move only.
 */
function computeReach(nodes: Record<string, TreeNode>, rootKey: string): void {
  const indeg = new Map<string, number>()
  for (const n of Object.values(nodes)) indeg.set(n.key, indeg.get(n.key) ?? 0)
  for (const n of Object.values(nodes)) {
    for (const m of n.moves) if (!m.repeats) indeg.set(m.to, (indeg.get(m.to) ?? 0) + 1)
  }
  nodes[rootKey].w = 1
  const queue = [...indeg].filter(([, d]) => d === 0).map(([k]) => k)
  let done = 0
  while (queue.length > 0) {
    const n = nodes[queue.shift() as string]
    done++
    for (const m of n.moves) {
      if (m.repeats) continue
      const share = n.yours ? (m.main ? 1 : 0) : (m.weight as number)
      nodes[m.to].w += n.w * share
      const d = (indeg.get(m.to) as number) - 1
      indeg.set(m.to, d)
      if (d === 0) queue.push(m.to)
    }
  }
  if (done !== Object.keys(nodes).length) throw new Error('line tree is not acyclic (internal error)')
}

/** Build the opening's line tree. Throws on missing engine data (with the FEN) or inconsistent input. */
export function buildLineTree(
  openingConfig: OpeningConfig,
  snapshot: ExplorerSnapshot,
  book: NameSource | null,
  engineRecord: RepertoireEngineRecord,
): LineTree {
  return walk(openingConfig, snapshot, book, engineRecord, false).tree
}

/**
 * Full FENs of your positions the tree reaches with the current record but
 * that have no recorded engine data yet (sorted). A generator records them and
 * calls this again until it returns [] (which positions are reached depends on
 * the engine's verdicts).
 */
export function engineFensNeeded(
  openingConfig: OpeningConfig,
  snapshot: ExplorerSnapshot,
  engineRecord: RepertoireEngineRecord,
): string[] {
  return [...new Set(walk(openingConfig, snapshot, null, engineRecord, true).missing)].sort()
}

/**
 * T-661: full FENs the unusual-reply branches still need, once the main tree
 * is complete (engineFensNeeded returns []): `wide` = opponent nodes to search
 * with MultiPV 10 (record.unusual.positions), `top` = punishing-line
 * positions to search with the D44 MultiPV 3 budget (record.positions). Both
 * sorted. A generator records them and calls again until both are empty.
 */
export function unusualFensNeeded(
  openingConfig: OpeningConfig,
  snapshot: ExplorerSnapshot,
  engineRecord: RepertoireEngineRecord,
): { wide: string[]; top: string[] } {
  const { unusual: _ignored, ...base } = engineRecord
  void _ignored
  const tree = walk(openingConfig, snapshot, null, base, false).tree
  const r = buildUnusualBranches(tree, recordUnusualEngine(engineRecord), true)
  return { wide: [...new Set(r.missingWide)].sort(), top: [...new Set(r.missingTop)].sort() }
}
