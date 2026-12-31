/**
 * Path-length audit of the line trees (T-651, D54).
 *
 * Read-only over a LineTree; nothing here changes a drill. It answers two
 * questions with the tree data alone (no new chess content):
 *
 * 1. For each opponent reply at the first three opponent nodes of a tree
 *    (opponent nodes reached from the root with you playing the MAIN move and
 *    the opponent playing any reply), how many of YOUR moves a line through
 *    that reply can reach at most (daily.ts maxYourMoves) and at least, and
 *    which lines below it end with fewer than MIN_PATH_YOUR_MOVES of your
 *    moves, with the node's end reason.
 * 2. Where a DRILL can still end short: the drill walker's own rules (you may
 *    play any accepted move, each reply is one of daily.ts eligibleReplies)
 *    followed until you have MIN_PATH_YOUR_MOVES moves; every leaf reached
 *    before that is a line the data cannot take to 5 of your moves.
 *
 * Counts are totals of your moves from the tree root (the opening's start
 * moves are not yours to play). Ply = plies from the initial position.
 */
import { eligibleReplies, maxYourMoves, MIN_PATH_YOUR_MOVES } from './daily'
import type { LineTree, TreeNode } from './types'

/** Why a line ends: the node's `end` reason, or the walker's own stops. */
export type EndReason = 'not-in-snapshot' | 'no-moves' | 'decided' | 'engine-length' | 'no-main' | 'repeat' | 'missing-node'

/** A line that ends with fewer than MIN_PATH_YOUR_MOVES of your moves. */
export interface ShortEnd {
  /** SAN plies from the initial position (start moves included) up to the end. */
  line: string[]
  /** Plies from the initial position (= line.length). */
  ply: number
  /** Your moves on the line, counted from the tree root. */
  yourMoves: number
  reason: EndReason
  /** Explorer games of the last move of the line (at its parent position). */
  games: number
}

export interface ReplyAudit {
  /** 1, 2 or 3: which opponent node (by depth) the reply is played at. */
  opponentNode: number
  /** SAN plies from the initial position up to and including the reply. */
  line: string[]
  reply: string
  games: number
  /** Most of your moves reachable through this reply (you play main). */
  maxYourMoves: number
  /** Fewest of your moves on a line through this reply (you play main, any reply). */
  minYourMoves: number
  /** Lines through this reply that end with fewer than MIN_PATH_YOUR_MOVES of your moves. */
  shortEnds: ShortEnd[]
}

export interface OpeningAudit {
  openingId: string
  /** Most of your moves reachable from the root (you play main). */
  rootMax: number
  replies: ReplyAudit[]
  /** Leaves a drill can reach (walker rules) before MIN_PATH_YOUR_MOVES of your moves. */
  drillShortEnds: ShortEnd[]
}

function endReason(n: TreeNode | undefined): EndReason {
  if (!n) return 'missing-node'
  if (n.end) return n.end
  return n.yours ? 'no-main' : 'no-moves'
}

/** Shortest number of your moves from `key` to a leaf, you playing main and the opponent any reply. */
function minYourMoves(tree: LineTree, key: string, memo: Map<string, number>): number {
  const cached = memo.get(key)
  if (cached !== undefined) return cached
  const n = tree.nodes[key]
  let v: number
  if (!n) v = 0
  else if (n.yours) {
    const main = n.moves.find((m) => m.main)
    v = !main ? 0 : 1 + (main.repeats ? 0 : minYourMoves(tree, main.to, memo))
  } else if (n.moves.length === 0) v = 0
  else v = Math.min(...n.moves.map((r) => (r.repeats ? 0 : minYourMoves(tree, r.to, memo))))
  memo.set(key, v)
  return v
}

/** Leaves below `key` (you play main, any reply) whose total of your moves stays below the minimum. */
function shortEndsMain(tree: LineTree, key: string, yours: number, line: string[], games: number, out: ShortEnd[]): void {
  if (yours >= MIN_PATH_YOUR_MOVES) return
  const n = tree.nodes[key]
  const leaf = (reason: EndReason, l: string[], y: number, g: number): void => {
    out.push({ line: l, ply: l.length, yourMoves: y, reason, games: g })
  }
  if (!n) return leaf('missing-node', line, yours, games)
  if (n.yours) {
    const main = n.moves.find((m) => m.main)
    if (!main) return leaf(endReason(n), line, yours, games)
    if (main.repeats) return leaf('repeat', [...line, main.san], yours + 1, main.games)
    return shortEndsMain(tree, main.to, yours + 1, [...line, main.san], main.games, out)
  }
  if (n.moves.length === 0) return leaf(endReason(n), line, yours, games)
  for (const r of n.moves) {
    if (r.repeats) leaf('repeat', [...line, r.san], yours, r.games)
    else shortEndsMain(tree, r.to, yours, [...line, r.san], r.games, out)
  }
}

