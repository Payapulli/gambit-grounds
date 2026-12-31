/**
 * Engine continuation past the end of the explorer data (T-707, D57).
 *
 * A line of the tree that ends only because the next position is not in the
 * explorer snapshot (`end: 'not-in-snapshot'`) is continued with Stockfish's
 * own line, built OFFLINE from the recorded D44 searches (depth 16, 1.5M
 * nodes, MultiPV 3, Clear Hash; data/repertoire/<id>.engine.json `positions`)
 * by the same generator as the tree (e2e/repertoire-build.spec.ts). Pure and
 * deterministic: the same record always gives the same nodes.
 *
 * Rules (constants below; recorded in the D57 addendum):
 * - AT YOUR POSITIONS: main = the best recorded line's move; accepted = the
 *   recorded top 3 within ACCEPT_MAX_CP_LOSS (50 cp) of the best
 *   (engineRule.ts acceptedScore), main first. Only the main move is an edge:
 *   the line follows Stockfish's main move (drill.ts takes another accepted
 *   move back visibly and plays the main move, the move still counts as
 *   correct).
 * - AT OPPONENT POSITIONS: the reply = the best recorded line's move, weight 1.
 * - LENGTH: until you have made CONTINUE_TARGET_YOUR_MOVES (8) of your moves
 *   in total, counted from the tree root along the node's first line (the
 *   position after your 8th move ends with `end: 'engine-length'`). It stops
 *   earlier on a DECIDED position (best line beyond CONTINUE_DECIDED_CP = 400
 *   cp either way, a mate score, or no legal move: `end: 'decided'`) or on a
 *   repeated position (the edge gets `repeats: true`, as in the book tree). A
 *   move into a position that is already a node links to it (transposition)
 *   and the continuation stops there; an edge that would close a cycle is a
 *   repeat.
 * - FLAGS: every engine-chosen edge has `engine: true`; the former leaf and
 *   every new node have `engine: true`; new nodes have no name, ECO code or
 *   candidates (no theory claims, never "book"). Engine nodes of yours become
 *   line items with `engine: true`.
 * - SIZE (tree file <= TREE_FILE_MAX_BYTES, 2.5 MB): the leaves to continue
 *   are chosen in two steps. (1) MANDATORY: the cheapest set of leaves such
 *   that no drill can end before 8 of your moves (drill walker rules: you may
 *   play any edge of yours, the opponent plays daily.ts eligible replies, so
 *   a reply whose branch cannot reach 8 is not drawn while a sibling can),
 *   plus every leaf such a set makes drill-reachable. (2) OPTIONAL: every
 *   other short leaf, most reachable first (planner reach weight w, then the
 *   reach weight with every move of yours followed, then first discovery),
 *   with the leaves it makes drill-reachable, while the estimated size stays
 *   within the budget (CONTINUE_BYTES_PER_MOVE per added move of yours). A
 *   leaf that is not continued keeps `end: 'not-in-snapshot'`; the drill
 *   then avoids it wherever a sibling reply reaches 8.
 */
import { Chess } from 'chess.js'
import { explorerUciToStandard } from '../chess/explorerUci'
import { normaliseFen } from '../openings/book'
import { acceptedScore, isMate } from './engineRule'
import type { Colour, RepertoireEnginePosition, TreeMove, TreeNode } from './types'

/** Your moves (from the tree root) an engine continuation goes to. */
export const CONTINUE_TARGET_YOUR_MOVES = 8
/** A position whose best line is beyond this many centipawns either way is decided: the continuation stops. */
export const CONTINUE_DECIDED_CP = 400
/** Largest allowed tree file (data/repertoire/<id>.tree.json), bytes. */
export const TREE_FILE_MAX_BYTES = 2_500_000
/**
 * Serialised file bytes per compact JSON byte, upper bound (packetsFile.ts
 * `serialise` indents; measured 1.19 to 1.20 on the committed trees before
 * T-707, 1.2x on the engine nodes).
 */
