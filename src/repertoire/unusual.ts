/**
 * Unusual opponent replies (T-661, D56): engine-found dubious moves at the
 * first opponent nodes of a line tree, each with an engine-built punishing
 * line. Pure: every engine verdict comes from an `UnusualEngine` (the
 * recorded data/repertoire/<id>.engine.json in the app and the build, a fake
 * in unit tests). No names, no theory: branches carry engine data only.
 *
 * Rules (constants below; choices recorded in the D56 addendum):
 * - OPPONENT NODES: the first UNUSUAL_OPPONENT_NODES (4) opponent positions
 *   on the tree's MAIN PATH (D49 T-504 definition): from the root you play the
 *   node's main move, the opponent plays its reply with the most games (the
 *   first listed edge, ties by SAN); a repeat edge or a leaf ends the path.
 * - SCORES at such a node: its MultiPV 10 search (D44 depth/nodes/Clear
 *   Hash, `record.unusual`) scores its ten lines; every OTHER legal move is
 *   scored by the recorded D44 MultiPV 3 search of the position after it,
 *   negated to the mover's view (the T-606 preferred-move method). Reason:
 *   on the real data the ten best moves of an early opening position are
 *   all within 80 cp of the best (Vienna, 2026-12-27: every node), so the
 *   MultiPV 10 lines alone hold no move in the window.
 * - SELECTION: a move whose `evalLossCp` = best - score (opponent's
 *   side-to-move view, centipawns, best = the MultiPV 10 best line) has
 *   UNUSUAL_MIN_LOSS_CP (80) <= loss <= UNUSUAL_MAX_LOSS_CP (350), that is not
 *   a reply edge of the node and does not lead to a position that is already
 *   a node of the tree (no duplicate of a master reply, no transposition back
 *   into the book). Mate scores never qualify, and a node whose best line is
 *   a mate gives none. Up to UNUSUAL_MAX_PER_NODE (3), smallest loss first
 *   (then MultiPV rank, after-move-scored moves last, then SAN): the most
 *   plausible of the dubious moves.
 * - PUNISHING LINE after the reply, at each of YOUR positions: the recorded
 *   MultiPV 3 search (D44 budget, `record.positions`); accepted = the top
 *   lines within ACCEPT_MAX_CP_LOSS (50 cp) of the best (engineRule.ts), main
 *   = the best line's move. You play main; the opponent's reply is the best
 *   line of the recorded MultiPV 3 search of the position after it (flagged
 *   `engineOnly`). The line has at least max(3, 5 - your moves before the
 *   node) of your moves (so a drill through it can reach the D54 minimum of
 *   5) and at most UNUSUAL_MAX_YOUR_MOVES (6); after the minimum it stops
 *   at the first of your positions whose best-line eval (your view, cp) is
 *   within UNUSUAL_STABLE_CP (20) of the previous one ('stable'). It also
 *   stops on a position with no legal move ('game-over') or a repeat.
 */
import { Chess } from 'chess.js'
import { explorerUciToStandard } from '../chess/explorerUci'
import type { Score } from '../engine/uci'
import { normaliseFen } from '../openings/book'
import { acceptedScore, isMate } from './engineRule'
import type { LineTree, RepertoireEngineBudget, RepertoireEnginePosition, RepertoireEngineRecord, TreeMove, TreeNode, UnusualBranch, UnusualEnd, UnusualStep } from './types'

export const UNUSUAL_OPPONENT_NODES = 4
export const UNUSUAL_MULTIPV = 10
export const UNUSUAL_MIN_LOSS_CP = 80
export const UNUSUAL_MAX_LOSS_CP = 350
export const UNUSUAL_MAX_PER_NODE = 3
export const UNUSUAL_MIN_YOUR_MOVES = 3
export const UNUSUAL_MAX_YOUR_MOVES = 6
/** Target total of your moves from the tree root (D54 MIN_PATH_YOUR_MOVES). */
export const UNUSUAL_TARGET_TOTAL_MOVES = 5
export const UNUSUAL_STABLE_CP = 20

/** The MultiPV 10 budget of the opponent-node searches: the D44 budget with MultiPV 10 (tested equal otherwise). */
export const UNUSUAL_ENGINE_BUDGET: RepertoireEngineBudget = {
  depth: 16,
  nodes: 1_500_000,
  multiPv: UNUSUAL_MULTIPV,
  clearHash: true,
  go: 'go depth 16 nodes 1500000',
}

