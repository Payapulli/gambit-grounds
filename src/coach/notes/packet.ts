/**
 * Fact packets for coach notes (T-306, D45). A packet is the ground truth for
 * one (position, move) note: every fact a note may state must be in it or be
 * verifiable on its board. Nothing here is opening theory or a judgement:
 * each field comes from chess.js, a detector (src/coach/detectors.ts,
 * src/coach/coachDetectors.ts), the bundled explorer snapshot
 * (src/openings/explorer.ts), the ECO name table (src/openings/eco.ts), the
 * validated ideas data (src/ideas), or RECORDED engine output.
 *
 * Build-time only: not used by the app UI. No node imports here (the hash is
 * in ./hash.ts), so the types can be imported from browser code later.
 *
 * Split (acceptance 2):
 * - PURE part, `buildPurePart`: board, detectors, explorer, ECO names, ideas.
 *   Deterministic, needs no engine.
 * - ENGINE part, inside `buildPacket`: reads a plain `EngineRecord` (per FEN:
 *   depth and top lines) that the notes:packets generator records with the
 *   real engine (e2e/notes-packets.spec.ts). Unit tests use a stored record,
 *   so vitest never runs an engine.
 *
 * Engine budget: every position is searched exactly like the app's top-3
 * lines (D44): TOP_LINES_BUDGET (`go depth 16 nodes 1500000`), MultiPV
 * TOP_LINES_COUNT (3), `Clear Hash` before each search. The D20
 * classification budget (depth 18 with a 1.5 s wall-clock cap) is NOT used:
 * its time cap makes a result depend on machine speed, so `--check` could not
 * reproduce it. The eval of a position is the score of its best line.
 *
 * Alternatives rule (D45 sub-bullets, T-306, bounded in T-310 and T-315):
 * packets of positions that can carry commonMistakes or ifDeviates
 * (`deps.alternativesAt`, from ./scope.ts subEntryPositionKeys; every position
 * when not given) get at most `rule.maxAlternatives` (4) alternatives to the
 * played move, chosen by ./scope.ts pickAlternativeUcis:
 *   - the other explorer moves of the position before the move with at least
 *     `rule.altMinGames` (20) master games, most games first (ties by SAN),
 *     the first cap - 1 of them; plus
 *   - the engine's best top-line move that is not the played move and not
 *     already taken (when there is none, the next explorer move).
 * Other positions have `alternatives: []`: only the parent top-3 lines and the
 * explorer counts. Explorer moves that get no sub-entry keep their counts in
 * `explorer.moves`.
 * Each alternative gets its own fixed-budget search of the position after it:
 * its eval (best line's score, White's view) and principal line (the
 * alternative followed by that best line's PV), for ifDeviates and
 * commonMistakes consequences.
 *
 * Determinism (acceptance 2): no timestamps or dates in the packet; lists whose
 * order carries no meaning are sorted (pieces by square, ideas by opening/id,
 * sources by owner/url/quote; detector lists come sorted from the detectors);
 * ordered lists keep their meaning (engine lines best first, PV move order,
 * existing move facts in DETECTOR_PRIORITY order, explorer moves by games).
 */
import { Chess } from 'chess.js'
import type { Color, PieceSymbol, Square } from 'chess.js'
import type { Score } from '../../engine/uci'
import { goCommand } from '../../engine/engine'
import { ecoNames, type EcoNames } from '../../openings/eco'
import { explorerBook, THEORY_DATABASE, type ExplorerBook, type TheoryResult } from '../../openings/explorer'
import { normaliseFen } from '../../openings/book'
import { loadIdeas, loadLineNotes } from '../../ideas/load'
import { runDetector } from '../../ideas/registry'
import type { Idea, LineNote, Source } from '../../ideas/schema'
import { detectMoveFacts, type DetectorFact, type PreviousMove } from '../detectors'
import {
  canCapture,
  captureThreats,
  castlingState,
  controllers,
  defenders,
  developmentCount,
  f7f2Pressure,
  halfOpenFiles,
  hangingPieces,
  kingSafety,
  openFiles,
  pawnBreaks,
  pins,
  sharp,
  threatensCapture,
  type Capture,
  type CaptureThreatTarget,
  type CastlingState,
  type Hanging,
  type KingSafety,
  type PawnBreak,
  type Pin,
  type Pressure,
  type SharpResult,
} from '../coachDetectors'
import { TOP_LINES_BUDGET } from '../session'
import { TOP_LINES_COUNT } from '../topLines'
import { ALT_MIN_GAMES, MAX_ALTERNATIVES, pickAlternativeUcis } from './scope'