export const FILE_LAYOUT_FACTOR = 1.25
/** Estimated compact JSON bytes added per move of yours of a continuation (your node + item + opponent node). */
export const CONTINUE_BYTES_PER_MOVE = 2_300
/** Compact bytes kept free for the unusual-reply branches (T-661), which are added after the continuation. */
export const UNUSUAL_RESERVE_BYTES = 120_000

/** Engine data the continuation reads: the D44 MultiPV 3 search of a position, null when not recorded. */
export type ContinuationEngine = (fen: string) => RepertoireEnginePosition | null

/** The book tree the continuation works on (mutated by `continueTree`). */
export interface ContinuationInput {
  nodes: Record<string, TreeNode>
  /** Node keys in first-discovery order (new nodes are appended). */
  order: string[]
  rootKey: string
  colour: Colour
}

/** Your moves from the tree root to a node, along its first line. */
export function yourMovesAt(input: Pick<ContinuationInput, 'nodes' | 'rootKey'>, node: TreeNode): number {
  const root = input.nodes[input.rootKey]
  const plies = node.line.length - root.line.length
  return root.yours ? Math.ceil(plies / 2) : Math.floor(plies / 2)
}

function legalCount(fen: string): number {
  return new Chess(fen).moves().length
}

/** True when `n` is a leaf the continuation may extend: outside the snapshot, short of the target, a legal move to play. */
function isShortLeaf(input: Pick<ContinuationInput, 'nodes' | 'rootKey'>, n: TreeNode): boolean {
  return n.end === 'not-in-snapshot' && yourMovesAt(input, n) < CONTINUE_TARGET_YOUR_MOVES && legalCount(n.fen) > 0
}

/**
 * Most of your moves reachable from each node (you play main, the opponent
 * any reply; repeat edges end a path), where a leaf in `extended` counts as
 * reaching the target. Same rule as daily.ts maxYourMoves.
 */
function reachFn(input: ContinuationInput, extended: ReadonlySet<string>): (key: string) => number {
  const memo = new Map<string, number>()
  const busy = new Set<string>()
  const f = (k: string): number => {
    const c = memo.get(k)
    if (c !== undefined) return c
    const n = input.nodes[k]
    if (!n || busy.has(k)) return 0
    busy.add(k)
    let v = 0
    if (extended.has(k)) v = Math.max(0, CONTINUE_TARGET_YOUR_MOVES - yourMovesAt(input, n))
    else if (n.yours) {
      const main = n.moves.find((m) => m.main)
      if (main) v = 1 + (main.repeats ? 0 : f(main.to))
    } else for (const r of n.moves) v = Math.max(v, r.repeats ? 0 : f(r.to))
    busy.delete(k)
    memo.set(k, v)
    return v
  }
  return f
}

/** The replies a drill may draw at opponent node `n` with `y` of your moves played (daily.ts eligibleReplies). */
function eligible(n: TreeNode, y: number, reach: (k: string) => number): TreeMove[] {
  const r = n.moves.map((m) => y + (m.repeats ? 0 : reach(m.to)))
  if (r.length === 0) return []
  const need = Math.min(CONTINUE_TARGET_YOUR_MOVES, Math.max(...r))
  return n.moves.filter((_, i) => r[i] >= need)
}

/** Short leaves a drill can reach before the target when the leaves in `extended` are continued (drill walker rules). */
export function drillShortLeaves(input: ContinuationInput, extended: ReadonlySet<string>): string[] {
  const reach = reachFn(input, extended)
  const out = new Set<string>()
  const seen = new Set<string>()
  const go = (k: string, y: number): void => {
    if (y >= CONTINUE_TARGET_YOUR_MOVES) return
    const id = `${k}|${y}`
    if (seen.has(id)) return
    seen.add(id)
    const n = input.nodes[k]
    if (!n) return
    if (n.moves.length === 0) {
      if (!extended.has(k) && isShortLeaf(input, n)) out.add(k)
      return
    }
    if (n.yours) {
      for (const m of n.moves) if (!m.repeats) go(m.to, y + 1)
      return
    }
    for (const r of eligible(n, y, reach)) if (!r.repeats) go(r.to, y)
  }
  go(input.rootKey, 0)
  return [...out]
}