/** Engine verdicts the builder reads; null = no data for that position. */
export interface UnusualEngine {
  /** MultiPV 10 search of an opponent node. */
  wide(fen: string): RepertoireEnginePosition | null
  /** D44 MultiPV 3 search of a punishing-line position. */
  top(fen: string): RepertoireEnginePosition | null
}

interface Played {
  san: string
  uci: string
  fen: string
}

function play(fen: string, raw: string): Played {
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

function legalCount(fen: string): number {
  return new Chess(fen).moves().length
}

/** A recorded search, checked like tree.ts recordedPosition: key, line count and SAN of every line. */
function checked(fen: string, positions: Record<string, RepertoireEnginePosition> | undefined, multiPv: number): RepertoireEnginePosition | null {
  if (!positions) return null
  const key = normaliseFen(fen)
  if (!Object.prototype.hasOwnProperty.call(positions, key)) return null
  const r = positions[key]
  if (normaliseFen(r.fen) !== key) throw new Error(`engine record entry ${key} holds the FEN ${r.fen}`)
  const want = Math.min(multiPv, legalCount(fen))
  if (r.lines.length !== want) throw new Error(`expected ${want} engine lines for ${fen}, got ${r.lines.length}`)
  for (const l of r.lines) {
    const p = play(fen, l.uci)
    if (p.san !== l.san) throw new Error(`recorded line ${l.uci} is ${p.san}, not ${l.san}, in ${fen}`)
  }
  return r
}

/** The engine view of a recorded opening record (checked; the `unusual` budget must be UNUSUAL_ENGINE_BUDGET). */
export function recordUnusualEngine(record: RepertoireEngineRecord): UnusualEngine {
  const u = record.unusual
  if (u) {
    const b = u.budget
    const w = UNUSUAL_ENGINE_BUDGET
    if (b.depth !== w.depth || b.nodes !== w.nodes || b.multiPv !== w.multiPv || b.clearHash !== w.clearHash || b.go !== w.go) {
      throw new Error(`unusual engine budget ${JSON.stringify(b)} is not ${JSON.stringify(w)}`)
    }
  }
  return {
    wide: (fen) => checked(fen, u?.positions, UNUSUAL_MULTIPV),
    top: (fen) => checked(fen, record.positions, record.budget.multiPv),
  }
}

/** An opponent node on the main path, with your moves from the root before it. */
export interface MainPathOpponentNode {
  index: number
  node: TreeNode
  yourMovesBefore: number
}

/** The first `count` opponent nodes on the tree's main path (see header). */
export function mainPathOpponentNodes(tree: LineTree, count = UNUSUAL_OPPONENT_NODES): MainPathOpponentNode[] {
  const out: MainPathOpponentNode[] = []
  const seen = new Set<string>()
  let key: string | undefined = tree.rootKey
  let yours = 0
  while (key !== undefined && out.length < count && !seen.has(key)) {
    seen.add(key)
    const n: TreeNode | undefined = tree.nodes[key]
    if (!n) break
    let next: string | undefined
    if (n.yours) {
      const main: TreeMove | undefined = n.moves.find((m) => m.main)
      if (!main || main.repeats) break
      yours++
      next = main.to
    } else {
      out.push({ index: out.length + 1, node: n, yourMovesBefore: yours })
      const reply: TreeMove | undefined = n.moves[0]
      if (!reply || reply.repeats) break
      next = reply.to
    }
    key = next
  }
  return out
}

/** One selected unusual reply (before its punishing line). */
export interface UnusualPick {
  san: string
  uci: string
  /** Full FEN after the reply. */
  fen: string
  /** 1-based rank in the MultiPV 10 lines, or null when scored by the after-move search. */
  engineRank: number | null
  scoreStm: Score
  best: { san: string; scoreStm: Score }
  evalLossCp: number
}

function negate(s: Score): Score {
  return isMate(s) ? { mate: s.mate === 0 ? 0 : -s.mate } : { cp: s.cp === 0 ? 0 : -s.cp }
}

/**
 * The legal moves at `fen` that are outside the MultiPV 10 lines and are
 * still eligible (not a tree reply, not into a tree position, the position
 * after them has a legal move): the full FEN after each, for the after-move
 * search.
 */
export function afterMoveFens(fen: string, wide: RepertoireEnginePosition, exclude: ReadonlySet<string>, treeKeys: ReadonlySet<string>): string[] {
  const inWide = new Set(wide.lines.map((l) => l.uci))
  const out: string[] = []
  for (const m of new Chess(fen).moves({ verbose: true })) {
    if (inWide.has(m.lan) || exclude.has(m.lan)) continue
    if (treeKeys.has(normaliseFen(m.after))) continue
    if (legalCount(m.after) === 0) continue
    out.push(m.after)
  }
  return out
}

/**
 * Pick up to UNUSUAL_MAX_PER_NODE unusual replies at the opponent position
 * `fen` (see header). Scores: a move in the MultiPV 10 search `wide` takes
 * its line score; any other legal move takes the negated best score of the
 * recorded search of the position after it (`afterScore`, the T-606 method;
 * null = not available, the move is skipped). `exclude` = UCI moves that are
 * already tree replies there; `treeKeys` = position keys of the tree (a reply
 * leading to one of them is a transposition into the book, skipped).
 */
export function selectUnusualReplies(
  fen: string,
  wide: RepertoireEnginePosition,
  exclude: ReadonlySet<string>,
  treeKeys: ReadonlySet<string> = new Set(),
  afterScore: (fenAfter: string) => Score | null = () => null,
): UnusualPick[] {
  if (wide.lines.length === 0) return []
  const best = wide.lines[0]
  if (isMate(best.scoreStm)) return []
  const bestCp = best.scoreStm.cp
  const picks: UnusualPick[] = []
  const consider = (p: Played, scoreStm: Score, engineRank: number | null): void => {
    if (isMate(scoreStm)) return
    const loss = bestCp - scoreStm.cp
    if (loss < UNUSUAL_MIN_LOSS_CP || loss > UNUSUAL_MAX_LOSS_CP) return
    if (exclude.has(p.uci)) return
    if (treeKeys.has(normaliseFen(p.fen))) return
    picks.push({ san: p.san, uci: p.uci, fen: p.fen, engineRank, scoreStm, best: { san: best.san, scoreStm: best.scoreStm }, evalLossCp: loss })
  }
  wide.lines.forEach((l, i) => consider(play(fen, l.uci), l.scoreStm, i + 1)) // an illegal recorded move throws
  const outside = new Set(afterMoveFens(fen, wide, exclude, treeKeys))
  for (const m of new Chess(fen).moves({ verbose: true })) {
    if (!outside.has(m.after)) continue
    const s = afterScore(m.after)
    if (s) consider({ san: m.san, uci: m.lan, fen: m.after }, negate(s), null)
  }
  const rank = (r: number | null): number => r ?? Number.MAX_SAFE_INTEGER
  picks.sort((a, b) => a.evalLossCp - b.evalLossCp || rank(a.engineRank) - rank(b.engineRank) || (a.san < b.san ? -1 : a.san > b.san ? 1 : 0))
  return picks.slice(0, UNUSUAL_MAX_PER_NODE)
}

function moveNumberOf(fen: string): number {
  return Number(fen.split(' ')[5])
}

interface Collect {
  on: boolean
  wide: string[]
  top: string[]
}

/** The punishing line from your position `fen` (after the unusual reply); null when data is missing in collect mode. */
function punishingLine(
  fen: string,
  line: string[],
  seenKeys: Set<string>,
  minSteps: number,
  engine: UnusualEngine,
  collect: Collect,
): { steps: UnusualStep[]; end: UnusualEnd } | null {
  const steps: UnusualStep[] = []
  let pos = fen
  let posLine = line
  const seen = new Set(seenKeys)
  for (;;) {
    if (legalCount(pos) === 0) return { steps, end: 'game-over' }
    const top = engine.top(pos)
    if (!top) {
      if (!collect.on) throw new Error(`no recorded engine data for ${pos} (unusual-reply punishing line)`)
      collect.top.push(pos)
      return null
    }
    const bestLine = top.lines[0]
    const accepted = [bestLine.san, ...top.lines.slice(1).filter((l) => acceptedScore(l.scoreStm, bestLine.scoreStm)).map((l) => l.san)]
    const step: UnusualStep = {
      key: normaliseFen(pos),
      fen: pos,
      line: posLine,
      moveNumber: moveNumberOf(pos),
      main: bestLine.san,
      accepted,
      engineTop: top.lines.map((l) => ({ san: l.san, uci: l.uci, scoreStm: l.scoreStm })),
      reply: null,
    }
    const prev = steps[steps.length - 1]
    steps.push(step)
    if (steps.length >= minSteps && prev) {
      const a = prev.engineTop[0].scoreStm
      const b = bestLine.scoreStm
      if (!isMate(a) && !isMate(b) && Math.abs(b.cp - a.cp) <= UNUSUAL_STABLE_CP) return { steps, end: 'stable' }
    }
    if (steps.length >= UNUSUAL_MAX_YOUR_MOVES) return { steps, end: 'max-moves' }
    const mine = play(pos, bestLine.uci)
    const mineKey = normaliseFen(mine.fen)
    if (seen.has(mineKey)) return { steps, end: 'repeat' }
    seen.add(mineKey)
    if (legalCount(mine.fen) === 0) return { steps, end: 'game-over' }
    const opp = engine.top(mine.fen)
    if (!opp) {
      if (!collect.on) throw new Error(`no recorded engine data for ${mine.fen} (unusual-reply punishing line)`)
      collect.top.push(mine.fen)
      return null
    }
    const reply = play(mine.fen, opp.lines[0].uci)
    const replyKey = normaliseFen(reply.fen)
    if (seen.has(replyKey)) return { steps, end: 'repeat' }
    seen.add(replyKey)
    step.reply = { san: reply.san, uci: reply.uci, engineOnly: true, scoreStm: opp.lines[0].scoreStm }
    pos = reply.fen
    posLine = [...posLine, mine.san, reply.san]
  }
}

/**
 * The unusual branches of `tree` (see header). In collect mode missing
 * searches are listed (`missingWide` for MultiPV 10, `missingTop` for MultiPV
 * 3) and the affected branches are left out; otherwise missing data throws.
 */
export function buildUnusualBranches(
  tree: LineTree,
  engine: UnusualEngine,
  collectMissing: boolean,
): { branches: UnusualBranch[]; missingWide: string[]; missingTop: string[] } {
  const collect: Collect = { on: collectMissing, wide: [], top: [] }
  const treeKeys = new Set(Object.keys(tree.nodes))
  const branches: UnusualBranch[] = []
  for (const { index, node, yourMovesBefore } of mainPathOpponentNodes(tree)) {
    if (legalCount(node.fen) === 0) continue
    const wide = engine.wide(node.fen)
    if (!wide) {
      if (!collectMissing) throw new Error(`no recorded MultiPV ${UNUSUAL_MULTIPV} engine data for ${node.fen} (unusual replies)`)
      collect.wide.push(node.fen)
      continue
    }
    const exclude = new Set(node.moves.map((m) => m.uci))
    // After-move searches of every other eligible legal move; selection waits until all are recorded.
    const afterFens = afterMoveFens(node.fen, wide, exclude, treeKeys)
    const afterMissing = afterFens.filter((f) => engine.top(f) === null)
    if (afterMissing.length > 0) {
      if (!collectMissing) throw new Error(`no recorded engine data for ${afterMissing[0]} (after-move search of an unusual-reply candidate)`)
      collect.top.push(...afterMissing)
      continue
    }
    const afterScore = (f: string): Score | null => engine.top(f)?.lines[0]?.scoreStm ?? null
    const minSteps = Math.min(UNUSUAL_MAX_YOUR_MOVES, Math.max(UNUSUAL_MIN_YOUR_MOVES, UNUSUAL_TARGET_TOTAL_MOVES - yourMovesBefore))
    for (const pick of selectUnusualReplies(node.fen, wide, exclude, treeKeys, afterScore)) {
      const to = normaliseFen(pick.fen)
      const line = [...node.line, pick.san]
      const punish = punishingLine(pick.fen, line, new Set([node.key, to]), minSteps, engine, collect)
      if (!punish) continue
      branches.push({
        unusual: true,
        opponentNode: index,
        from: node.key,
        fen: node.fen,
        line: node.line,
        yourMovesBefore,
        san: pick.san,
        uci: pick.uci,
        to,
        engineRank: pick.engineRank,
        scoreStm: pick.scoreStm,
        best: pick.best,
        evalLossCp: pick.evalLossCp,
        steps: punish.steps,
        end: punish.end,
      })
    }
  }
  return { branches, missingWide: collect.wide, missingTop: collect.top }
}