export const PACKET_SCHEMA_VERSION = 1

// ---- engine budget ---------------------------------------------------------------

export interface PacketEngineBudget {
  depth: number
  nodes: number
  multiPv: number
  clearHash: true
  /** The exact UCI `go` command. */
  go: string
}

function packetBudget(): PacketEngineBudget {
  const b = TOP_LINES_BUDGET
  if (!('depth' in b) || b.nodes === undefined || b.maxTimeMs !== undefined) {
    throw new Error('TOP_LINES_BUDGET must be depth + nodes without a time cap (deterministic, D44)')
  }
  return { depth: b.depth, nodes: b.nodes, multiPv: TOP_LINES_COUNT, clearHash: true, go: goCommand(b) }
}

/** The one search setting of every packet position (D44 top-3 budget). */
export const PACKET_ENGINE_BUDGET: PacketEngineBudget = packetBudget()

// ---- recorded engine output (input of the engine part) -----------------------------

/** One engine line as recorded (src/engine/engine.ts EngineLine, flattened). */
export interface RecordedLine {
  /** First move, UCI. */
  uci: string
  /** First move, SAN. */
  san: string
  /** Score from the side to move's view, as the engine sent it. */
  scoreStm: Score
  /** The same score from White's view. */
  score: Score
  /** The full line in SAN from the analysed position (starts with `san`). */
  pv: string[]
}

export interface RecordedPosition {
  /** Depth of the completed iteration the lines come from. */
  depth: number
  /** Best first; min(TOP_LINES_COUNT, legal moves) lines. */
  lines: RecordedLine[]
}

/**
 * Recorded engine output: a plain data structure, written by the notes:packets
 * generator from the real engine. `positions` is keyed by full FEN; null means
 * the engine returned no lines (only valid when there is no legal move).
 */
export interface EngineRecord {
  engine: {
    /** The engine's `id name` from the UCI handshake. */
    name: string
    /** The npm package and exact version the worker comes from (package.json pin). */
    package: string
  }
  budget: PacketEngineBudget
  positions: Record<string, RecordedPosition | null>
}

// ---- inputs ----------------------------------------------------------------------

export interface PacketInput {
  /** First four FEN fields of the position before the move (normaliseFen). */
  positionKey: string
  /** SAN moves from the initial position to that position (gives the full FEN and the previous move). */
  line: string[]
  /** The move the note is about, SAN, legal in that position. */
  move: string
}

export interface PacketDeps {
  /** The set's explorer snapshot (default: the app's combined book). */
  explorer?: ExplorerBook
  eco?: EcoNames
  /** The set's ideas (default: every idea of data/ideas). */
  ideas?: readonly Idea[]
  lineNotes?: readonly LineNote[]
  /** Alternatives thresholds of the set (default: the Vienna pilot's, ./scope.ts). */
  rule?: { altMinGames: number; maxAlternatives: number }
  /** positionKeys whose packets get per-alternative searches; default: all positions. */
  alternativesAt?: ReadonlySet<string>
}

function ruleOf(deps: PacketDeps): { altMinGames: number; maxAlternatives: number } {
  return deps.rule ?? { altMinGames: ALT_MIN_GAMES, maxAlternatives: MAX_ALTERNATIVES }
}

// ---- packet shape ----------------------------------------------------------------

export type Side = 'white' | 'black'

export interface PieceFact {
  square: Square
  piece: PieceSymbol
  color: Side
  /** Opponent pieces attacking this square (coachDetectors.controllers). */
  attackers: Square[]
  /** Own pieces defending it (coachDetectors.defenders; only-defender when length 1). */
  defenders: Square[]
}