/**
 * The cheapest set of leaves whose continuation leaves no drill short of the
 * target (see header, step 1): at your node every edge must be covered; at an
 * opponent node every reply whose branch already reaches the target must be
 * covered (it stays eligible), else the cheapest reply. Cost = moves of yours
 * still to add.
 */
function mandatoryLeaves(input: ContinuationInput): string[] {
  const reach = reachFn(input, new Set())
  const memo = new Map<string, { cost: number; leaves: string[] }>()
  const INF = { cost: Number.POSITIVE_INFINITY, leaves: [] as string[] }
  const busy = new Set<string>()
  const f = (k: string, y: number): { cost: number; leaves: string[] } => {
    if (y >= CONTINUE_TARGET_YOUR_MOVES) return { cost: 0, leaves: [] }
    const id = `${k}|${y}`
    const c = memo.get(id)
    if (c) return c
    const n = input.nodes[k]
    if (!n || busy.has(id)) return INF
    busy.add(id)
    let v: { cost: number; leaves: string[] }
    if (n.moves.length === 0) {
      v = isShortLeaf(input, n) ? { cost: CONTINUE_TARGET_YOUR_MOVES - y, leaves: [k] } : n.end === 'not-in-snapshot' ? { cost: 0, leaves: [] } : INF
    } else if (n.yours) {
      v = { cost: 0, leaves: [] }
      for (const m of n.moves) {
        if (m.repeats) continue
        const s = f(m.to, y + 1)
        v = { cost: v.cost + s.cost, leaves: [...v.leaves, ...s.leaves] }
      }
    } else {
      const live = n.moves.filter((m) => !m.repeats)
      const forced = live.filter((m) => y + reach(m.to) >= CONTINUE_TARGET_YOUR_MOVES)
      if (forced.length > 0) {
        v = { cost: 0, leaves: [] }
        for (const m of forced) {
          const s = f(m.to, y)
          v = { cost: v.cost + s.cost, leaves: [...v.leaves, ...s.leaves] }
        }
      } else {
        v = INF
        for (const m of live) {
          const s = f(m.to, y)
          if (s.cost < v.cost) v = s
        }
      }
    }
    busy.delete(id)
    memo.set(id, v)
    return v
  }
  return [...new Set(f(input.rootKey, 0).leaves)]
}

/** Adds the leaves `set` makes drill-reachable until none is left (mutates `set`). */
function close(input: ContinuationInput, set: Set<string>): void {
  for (;;) {
    const more = drillShortLeaves(input, set)
    if (more.length === 0) return
    for (const k of more) set.add(k)
  }
}

/** Reach weight with every move of yours followed (each edge passes the full weight), for the priority order. */
function drillWeights(input: ContinuationInput): Map<string, number> {
  const indeg = new Map<string, number>()
  for (const k of input.order) indeg.set(k, indeg.get(k) ?? 0)
  for (const k of input.order) for (const m of input.nodes[k].moves) if (!m.repeats) indeg.set(m.to, (indeg.get(m.to) ?? 0) + 1)
  const w = new Map<string, number>(input.order.map((k) => [k, 0]))
  w.set(input.rootKey, 1)
  const queue = [...indeg].filter(([, d]) => d === 0).map(([k]) => k)
  while (queue.length > 0) {
    const k = queue.shift() as string
    const n = input.nodes[k]
    for (const m of n.moves) {
      if (m.repeats) continue
      const share = n.yours ? 1 : (m.weight ?? 0)
      w.set(m.to, (w.get(m.to) ?? 0) + (w.get(k) ?? 0) * share)
      const d = (indeg.get(m.to) as number) - 1
      indeg.set(m.to, d)
      if (d === 0) queue.push(m.to)
    }
  }
  return w
}

export interface ContinuationPlan {
  /** Leaves to continue, in processing order (mandatory first, then by priority). */
  leaves: string[]
  /** How many of `leaves` are mandatory (step 1). */
  mandatory: number
  /** Short leaves left as they are (over the size budget). */
  skipped: string[]
  /** The budget in moves of yours, and the moves the chosen leaves need at most. */
  budgetMoves: number
  plannedMoves: number
}

/**
 * Which short leaves to continue (see header, SIZE). `bookBytes` = compact
 * JSON bytes of the book tree (nodes and items), for the size budget.
 */