/** Walker rules (any accepted move of yours, eligible replies only) until MIN_PATH_YOUR_MOVES of your moves. */
function drillShortEnds(tree: LineTree): ShortEnd[] {
  const out: ShortEnd[] = []
  const go = (key: string, yours: number, line: string[], games: number): void => {
    if (yours >= MIN_PATH_YOUR_MOVES) return
    const n = tree.nodes[key]
    const leaf = (reason: EndReason, l: string[], y: number, g: number): void => {
      out.push({ line: l, ply: l.length, yourMoves: y, reason, games: g })
    }
    if (!n) return leaf('missing-node', line, yours, games)
    if (n.yours) {
      if (!n.moves.some((m) => m.main)) return leaf(endReason(n), line, yours, games)
      for (const m of n.moves) {
        if (m.repeats) leaf('repeat', [...line, m.san], yours + 1, m.games)
        else go(m.to, yours + 1, [...line, m.san], m.games)
      }
      return
    }
    if (n.moves.length === 0) return leaf(endReason(n), line, yours, games)
    for (const r of eligibleReplies(tree, n, yours)) {
      if (r.repeats) leaf('repeat', [...line, r.san], yours, r.games)
      else go(r.to, yours, [...line, r.san], r.games)
    }
  }
  go(tree.rootKey, 0, [...tree.opening.start], 0)
  return out
}

/** The audit of one opening tree (see header). */
export function auditTree(tree: LineTree): OpeningAudit {
  const memo = new Map<string, number>()
  const replies: ReplyAudit[] = []
  // Opponent nodes level by level: [key, your moves so far, SAN line from the initial position].
  let level: [string, number, string[]][] = []
  const root = tree.nodes[tree.rootKey]
  if (root.yours) {
    const main = root.moves.find((m) => m.main)
    if (main && !main.repeats && tree.nodes[main.to] && !tree.nodes[main.to].yours) level.push([main.to, 1, [...tree.opening.start, main.san]])
  } else level.push([tree.rootKey, 0, [...tree.opening.start]])
  for (let depth = 1; depth <= 3 && level.length > 0; depth++) {
    const next: [string, number, string[]][] = []
    const seen = new Set<string>()
    for (const [key, yours, line] of level) {
      const n = tree.nodes[key]
      for (const r of n.moves) {
        const l = [...line, r.san]
        const shortEnds: ShortEnd[] = []
        if (r.repeats) shortEnds.push({ line: l, ply: l.length, yourMoves: yours, reason: 'repeat', games: r.games })
        else shortEndsMain(tree, r.to, yours, l, r.games, shortEnds)
        replies.push({
          opponentNode: depth,
          line: l,
          reply: r.san,
          games: r.games,
          maxYourMoves: yours + (r.repeats ? 0 : maxYourMoves(tree, r.to)),
          minYourMoves: yours + (r.repeats ? 0 : minYourMoves(tree, r.to, memo)),
          shortEnds,
        })
        if (r.repeats) continue
        const yn = tree.nodes[r.to]
        const main = yn?.yours ? yn.moves.find((m) => m.main) : undefined
        if (!main || main.repeats) continue
        const opp = tree.nodes[main.to]
        if (!opp || opp.yours || opp.moves.length === 0 || seen.has(main.to)) continue
        seen.add(main.to)
        next.push([main.to, yours + 1, [...l, main.san]])
      }
    }
    level = next
  }
  return { openingId: tree.opening.id, rootMax: maxYourMoves(tree, tree.rootKey), replies, drillShortEnds: drillShortEnds(tree) }
}

/** SAN plies as numbered move text, e.g. "1.e4 e5 2.Nc3 Nf6". */
export function moveText(line: readonly string[]): string {
  return line.map((san, i) => (i % 2 === 0 ? `${i / 2 + 1}.${san}` : san)).join(' ')
}

/** The audit as markdown tables (docs/DATA_GAPS.md holds this text between its audit markers). */
export function auditMarkdown(audits: readonly OpeningAudit[]): string {
  const out: string[] = []
  out.push(`Minimum: ${MIN_PATH_YOUR_MOVES} of your moves (daily.ts MIN_PATH_YOUR_MOVES).`, '')
  out.push('### Replies at the first three opponent nodes (you play the main move)', '')
  out.push('| Opening | Node | Line (through the reply) | Games | Max yours | Min yours | Lines < ' + MIN_PATH_YOUR_MOVES + ' (end reason) |')
  out.push('|---|---|---|---|---|---|---|')
  for (const a of audits) {
    for (const r of a.replies) {
      const reasons = new Map<string, number>()
      for (const s of r.shortEnds) reasons.set(s.reason, (reasons.get(s.reason) ?? 0) + 1)
      const why = r.shortEnds.length === 0 ? '0' : `${r.shortEnds.length} (${[...reasons].map(([k, v]) => `${k} ${v}`).join(', ')})`
      out.push(`| ${a.openingId} | ${r.opponentNode} | ${moveText(r.line)} | ${r.games} | ${r.maxYourMoves} | ${r.minYourMoves} | ${why} |`)
    }
  }
  out.push('', `### Where a drill can still end before ${MIN_PATH_YOUR_MOVES} of your moves`, '')
  out.push('Drill walker rules: you play any accepted move; each opponent reply is one the walker may draw (eligibleReplies).', '')
  // T-707: these lines include Stockfish's continuation past the end of the book data, so they end where the
  // drill line ends (a repeat, a decided position or missing data), not where the book data ends.
  out.push('| Opening | Max from root | Line where the drill line ends (book moves, then engine moves) | Ply | Your moves | Games of last move | End reason |')
  out.push('|---|---|---|---|---|---|---|')
  for (const a of audits) {
    if (a.drillShortEnds.length === 0) out.push(`| ${a.openingId} | ${a.rootMax} | (none) | | | | |`)
    for (const s of a.drillShortEnds) {
      out.push(`| ${a.openingId} | ${a.rootMax} | ${moveText(s.line)} | ${s.ply} | ${s.yourMoves} | ${s.games} | ${s.reason} |`)
    }
  }
  return out.join('\n')
}