/**
 * T-305 board detectors for one position. The FEN is not repeated here (it is
 * `move.fenBefore` / `move.fenAfter`).
 */
export interface BoardFacts {
  sideToMove: Side
  inCheck: boolean
  /** Every piece on the board, by square. */
  pieces: PieceFact[]
  pins: Pin[]
  hanging: { white: Hanging[]; black: Hanging[] }
  files: { open: string[]; halfOpen: { white: string[]; black: string[] } }
  pawnBreaks: { white: PawnBreak[]; black: PawnBreak[] }
  /** Legal captures of the side to move. */
  captures: Capture[]
  /** Legal moves of the side to move that threaten a capture. */
  captureThreatMoves: Array<{ san: string; targets: CaptureThreatTarget[] }>
  castling: { white: CastlingState; black: CastlingState }
  development: { white: number; black: number }
  kingSafety: { white: KingSafety; black: KingSafety }
  /** Pressure on f7 (by White) and f2 (by Black). */
  pressure: { f7: Pressure; f2: Pressure }
}

export interface ExplorerMoveFact {
  san: string
  games: number
  white: number
  draws: number
  black: number
  /** Share of the position's games, percent with one decimal (explorer.ts). */
  percent: number
}

export interface ExplorerFacts {
  database: string
  inTree: boolean
  /** Games that reached the position before the move. */
  total: number
  /** Every move of the node, most games first (ties by SAN). */
  moves: ExplorerMoveFact[]
}

export interface IdeaRef {
  id: string
  opening: string
  side: Side
  variation: string | null
}

export interface BeforeIdeaRef extends IdeaRef {
  /** The played move is one of the idea's onPlan moves. */
  onPlanMove: boolean
  /** The played move is one of the idea's offPlan moves. */
  offPlanMove: boolean
}

export interface LineNoteRef {
  id: string
  opening: string
  nextMove: string | null
  /** SAN replies the note covers. */
  deviations: string[]
}

/** Source quotes of the attached ideas and line notes: for the validator only, never shown. */
export interface InternalSource {
  owner: 'idea' | 'lineNote'
  ownerId: string
  opening: string
  url: string
  quote: string
  supports: Source['supports']
}

export type Terminal = 'checkmate' | 'stalemate'

export interface EngineView {
  fen: string
  /** null for a position without legal moves. */
  depth: number | null
  /** Score of the best line, White's view; null without legal moves. */
  eval: Score | null
  terminal: Terminal | null
  lines: RecordedLine[]
}

/** The search of a position as the packet stores it (EngineView without the FEN and the duplicate `eval`, the best line's score). */
export interface PacketEngineView {
  /** null for a position without legal moves. */
  depth: number | null
  terminal: Terminal | null
  /** Top lines, best first; the position's eval is `lines[0].score` (White's view). */
  lines: RecordedLine[]
}

export interface Alternative {
  san: string
  /** chess.js UCI (castling e1g1). */
  uci: string
  /** 1-based rank among the engine top lines of the position before, or null. */
  engineRank: number | null
  /** Score of the best line of the fixed-budget search of the position after the alternative (White's view). */
  eval: Score | null
  terminal: Terminal | null
  /** SAN from the position before: the alternative, then the best line after it. */
  line: string[]
}

export interface Packet {
  schemaVersion: typeof PACKET_SCHEMA_VERSION
  positionKey: string
  move: {
    san: string
    uci: string
    side: Side
    fenBefore: string
    fenAfter: string
    /** SAN moves from the initial position to fenBefore. */
    line: string[]
    /** 1-based rank of the move among the engine top lines before it, or null. */
    engineRank: number | null
  }
  opening: { before: { eco: string; name: string } | null; after: { eco: string; name: string } | null }
  engine: { name: string; package: string; budget: PacketEngineBudget }
  eval: { before: PacketEngineView; after: PacketEngineView }
  /** Existing detectors (src/coach/detectors.ts) for the move, DETECTOR_PRIORITY order. */
  moveFacts: DetectorFact[]
  /** Pieces the moved piece newly threatens (coachDetectors.captureThreats). */
  moveCaptureThreats: CaptureThreatTarget[]
  /** The per-piece table is only on the board after the move (it is the board before plus one move). */
  board: { before: Omit<BoardFacts, 'pieces'>; after: BoardFacts }
  sharp: { before: SharpResult; after: SharpResult }
  explorer: ExplorerFacts
  /** At most the set's cap; empty for positions without commonMistakes / ifDeviates (see the header). */
  alternatives: Alternative[]
  ideas: {
    before: BeforeIdeaRef[]
    after: IdeaRef[]
    lineNoteBefore: LineNoteRef | null
    lineNoteAfter: LineNoteRef | null
  }
  /** For the validator only: never shown to the user. */
  internal: { sources: InternalSource[] }
}