export function planContinuation(input: ContinuationInput, bookBytes: number): ContinuationPlan {
  const budgetMoves = Math.max(0, Math.floor((TREE_FILE_MAX_BYTES / FILE_LAYOUT_FACTOR - UNUSUAL_RESERVE_BYTES - bookBytes) / CONTINUE_BYTES_PER_MOVE))
  const need = (k: string): number => CONTINUE_TARGET_YOUR_MOVES - yourMovesAt(input, input.nodes[k])
  const cost = (s: ReadonlySet<string>): number => [...s].reduce((a, k) => a + need(k), 0)
  const chosen = new Set(mandatoryLeaves(input))
  close(input, chosen)
  const mandatory = [...chosen]
  const sortedMandatory = input.order.filter((k) => chosen.has(k))
  const index = new Map(input.order.map((k, i) => [k, i]))
  const dw = drillWeights(input)
  const rest = input.order
    .filter((k) => !chosen.has(k) && isShortLeaf(input, input.nodes[k]))
    .sort((a, b) => input.nodes[b].w - input.nodes[a].w || (dw.get(b) ?? 0) - (dw.get(a) ?? 0) || (index.get(a) as number) - (index.get(b) as number))
  const optional: string[] = []
  const skipped: string[] = []
  let used = cost(chosen)
  for (const k of rest) {
    if (chosen.has(k)) continue
    const trial = new Set(chosen)
    trial.add(k)
    close(input, trial)
    const c = cost(trial)
    if (c > budgetMoves) {
      skipped.push(k)
      continue
    }
    for (const x of input.order) if (trial.has(x) && !chosen.has(x)) optional.push(x)
    for (const x of trial) chosen.add(x)
    used = c
  }
  return {
    leaves: [...sortedMandatory, ...optional],
    mandatory: mandatory.length,
    skipped: skipped.filter((k) => !chosen.has(k)),
    budgetMoves,
    plannedMoves: used,
  }
}

function play(fen: string, raw: string): { san: string; uci: string; fen: string } {
  const uci = explorerUciToStandard(fen, raw)
  const c = new Chess(fen)
  let m
  try {
    m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), ...(uci.length > 4 ? { promotion: uci[4] } : {}) })
  } catch {
    throw new Error(`illegal move ${raw} in ${fen}`)
  }
  return { san: m.san, uci: m.lan, fen: c.fen() }
}

/** Position keys along a SAN line from the initial position (the start position included). */
function lineKeys(line: readonly string[]): Set<string> {
  const c = new Chess()
  const out = new Set([normaliseFen(c.fen())])
  for (const san of line) {
    c.move(san)
    out.add(normaliseFen(c.fen()))
  }
  return out
}

/** True when `target` can be reached from `from` over followed (non-repeat) edges. */
function reaches(nodes: Record<string, TreeNode>, from: string, target: string): boolean {
  const seen = new Set<string>()
  const stack = [from]
  while (stack.length > 0) {
    const k = stack.pop() as string
    if (k === target) return true
    if (seen.has(k)) continue
    seen.add(k)
    for (const m of nodes[k]?.moves ?? []) if (!m.repeats) stack.push(m.to)
  }
  return false
}

function decided(rec: RepertoireEnginePosition): boolean {
  const best = rec.lines[0].scoreStm
  return isMate(best) || Math.abs(best.cp) > CONTINUE_DECIDED_CP
}

export interface ContinuationResult {
  plan: ContinuationPlan
  /** Leaves actually continued (the plan's, plus short leaves a continuation transposed into). */
  continued: string[]
  /** Full FENs without recorded engine data (collect mode); empty when complete. */
  missing: string[]
}

/**
 * Continues the planned leaves of `input` with the engine (see header).
 * Mutates `input.nodes` and `input.order`. With `collectMissing` a missing
 * search is listed and that continuation stops; otherwise it throws (never a
 * guess). Reach weights and items are NOT computed here (tree.ts does that).
 */
