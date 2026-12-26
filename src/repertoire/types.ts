/**
 * Repertoire as data (docs/milestones/M4-daily-lines.md section 1, D47).
 *
 * Types of the opening config, the RECORDED engine data the line tree is built
 * from, and the line tree itself (nodes, moves, line items). Everything here is
 * plain JSON-serialisable data: positions are keyed by the first four FEN
 * fields (placement, side to move, castling, en passant), exactly like
 * src/openings/book.ts `normaliseFen`, so transpositions are one key.
 */
import type { Score } from '../engine/uci'
import type { RecordedLine } from '../coach/notes/packet'

export type Colour = 'white' | 'black'

// ---- opening config (data/repertoire/openings.json) ------------------------------

export interface OpeningConfig {
  /** Stable id, e.g. "vienna". */
  id: string
  /** Display name. */
  name: string
  /** The side YOU play in this opening. */
  colour: Colour
  /** SAN moves from the initial position to the tree root; must equal the snapshot's `start` (UCI). */
  start: string[]
  /** Repo-relative path of the explorer snapshot the tree is built from. */
  snapshot: string
  /**
   * Owner-chosen repertoire lines (T-606): SAN lines from the INITIAL
   * position, each starting with `start`. Every move of YOUR colour on a
   * preferred line is a preferred move at its position: always accepted, its
   * subtree is built like any other branch. Optional; absent = none.
   */
  prefer?: string[]
}

export interface OpeningsFile {
  version: number
  openings: OpeningConfig[]
}

// ---- recorded engine data ------------------------------------------------------------

/**
 * The fixed search setting of every recorded position: the D44 top-3 budget
 * (depth 16, 1.5M nodes, MultiPV 3, Clear Hash before each search). Same
 * shape as src/coach/notes/packet.ts `PacketEngineBudget`.
 */
export interface RepertoireEngineBudget {
  depth: number
  nodes: number
  multiPv: number
  clearHash: true
  /** The exact UCI `go` command. */
  go: string
}

/** One engine line: same shape as the M3 packet record (packet.ts RecordedLine). */
export type RepertoireEngineLine = RecordedLine

/** The recorded search of one position. */
export interface RepertoireEnginePosition {
  /** Full FEN the search was run on (its first four fields are the record key). */
  fen: string
  /** Depth of the completed iteration the lines come from. */
  depth: number
  /** Best first; exactly min(multiPv, legal moves) lines; each has `cp` or `mate` (side-to-move view in `scoreStm`). */
  lines: RepertoireEngineLine[]
}

/**
 * Recorded engine data of one opening, produced by a generator from the real
 * engine (T-402) and stored next to the tree, so tests never run an engine.
 * `positions` is keyed by the position key (first four FEN fields).
 */
export interface RepertoireEngineRecord {
  engine: {
    /** The engine's `id name` from the UCI handshake. */
    name: string
    /** The npm package and exact version (package.json pin). */
    package: string
  }
  budget: RepertoireEngineBudget
  positions: Record<string, RepertoireEnginePosition>
}

// ---- the line tree ---------------------------------------------------------------------

/** Why a node has no outgoing moves. */
export type NodeEnd =
  /** The position is not a node of the explorer snapshot: the line ends here. */
  | 'not-in-snapshot'
  /** In the snapshot, but no move passes the candidate (yours) or reply (opponent) thresholds. */
  | 'no-moves'

/** How one explorer candidate of YOUR position was judged against the engine. */
export interface Candidate {
  san: string
  /** UCI as chess.js writes it (castling e1g1, not the explorer's e1h1). */
  uci: string
  games: number
  /** games / node total (0..1). */
  share: number
  /** 1-based rank among the recorded engine lines, or null when not in the top lines. */
  engineRank: number | null
  /**
   * The engine score of this move from the side-to-move view, or null when not
   * in the top lines. For a PREFERRED move outside the top lines: the score of
   * the recorded search of the position after it, negated (null if that
   * position has no legal move).
   */
  scoreStm: Score | null
  /** Accepted by the engine rule, or a preferred move (T-606). */
  accepted: boolean
  /** Set (true) only on an owner-preferred move (openings.json `prefer`, T-606). */
  preferred?: true
}

/**
 * A preferred move of a line item, with the engine's real verdict, so the app
 * can show it honestly (T-606). Scores are from the mover's (your) view.
 */
export interface PreferredMove {
  san: string
  /** True when the engine rule alone would also accept the move. */
  engineAccepted: boolean
  /** 1-based rank among the recorded engine lines, or null when not in them. */
  engineRank: number | null
  /** See Candidate.scoreStm. */
  scoreStm: Score | null
  /** The recorded engine top lines at the item (best first). */
  engineTop: { san: string; scoreStm: Score }[]
  /** Explorer games of the move at the item and games / node total. */
  games: number
  share: number
  /** Name of the position after the move (book name, else snapshot name), or null. */
  name: string | null
}

/** One edge of the tree. */
export interface TreeMove {
  san: string
  uci: string
  /** Explorer games of this move at the node. */
  games: number
  /** games / node total (0..1). */
  share: number
  /** Opponent replies: probability of this reply (games / sum of reply games). Null for your moves. */
  weight: number | null
  /** Your moves: accepted by the engine rule. Null for opponent replies. */
  accepted: boolean | null
  /** Your moves: this is the node's main move. False for opponent replies. */
  main: boolean
  /** Key of the position after the move. */
  to: string
  /**
   * The move repeats a position already on the current line (a cycle). The
   * edge is kept for display but never followed: the line ends after it.
   */
  repeats: boolean
}

export interface TreeNode {
  /** First four FEN fields. */
  key: string
  /** Full FEN of the first move order that reached the node. */
  fen: string
  /** SAN moves from the initial position along that first move order. */
  line: string[]
  sideToMove: Colour
  /** True when the side to move is the opening's colour (your decision position). */
  yours: boolean
  /** True when the position is a node of the snapshot. */
  inSnapshot: boolean
  /** Snapshot games at the position (0 when not in the snapshot). */
  total: number
  /** Book name, else the snapshot's opening name, else null. */
  name: string | null
  eco: string | null
  /** Null when the node has outgoing moves. */
  end: NodeEnd | null
  /** Outgoing edges: your accepted moves (main first) or the opponent replies, most games first. */
  moves: TreeMove[]
  /** Your positions in the snapshot: every candidate with its engine verdict (empty otherwise). */
  candidates: Candidate[]
  /** SAN of the main move (your positions with candidates), else null. */
  main: string | null
  /** True when no candidate is accepted and `main` is just the most played candidate. */
  engineDisagrees: boolean
  /** Reach weight: probability of reaching this position (opponent follows reply weights, you play main). */
  w: number
}

/** One of YOUR decision positions: the unit the daily drill asks and schedules. */
export interface LineItem {
  key: string
  fen: string
  line: string[]
  /** Full-move number of your move here (from `fen`). */
  moveNumber: number
  main: string
  /** SAN of every accepted move (main included unless `engineDisagrees`). */
  accepted: string[]
  engineDisagrees: boolean
  w: number
  name: string | null
  eco: string | null
  /** Owner-preferred moves at this item (T-606); absent when there are none. */
  preferred?: PreferredMove[]
}

export interface LineTree {
  opening: OpeningConfig
  rootKey: string
  nodes: Record<string, TreeNode>
  /** Your decision positions in first-discovery order (root first when it is yours). */
  items: LineItem[]
}

/** Optional name source; src/openings/book.ts OpeningBook satisfies it. */
export interface NameSource {
  lookup(fen: string): { name: string | null; eco: string | null }
}
