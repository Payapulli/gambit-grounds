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
  /**
   * T-661 (D56): the MultiPV 10 searches of the opponent nodes where unusual
   * replies are looked for (same depth/nodes/Clear Hash as the D44 budget,
   * MultiPV 10). Optional: absent = the tree has no unusual branches. The
   * MultiPV 3 searches of the punishing lines live in `positions`.
   */
  unusual?: {
    budget: RepertoireEngineBudget
    positions: Record<string, RepertoireEnginePosition>
  }
  /**
   * T-707 (D57): present when the record also holds the D44 searches of the
   * engine continuation past the end of the explorer data (in `positions`).
   * Absent = the tree is built without the continuation (exactly as before).
   * `targetYourMoves` must equal continuation.ts CONTINUE_TARGET_YOUR_MOVES.
   */
  continuation?: { targetYourMoves: number }
}

// ---- the line tree ---------------------------------------------------------------------

/** Why a node has no outgoing moves. */
export type NodeEnd =
  /** The position is not a node of the explorer snapshot: the line ends here. */
  | 'not-in-snapshot'
  /** In the snapshot, but no move passes the candidate (yours) or reply (opponent) thresholds. */
  | 'no-moves'
  /**
   * T-707 (D57): an engine-continued line stops here because the game is
   * decided: the recorded best line is beyond CONTINUE_DECIDED_CP (400 cp)
   * either way, a mate score, or the side to move has no legal move.
   */
  | 'decided'
  /** T-707: the engine continuation reached CONTINUE_TARGET_YOUR_MOVES (8) of your moves from the tree root. */
  | 'engine-length'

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
  /**
   * T-707 (D57): set (true) only on a move chosen by Stockfish past the end
   * of the explorer data (your move = the engine's best, the opponent's reply
   * = the engine's best reply). Never a book move; games and share are 0.
   */
  engine?: true
}

/** A recorded engine line at an engine-continued position of yours (side-to-move view = yours). */
export interface EngineTopMove {
  san: string
  uci: string
  scoreStm: Score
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
  /**
   * T-707 (D57): set (true) on a position whose outgoing moves are
   * Stockfish's line, not explorer data: the position where the snapshot
   * ended (a former `not-in-snapshot` leaf) and every position of the engine
   * continuation after it. Such a node has no name, no ECO code and no
   * candidates.
   */
  engine?: true
  /**
   * T-707: on an engine node of yours, the recorded D44 MultiPV 3 lines of
   * the position (best first, your view). The accepted moves are those within
   * ACCEPT_MAX_CP_LOSS of the best (main = best); only the main move is an
   * edge (the line follows Stockfish's main move).
   */
  engineTop?: EngineTopMove[]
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
  /**
   * T-707 (D57): set (true) on an item past the end of the explorer data:
   * main = Stockfish's best move, accepted = the recorded top 3 within 50 cp.
   * Scored and scheduled like any item (its own key); never book, no name.
   */
  engine?: true
}

export interface LineTree {
  opening: OpeningConfig
  rootKey: string
  nodes: Record<string, TreeNode>
  /** Your decision positions in first-discovery order (root first when it is yours). */
  items: LineItem[]
  /**
   * T-661 (D56): engine-found unusual opponent replies with their punishing
   * lines. Kept apart from `nodes`/`items`, so nothing that reads the tree
   * plays them until a consumer opts in (T-662). Absent when the engine
   * record has no `unusual` searches.
   */
  unusual?: UnusualBranch[]
}

// ---- unusual replies (T-661, D56) -------------------------------------------------------

/** An engine line at a punishing-line position (side-to-move view = yours). */
export interface UnusualEngineMove {
  san: string
  uci: string
  scoreStm: Score
}

/**
 * One of YOUR positions on a punishing line. The drill asks it like a line
 * item: `main` = the engine's best move, `accepted` = recorded engine top 3
 * within 50 cp of the best (main first). Engine data only: no names.
 */
export interface UnusualStep {
  /** First four FEN fields. */
  key: string
  fen: string
  /** SAN moves from the initial position to this position. */
  line: string[]
  /** Full-move number of your move here (from `fen`). */
  moveNumber: number
  main: string
  /** SAN of every accepted move, main first. */
  accepted: string[]
  /** The recorded engine top lines here (best first, your view). */
  engineTop: UnusualEngineMove[]
  /**
   * The opponent's reply after `main`: the engine's best move there
   * (`engineOnly`: not from games). Null on the last step (the line ends
   * after your move).
   */
  reply: { san: string; uci: string; engineOnly: true; scoreStm: Score } | null
}

/** Why a punishing line ends. */
export type UnusualEnd =
  /** The best-line eval (your view) moved by at most UNUSUAL_STABLE_CP since your previous move, after the minimum. */
  | 'stable'
  /** UNUSUAL_MAX_YOUR_MOVES of your moves were reached. */
  | 'max-moves'
  /** No legal move (mate or stalemate) after a move of the line. */
  | 'game-over'
  /** The next position repeats one on the branch. */
  | 'repeat'

/** An engine-found unusual opponent reply at an opponent node of the tree, with its punishing line. */
export interface UnusualBranch {
  unusual: true
  /** 1..4: which opponent node on the main path (D49 main path) the reply is played at. */
  opponentNode: number
  /** Key and full FEN of that opponent node (a node of `LineTree.nodes`). */
  from: string
  fen: string
  /** SAN moves from the initial position to `from`. */
  line: string[]
  /** Your moves from the tree root to `from` on the main path. */
  yourMovesBefore: number
  san: string
  uci: string
  /** Key of the position after the unusual reply (= steps[0].key). */
  to: string
  /**
   * 1-based rank among the MultiPV 10 lines at `from`, or null when the reply
   * is outside them and was scored by the recorded search of the position
   * after it (negated).
   */
  engineRank: number | null
  /** Engine score of the reply and of the best move, opponent (side-to-move) view, centipawns. */
  scoreStm: Score
  best: { san: string; scoreStm: Score }
  /** best - reply, centipawns, opponent view (80..350). */
  evalLossCp: number
  /** Your positions of the punishing line in order (3..6 unless it ends by game over/repeat). */
  steps: UnusualStep[]
  end: UnusualEnd
}

/** Optional name source; src/openings/book.ts OpeningBook satisfies it. */
export interface NameSource {
  lookup(fen: string): { name: string | null; eco: string | null }
}