export function continueTree(input: ContinuationInput, engine: ContinuationEngine, bookBytes: number, collectMissing: boolean): ContinuationResult {
  const plan = planContinuation(input, bookBytes)
  const queue = [...plan.leaves]
  const done = new Set<string>()
  const continued: string[] = []
  const missing: string[] = []
  const opp: Colour = input.colour === 'white' ? 'black' : 'white'
  for (;;) {
    if (queue.length === 0) {
      // Engine lines can transpose into book nodes and make other short leaves drill-reachable:
      // continue whatever a drill can still reach before the target on the tree as it now stands.
      const more = drillShortLeaves(input, new Set()).filter((k) => !done.has(k))
      if (more.length === 0) break
      queue.push(...more)
    }
    const leafKey = queue.shift() as string
    if (done.has(leafKey)) continue
    done.add(leafKey)
    const leaf = input.nodes[leafKey]
    if (!isShortLeaf(input, leaf)) continue
    continued.push(leafKey)
    const onLine = lineKeys(leaf.line)
    let node = leaf
    let y = yourMovesAt(input, leaf)
    for (;;) {
      if (y >= CONTINUE_TARGET_YOUR_MOVES) {
        node.end = 'engine-length'
        node.engine = true
        break
      }
      if (legalCount(node.fen) === 0) {
        node.end = 'decided'
        node.engine = true
        break
      }
      const rec = engine(node.fen)
      if (!rec) {
        if (!collectMissing) throw new Error(`no recorded engine data for ${node.fen} (engine continuation, T-707)`)
        missing.push(node.fen)
        break
      }
      node.engine = true
      if (decided(rec)) {
        node.end = 'decided'
        break
      }
      const best = rec.lines[0]
      const p = play(node.fen, best.uci)
      const to = normaliseFen(p.fen)
      const edge: TreeMove = {
        san: p.san,
        uci: p.uci,
        games: 0,
        share: 0,
        weight: node.yours ? null : 1,
        accepted: node.yours ? true : null,
        main: node.yours,
        to,
        repeats: false,
        engine: true,
      }
      if (node.yours) {
        node.main = p.san
        node.engineTop = rec.lines.map((l) => ({ san: l.san, uci: l.uci, scoreStm: l.scoreStm }))
      }
      node.moves = [edge]
      node.end = null
      if (onLine.has(to)) {
        edge.repeats = true
        break
      }
      const existing = input.nodes[to]
      if (existing) {
        // Transposition: link and stop (the node has its own continuation); a cycle is a repeat.
        if (reaches(input.nodes, to, node.key)) edge.repeats = true
        else if (!done.has(to) && isShortLeaf(input, existing)) queue.push(to)
        else {
          // The engine line transposed into a book node: the short leaves below it are now drill-reachable
          // through this line, so they continue too (the plan could not know where the line would go).
          const seen = new Set<string>()
          const stack = [to]
          while (stack.length > 0) {
            const k = stack.pop() as string
            if (seen.has(k)) continue
            seen.add(k)
            const x = input.nodes[k]
            if (!x) continue
            if (!done.has(k) && isShortLeaf(input, x)) queue.push(k)
            for (const m of x.moves) if (!m.repeats) stack.push(m.to)
          }
        }
        break
      }
      const yoursNext = !node.yours
      const fresh: TreeNode = {
        key: to,
        fen: p.fen,
        line: [...node.line, p.san],
        sideToMove: yoursNext ? input.colour : opp,
        yours: yoursNext,
        inSnapshot: false,
        total: 0,
        name: null,
        eco: null,
        end: null,
        moves: [],
        candidates: [],
        main: null,
        engineDisagrees: false,
        w: 0,
        engine: true,
      }
      input.nodes[to] = fresh
      input.order.push(to)
      onLine.add(to)
      if (node.yours) y++
      node = fresh
    }
  }
  return { plan, continued, missing }
}

/** The accepted moves of an engine node of yours: the recorded top lines within 50 cp of the best, main first. */
export function engineAccepted(node: Pick<TreeNode, 'engineTop'>): string[] {
  const top = node.engineTop ?? []
  if (top.length === 0) return []
  const best = top[0].scoreStm
  return top.filter((l, i) => i === 0 || acceptedScore(l.scoreStm, best)).map((l) => l.san)
}