// ---- helpers -----------------------------------------------------------------------

const SIDE: Record<Color, Side> = { w: 'white', b: 'black' }
const FILES = 'abcdefgh'

function allSquares(): Square[] {
  const out: Square[] = []
  for (const f of FILES) for (let r = 1; r <= 8; r++) out.push(`${f}${r}` as Square)
  return out.sort()
}
const SQUARES = allSquares()

const stripSan = (san: string): string => san.replace(/[+#]+$/, '')

function uciOf(m: { from: string; to: string; promotion?: string }): string {
  return `${m.from}${m.to}${m.promotion ?? ''}`
}

function has(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key)
}

/** The board after the input line, and the previous move (for recapture detection). */
function replay(input: PacketInput): { fenBefore: string; previous?: PreviousMove } {
  const c = new Chess()
  let previous: PreviousMove | undefined
  for (const san of input.line) {
    let m
    try {
      m = c.move(san)
    } catch {
      throw new Error(`packet input: illegal move ${san} in line ${input.line.join(' ')}`)
    }
    previous = { to: m.to, captured: m.captured ?? null }
  }
  const fenBefore = c.fen()
  if (normaliseFen(fenBefore) !== input.positionKey) {
    throw new Error(`packet input: line ${input.line.join(' ')} reaches "${normaliseFen(fenBefore)}", not positionKey "${input.positionKey}"`)
  }
  return { fenBefore, previous }
}

// ---- pure part ---------------------------------------------------------------------

/** T-305 detector outputs for one position. */
export function boardFacts(fen: string): BoardFacts {
  const c = new Chess(fen)
  const pieces: PieceFact[] = []
  for (const sq of SQUARES) {
    const p = c.get(sq)
    if (!p) continue
    pieces.push({
      square: sq,
      piece: p.type,
      color: SIDE[p.color],
      attackers: controllers(fen, sq, p.color === 'w' ? 'b' : 'w'),
      defenders: defenders(fen, sq),
    })
  }
  return {
    sideToMove: SIDE[c.turn()],
    inCheck: c.inCheck(),
    pieces,
    pins: pins(fen),
    hanging: { white: hangingPieces(fen, 'w'), black: hangingPieces(fen, 'b') },
    files: { open: openFiles(fen), halfOpen: { white: halfOpenFiles(fen, 'w'), black: halfOpenFiles(fen, 'b') } },
    pawnBreaks: { white: pawnBreaks(fen, 'w'), black: pawnBreaks(fen, 'b') },
    captures: canCapture(fen),
    captureThreatMoves: threatensCapture(fen),
    castling: { white: castlingState(fen, 'w'), black: castlingState(fen, 'b') },
    development: { white: developmentCount(fen, 'w'), black: developmentCount(fen, 'b') },
    kingSafety: { white: kingSafety(fen, 'w'), black: kingSafety(fen, 'b') },
    pressure: f7f2Pressure(fen),
  }
}

function withoutPieces(b: BoardFacts): Omit<BoardFacts, 'pieces'> {
  const rest: Partial<BoardFacts> = { ...b }
  delete rest.pieces
  return rest as Omit<BoardFacts, 'pieces'>
}

function explorerFacts(t: TheoryResult, fenBefore: string): { facts: ExplorerFacts; byUci: Map<string, ExplorerMoveFact> } {
  const moves: ExplorerMoveFact[] = t.moves
    .map((m) => ({ san: m.san, games: m.games, white: m.white, draws: m.draws, black: m.black, percent: m.percent }))
    .sort((a, b) => b.games - a.games || (a.san < b.san ? -1 : a.san > b.san ? 1 : 0))
  // Key each snapshot move by the chess.js UCI of its SAN (Lichess castling UCI differs).
  const byUci = new Map<string, ExplorerMoveFact>()
  for (const m of moves) {
    let played
    try {
      played = new Chess(fenBefore).move(m.san)
    } catch {
      throw new Error(`explorer move ${m.san} is not legal in ${fenBefore}`)
    }
    byUci.set(uciOf(played), m)
  }
  return {
    facts: { database: THEORY_DATABASE, inTree: t.inTree, total: t.total, moves },
    byUci,
  }
}

function ideaRefsAt(fen: string, ideas: readonly Idea[]): Idea[] {
  return ideas
    .filter((i) => runDetector(i.detector, fen))
    .sort((a, b) => (a.opening < b.opening ? -1 : a.opening > b.opening ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

function lineNoteAt(fen: string, notes: readonly LineNote[]): LineNote | null {
  const k = normaliseFen(fen)
  const hits = notes.filter((n) => normaliseFen(n.fen) === k).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return hits[0] ?? null
}

function lineNoteRef(n: LineNote | null): LineNoteRef | null {
  if (!n) return null
  return { id: n.id, opening: n.opening, nextMove: n.nextMove, deviations: n.deviations.map((d) => d.san).sort() }
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export interface ExplorerAlternative {
  san: string
  uci: string
  fenAfter: string
  explorer: ExplorerMoveFact
}

/** Everything of the packet that needs no engine. */
export interface PurePart {
  positionKey: string
  move: Omit<Packet['move'], 'engineRank'>
  opening: Packet['opening']
  moveFacts: DetectorFact[]
  moveCaptureThreats: CaptureThreatTarget[]
  board: Packet['board']
  explorer: ExplorerFacts
  /** The other explorer moves with >= altMinGames games, most games first (the pool of the alternatives rule). */
  explorerAlternatives: ExplorerAlternative[]
  /** The other explorer moves below altMinGames (no sub-entry unless the engine's pick), most games first. */
  explorerMinor: ExplorerAlternative[]
  ideas: Packet['ideas']
  internal: Packet['internal']
}

export function buildPurePart(input: PacketInput, deps: PacketDeps = {}): PurePart {
  const explorer = deps.explorer ?? explorerBook
  const eco = deps.eco ?? ecoNames
  const ideas = deps.ideas ?? loadIdeas()
  const notes = deps.lineNotes ?? loadLineNotes()

  const { fenBefore, previous } = replay(input)
  const board = new Chess(fenBefore)
  let played
  try {
    played = board.move(input.move)
  } catch {
    throw new Error(`packet input: move ${input.move} is not legal after ${input.line.join(' ')}`)
  }
  const fenAfter = played.after
  const uci = uciOf(played)

  const { facts: explorerF, byUci } = explorerFacts(explorer.lookup(fenBefore), fenBefore)
  const minGames = ruleOf(deps).altMinGames
  const explorerAlternatives: ExplorerAlternative[] = []
  const explorerMinor: ExplorerAlternative[] = []
  for (const [altUci, m] of byUci) {
    if (altUci === uci) continue
    const alt = new Chess(fenBefore).move(m.san)
    ;(m.games >= minGames ? explorerAlternatives : explorerMinor).push({ san: alt.san, uci: altUci, fenAfter: alt.after, explorer: m })
  }
  // byUci follows `moves` order (most games first, ties by SAN).

  const ecoOf = (fen: string) => {
    const n = eco.lookup(fen)
    return n ? { eco: n.eco, name: n.name } : null
  }

  const ideasBefore = ideaRefsAt(fenBefore, ideas)
  const ideasAfter = ideaRefsAt(fenAfter, ideas)
  const noteBefore = lineNoteAt(fenBefore, notes)
  const noteAfter = lineNoteAt(fenAfter, notes)
  const playedPlain = stripSan(played.san)

  const sources: InternalSource[] = []
  const seenIdeas = new Set<string>()
  for (const i of [...ideasBefore, ...ideasAfter]) {
    const k = `${i.opening}\u0000${i.id}`
    if (seenIdeas.has(k)) continue
    seenIdeas.add(k)
    for (const s of i.sources) sources.push({ owner: 'idea', ownerId: i.id, opening: i.opening, url: s.url, quote: s.quote, supports: s.supports })
  }
  const seenNotes = new Set<string>()
  for (const n of [noteBefore, noteAfter]) {
    if (!n || seenNotes.has(n.id)) continue
    seenNotes.add(n.id)
    for (const s of n.sources) sources.push({ owner: 'lineNote', ownerId: n.id, opening: n.opening, url: s.url, quote: s.quote, supports: s.supports })
  }
  sources.sort((a, b) => cmp(a.owner, b.owner) || cmp(a.opening, b.opening) || cmp(a.ownerId, b.ownerId) || cmp(a.url, b.url) || cmp(a.quote, b.quote) || cmp(a.supports, b.supports))

  const ref = (i: Idea): IdeaRef => ({ id: i.id, opening: i.opening, side: i.side, variation: i.variation })

  return {
    positionKey: input.positionKey,
    move: { san: played.san, uci, side: SIDE[played.color], fenBefore, fenAfter, line: [...input.line] },
    opening: { before: ecoOf(fenBefore), after: ecoOf(fenAfter) },
    moveFacts: detectMoveFacts(fenBefore, played.san, previous),
    moveCaptureThreats: captureThreats(fenBefore, played.san),
    board: { before: withoutPieces(boardFacts(fenBefore)), after: boardFacts(fenAfter) },
    explorer: explorerF,
    explorerAlternatives,
    explorerMinor,
    ideas: {
      before: ideasBefore.map((i) => ({
        ...ref(i),
        onPlanMove: i.onPlan.some((m) => stripSan(m.san) === playedPlain),
        offPlanMove: i.offPlan.some((m) => stripSan(m.san) === playedPlain),
      })),
      after: ideasAfter.map(ref),
      lineNoteBefore: lineNoteRef(noteBefore),
      lineNoteAfter: lineNoteRef(noteAfter),
    },
    internal: { sources },
  }
}

// ---- engine part -------------------------------------------------------------------

function sameBudget(a: PacketEngineBudget, b: PacketEngineBudget): boolean {
  return a.depth === b.depth && a.nodes === b.nodes && a.multiPv === b.multiPv && a.clearHash === b.clearHash && a.go === b.go
}

/** The recorded search of `fen`, checked against the board; throws when it is missing or inconsistent. */
export function engineView(fen: string, record: EngineRecord): EngineView {
  if (!has(record.positions, fen)) throw new Error(`no recorded engine output for ${fen}`)
  const r = record.positions[fen]
  const c = new Chess(fen)
  const legal = c.moves().length
  if (legal === 0) {
    if (r && r.lines.length > 0) throw new Error(`engine lines recorded for a position without legal moves: ${fen}`)
    return { fen, depth: null, eval: null, terminal: c.isCheckmate() ? 'checkmate' : 'stalemate', lines: [] }
  }
  if (!r) throw new Error(`engine gave no complete top lines for ${fen}`)
  const want = Math.min(PACKET_ENGINE_BUDGET.multiPv, legal)
  if (r.lines.length !== want) throw new Error(`expected ${want} engine lines for ${fen}, got ${r.lines.length}`)
  for (const l of r.lines) {
    let m
    try {
      m = new Chess(fen).move({ from: l.uci.slice(0, 2), to: l.uci.slice(2, 4), ...(l.uci.length > 4 ? { promotion: l.uci[4] } : {}) })
    } catch {
      throw new Error(`recorded line move ${l.uci} is not legal in ${fen}`)
    }
    if (m.san !== l.san || l.pv[0] !== l.san) throw new Error(`recorded line ${l.uci} does not match its SAN/PV in ${fen}`)
  }
  return { fen, depth: r.depth, eval: r.lines[0].score, terminal: null, lines: r.lines.map((l) => ({ ...l, pv: [...l.pv] })) }
}

interface AltPick {
  san: string
  uci: string
  fenAfter: string
}

/**
 * The alternatives of the packet (header rule): none unless the position is a
 * commonMistakes / ifDeviates position (`deps.alternativesAt`) and its engine
 * lines are known.
 */
function chooseAlternatives(input: PacketInput, pure: PurePart, before: RecordedPosition | null, deps: PacketDeps): AltPick[] {
  if (!before) return []
  if (deps.alternativesAt && !deps.alternativesAt.has(input.positionKey)) return []
  const pool = new Map<string, AltPick>(pure.explorerAlternatives.map((a) => [a.uci, a]))
  const ucis = pickAlternativeUcis([...pool.keys()], before.lines.map((l) => l.uci), pure.move.uci, ruleOf(deps).maxAlternatives)
  return ucis.map((u) => {
    const known = pool.get(u)
    if (known) return known
    const m = new Chess(pure.move.fenBefore).move({ from: u.slice(0, 2), to: u.slice(2, 4), ...(u.length > 4 ? { promotion: u[4] } : {}) })
    return { san: m.san, uci: u, fenAfter: m.after }
  })
}

/**
 * Full FENs the engine must analyse for this packet, sorted. With an empty
 * record this is the position before and after the move; once the position
 * before is recorded, it also includes the position after each chosen
 * alternative (which of them depends on the engine's best move). The
 * generator records them and calls this again until nothing is missing.
 */
export function engineFens(input: PacketInput, record: Pick<EngineRecord, 'positions'>, deps: PacketDeps = {}): string[] {
  const pure = buildPurePart(input, deps)
  const before = has(record.positions, pure.move.fenBefore) ? record.positions[pure.move.fenBefore] : null
  const fens = [pure.move.fenBefore, pure.move.fenAfter, ...chooseAlternatives(input, pure, before, deps).map((a) => a.fenAfter)]
  return [...new Set(fens)].sort()
}

function packetView(v: EngineView): PacketEngineView {
  return { depth: v.depth, terminal: v.terminal, lines: v.lines }
}

/** The packet for `input`: pure part plus the engine part from `record`. */
export function buildPacket(input: PacketInput, record: EngineRecord, deps: PacketDeps = {}): Packet {
  if (!sameBudget(record.budget, PACKET_ENGINE_BUDGET)) {
    throw new Error(`engine record budget ${JSON.stringify(record.budget)} is not the packet budget ${JSON.stringify(PACKET_ENGINE_BUDGET)}`)
  }
  const pure = buildPurePart(input, deps)
  const before = engineView(pure.move.fenBefore, record)
  const after = engineView(pure.move.fenAfter, record)
  const rankOf = (uci: string): number | null => {
    const i = before.lines.findIndex((l) => l.uci === uci)
    return i === -1 ? null : i + 1
  }
  const altOf = (a: AltPick): Alternative => {
    const v = engineView(a.fenAfter, record)
    return {
      san: a.san,
      uci: a.uci,
      engineRank: rankOf(a.uci),
      eval: v.eval,
      terminal: v.terminal,
      line: v.lines.length > 0 ? [a.san, ...v.lines[0].pv] : [a.san],
    }
  }
  const alternatives = chooseAlternatives(input, pure, before.lines.length > 0 ? { depth: before.depth ?? 0, lines: before.lines } : null, deps).map(altOf)
  return {
    schemaVersion: PACKET_SCHEMA_VERSION,
    positionKey: pure.positionKey,
    move: { ...pure.move, engineRank: rankOf(pure.move.uci) },
    opening: pure.opening,
    engine: { name: record.engine.name, package: record.engine.package, budget: { ...PACKET_ENGINE_BUDGET } },
    eval: { before: packetView(before), after: packetView(after) },
    moveFacts: pure.moveFacts,
    moveCaptureThreats: pure.moveCaptureThreats,
    board: pure.board,
    sharp: { before: sharp(pure.move.fenBefore, before.lines), after: sharp(pure.move.fenAfter, after.lines) },
    explorer: pure.explorer,
    alternatives,
    ideas: pure.ideas,
    internal: pure.internal,
  }
}
