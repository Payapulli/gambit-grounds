/**
 * Coach note validator, part 1 (T-307, D45): claim verifiers for the closed
 * claim list, the hard binding rule between a sentence's text and its claims,
 * and consequences (ifDeviates / commonMistakes) checked against each
 * alternative's own recorded line. Part 2 (T-308) adds copy detection, length
 * limits and hashes.
 *
 * Binding (lead decision "D45 validator design"): the text of a Sentence is a
 * list of clauses, each matching one pattern of the CLOSED pattern table in
 * ./patterns.ts. Clause i is bound to claims[i] (1:1, in order): the clause's
 * pattern must belong to the claim's kind and every argument the pattern
 * extracts (pieces, squares, SAN moves, side, band, file, wing, line) must
 * equal the claim's argument (bindReading). Text outside the patterns is
 * rejected. A "<Side> plays <SAN>" phrasing is checked against the side to
 * move of the position the move is made in; a SAN used as a subject ("Bc4
 * hits f7") must be the move that put that piece there just before the
 * claim's position. "Later, " is required exactly when a claim is about a
 * later move of the section's line. A sentence with an idea claim holds only
 * idea clauses, so it names nothing outside that idea's own moves.
 *
 * What is verified is the CLAIM, never the prose: every claim kind has one
 * named verifier (CLAIM_VERIFIERS[kind].source):
 *   chess.js / T-305 detectors (src/coach/coachDetectors.ts) for board facts,
 *   the existing move detector (src/coach/detectors.ts) for `develops`,
 *   packet engine data (recorded fixed-budget searches) for lines and evals,
 *   explorer data (packet.explorer, from the bundled snapshot) for frequencies,
 *   ideas data (packet.ideas attachments + data/ideas) for `idea`.
 * Board claims are recomputed on the board, not read from the packet's
 * detector output, so a stale or edited packet cannot vouch for a claim.
 * Capture claims use pin-aware legality (coachDetectors canTake via
 * canCaptureOn / captureThreats): attack geometry is not capture legality.
 *
 * Positions: see schema.ts (`at`). A claim in an ifDeviates/commonMistakes
 * entry is checked on that alternative's recorded line, never on the main
 * position.
 *
 * Move comparison (D45, T-307): every eval a claim uses is the move's OWN
 * fixed-budget search of the position after it: the played move ->
 * packet.eval.after.eval, an alternative -> packet.alternatives[].eval. The
 * MultiPV scores and ranks of the position before (packet.eval.before.lines,
 * engineRank) are never used by a verifier: they come from a different
 * search and can disagree (in the 3.Bc4 packet, 3.g3 is MultiPV rank 2 with
 * +2 but its own search gives -1, while 3.Nge2 is rank 3 with -1 but its own
 * search gives +14). The played move has no MultiPV entry when it is outside
 * the top 3, so only own searches are available for every move alike.
 */
import { Chess } from 'chess.js'
import type { Color, PieceSymbol, Square } from 'chess.js'
import type { Score } from '../../engine/uci'
import { normaliseFen } from '../../openings/book'
import { loadIdeas } from '../../ideas/load'
import type { Idea } from '../../ideas/schema'
import { detectMoveFacts } from '../detectors'
import {
  attacks,
  canCaptureOn,
  captureThreats,
  castlingState,
  controllers,
  defends,
  fileStatus,
  onlyDefender,
  pawnBreaks,
  pins,
  sharp,
} from '../coachDetectors'
import { PIECE_VALUE } from '../facts'
import type { Alternative, Packet } from './packet'
import { CONNECTIVES, readSentence, type Reading, type Ref, type Target } from './patterns'
import { isClaimKind, noteSchemaErrors, type Claim, type ClaimKind, type EvalBand, type NoteRecord, type Piece, type Sentence, type Side } from './schema'

// ---- bands (recorded in D45) ---------------------------------------------------------

/**
 * Evaluation bands, centipawns from the named side's view (v):
 *   equal            |cp| < 30 (no side)
 *   slightly-better  30 <= v < 80
 *   clearly-better   80 <= v < 200
 *   big-advantage    v >= 200, or a forced mate for that side
 */
export const EVAL_BAND_RULES = { equalBelow: 30, slightlyFrom: 30, clearlyFrom: 80, bigFrom: 200 } as const

/**
 * Frequency bands, share = the move's games / games at the position (explorer
 * snapshot, both colours' results):
 *   most-popular  strictly more games than every other move there
 *   common        share >= 10 %
 *   occasional    1 % <= share < 10 %
 *   rare          share < 1 % (and listed in the snapshot)
 */
export const FREQUENCY_BAND_RULES = { commonFrom: 0.1, occasionalFrom: 0.01 } as const

// ---- small helpers -------------------------------------------------------------------

const PIECE_NAME: Record<Piece, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }
const COLOR: Record<Side, Color> = { white: 'w', black: 'b' }

export const stripSan = (san: string): string => san.replace(/[+#!?]+$/, '')
const sameSan = (a: string, b: string) => stripSan(a) === stripSan(b)

function sanPiece(san: string): Piece {
  const s = stripSan(san)
  if (s.startsWith('O-O')) return 'k'
  return 'KQRBN'.includes(s[0]) ? (s[0].toLowerCase() as Piece) : 'p'
}

function sanDest(san: string): string | null {
  const m = /([a-h][1-8])(?:=[QRBN])?$/.exec(stripSan(san))
  return m ? m[1] : null
}

function tryMove(fen: string, san: string): ReturnType<Chess['move']> | null {
  try {
    return new Chess(fen).move(san)
  } catch {
    return null
  }
}

function materialBalance(fen: string, color: Color): number {
  const c = new Chess(fen)
  let n = 0
  for (const row of c.board()) {
    for (const p of row) {
      if (!p || p.type === 'k') continue
      n += (p.color === color ? 1 : -1) * PIECE_VALUE[p.type]
    }
  }
  return n
}

// ---- sections: the line each claim is checked on -------------------------------------

export interface Section {
  kind: 'main' | 'consequence'
  /** SAN of the section's move (the note's move, or the alternative). */
  move: string
  /** Starts with `move`: the recorded principal line. */
  line: string[]
  /** fens[0] = position before the move, fens[i] = after i plies of `line`. */
  fens: string[]
}

function replay(fen: string, moves: readonly string[]): { fens: string[]; error: string | null } {
  const fens = [fen]
  const c = new Chess(fen)
  for (let i = 0; i < moves.length; i++) {
    try {
      c.move(moves[i])
    } catch {
      return { fens, error: `move ${i + 1} (${moves[i]}) of ${moves.join(' ')} is illegal` }
    }
    fens.push(c.fen())
  }
  return { fens, error: null }
}

/** The note's move followed by the best recorded engine line after it. */
export function mainSection(packet: Packet): Section {
  const line = [packet.move.san, ...(packet.eval.after.lines[0]?.pv ?? [])]
  return { kind: 'main', move: packet.move.san, line, fens: replay(packet.move.fenBefore, line).fens }
}

export function findAlternative(packet: Packet, san: string): Alternative | null {
  return packet.alternatives.find((a) => sameSan(a.san, san)) ?? null
}

/** An alternative's own recorded principal line (packet.alternatives[].line). */
export function alternativeSection(packet: Packet, alt: Alternative): Section {
  return { kind: 'consequence', move: alt.san, line: [...alt.line], fens: replay(packet.move.fenBefore, alt.line).fens }
}

/**
 * Every recorded line of the packet replayed move by move (T-306 review):
 * the line to the position, the move, all engine lines before and after,
 * and every alternative's full principal line.
 */
export function checkPacketLines(packet: Packet): string[] {
  const out: string[] = []
  const toPos = replay(new Chess().fen(), packet.move.line)
  if (toPos.error) out.push(`move.line: ${toPos.error}`)
  else {
    const fen = toPos.fens[toPos.fens.length - 1]
    if (fen !== packet.move.fenBefore) out.push('move.line does not reach move.fenBefore')
    if (normaliseFen(fen) !== packet.positionKey) out.push('move.line does not reach positionKey')
  }
  const played = tryMove(packet.move.fenBefore, packet.move.san)
  if (!played) out.push(`move ${packet.move.san} is illegal in move.fenBefore`)
  else if (played.after !== packet.move.fenAfter) out.push('move.fenAfter is not the position after the move')
  for (const [name, view, fen] of [
    ['eval.before', packet.eval.before, packet.move.fenBefore],
    ['eval.after', packet.eval.after, packet.move.fenAfter],
  ] as const) {
    if (view.fen !== fen) out.push(`${name}.fen is not the expected position`)
    view.lines.forEach((l, i) => {
      if (l.pv.length === 0 || l.pv[0] !== l.san) out.push(`${name}.lines[${i}]: pv does not start with ${l.san}`)
      const r = replay(fen, l.pv)
      if (r.error) out.push(`${name}.lines[${i}]: ${r.error}`)
    })
  }
  packet.alternatives.forEach((a, i) => {
    if (a.line.length === 0 || !sameSan(a.line[0], a.san)) out.push(`alternatives[${i}] (${a.san}): line does not start with the alternative`)
    const r = replay(packet.move.fenBefore, a.line)
    if (r.error) out.push(`alternatives[${i}] (${a.san}): ${r.error}`)
    else if (r.fens[1] !== a.fenAfter) out.push(`alternatives[${i}] (${a.san}): fenAfter is not the position after it`)
  })
  return out
}

function positionOf(claim: { at?: 'before' | 'after' | number }, section: Section, def: 'before' | 'after'): { fen: string; ply: number } | string {
  const at = claim.at ?? def
  const ply = at === 'before' ? 0 : at === 'after' ? 1 : at
  if (ply >= section.fens.length) return `at ply ${ply} is beyond the recorded line of ${section.move} (${section.fens.length - 1} plies)`
  return { fen: section.fens[ply], ply }
}

const MOVE_KINDS = new Set<ClaimKind>(['develops', 'opens-file', 'pawn-break', 'threatens-capture'])
const defaultAt = (k: ClaimKind): 'before' | 'after' => (MOVE_KINDS.has(k) ? 'before' : 'after')

// ---- evals ---------------------------------------------------------------------------

/**
 * The eval (White's view) of the move's OWN fixed-budget search: the played
 * move -> eval.after.eval, an alternative -> its sub-entry's eval. undefined
 * when the packet has no entry for the move; null when there is no eval
 * (no legal moves after it). Never a MultiPV score (see header).
 */
export function moveEval(packet: Packet, san: string): Score | null | undefined {
  if (sameSan(san, packet.move.san)) return packet.eval.after.eval
  const alt = findAlternative(packet, san)
  return alt ? alt.eval : undefined
}

/** Why `score` (White's view) is not in `band` for `side`, or null when it is. */
export function evalBandMismatch(score: Score, band: EvalBand, side: Side | undefined): string | null {
  const R = EVAL_BAND_RULES
  if (band === 'equal') {
    if (side) return '"equal" takes no side'
    if ('mate' in score) return 'a forced mate is not equal'
    return Math.abs(score.cp) < R.equalBelow ? null : `${score.cp} cp is not equal (|cp| < ${R.equalBelow})`
  }
  if (!side) return `"${band}" needs a side`
  const sign = side === 'white' ? 1 : -1
  if ('mate' in score) return band === 'big-advantage' && sign * score.mate > 0 ? null : `a forced mate does not give ${side} "${band}"`
  const v = sign * score.cp
  const ok =
    band === 'slightly-better' ? v >= R.slightlyFrom && v < R.clearlyFrom : band === 'clearly-better' ? v >= R.clearlyFrom && v < R.bigFrom : v >= R.bigFrom
  return ok ? null : `${v} cp for ${side} is not "${band}"`
}

// ---- ideas ---------------------------------------------------------------------------

export interface IdeaParams {
  squares: Set<string>
  pieces: Set<Piece>
  moves: Set<string>
}

/** Squares, pieces and moves an idea is about: its detector parameters and its on/off-plan moves. */
export function ideaParams(idea: Idea): IdeaParams {
  const out: IdeaParams = { squares: new Set(), pieces: new Set(), moves: new Set() }
  const walk = (v: unknown, key: string | null) => {
    if (typeof v === 'string') {
      if (/^[a-h][1-8]$/.test(v)) out.squares.add(v)
      else if (key === 'piece' && /^[pnbrqk]$/.test(v)) out.pieces.add(v as Piece)
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, key))
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k)
  }
  walk(idea.detector.params, null)
  for (const m of [...idea.onPlan, ...idea.offPlan]) {
    out.moves.add(stripSan(m.san))
    out.pieces.add(sanPiece(m.san))
    const d = sanDest(m.san)
    if (d) out.squares.add(d)
    if (stripSan(m.san).startsWith('O-O')) out.pieces.add('r')
  }
  return out
}

function attachedIdea(packet: Packet, ideas: readonly Idea[], id: string): Idea | string {
  const ref = [...packet.ideas.before, ...packet.ideas.after].find((i) => i.id === id)
  if (!ref) return ideas.some((i) => i.id === id) ? `idea "${id}" is not attached to this position (packet.ideas)` : `unknown idea id "${id}"`
  const idea = ideas.find((i) => i.id === id && i.opening === ref.opening)
  return idea ?? `idea "${id}" (${ref.opening}) is not in data/ideas`
}

// ---- claim verifiers -----------------------------------------------------------------

export interface VerifyContext {
  packet: Packet
  section: Section
  ideas: readonly Idea[]
}

export interface Verifier {
  /** What the verifier checks against. */
  source: string
  /** null when the claim holds, otherwise the reason it does not. */
  verify(claim: Claim, ctx: VerifyContext): string | null
}

type Of<K extends ClaimKind> = Extract<Claim, { kind: K }>
function v<K extends ClaimKind>(source: string, verify: (c: Of<K>, ctx: VerifyContext) => string | null): Verifier {
  return { source, verify: verify as (c: Claim, ctx: VerifyContext) => string | null }
}

function targetPieceMismatch(fen: string, target: string, want: Piece | undefined, sameColorAs: string | null, mustBe: 'own' | 'opponent'): string | null {
  const c = new Chess(fen)
  const t = c.get(target as Square)
  const p = sameColorAs ? c.get(sameColorAs as Square) : undefined
  if (t && p) {
    if (mustBe === 'opponent' && t.color === p.color) return `${target} holds an own piece (that would be "defends")`
    if (mustBe === 'own' && t.color !== p.color) return `${target} holds an opponent piece`
  }
  if (want !== undefined && (!t || t.type !== want)) return `${target} does not hold a ${PIECE_NAME[want]}`
  return null
}

export const CLAIM_VERIFIERS: Record<ClaimKind, Verifier> = {
  attacks: v<'attacks'>('T-305 detector: coachDetectors.attacks (chess.js attackers)', (c, { section }) => {
    const pos = positionOf(c, section, 'after')
    if (typeof pos === 'string') return pos
    if (!attacks(pos.fen, c.piece as PieceSymbol, c.from as Square, c.target as Square)) return `no ${PIECE_NAME[c.piece]} on ${c.from} attacking ${c.target}`
    return targetPieceMismatch(pos.fen, c.target, c.targetPiece, c.from, 'opponent')
  }),
  defends: v<'defends'>('T-305 detector: coachDetectors.defends (chess.js attackers)', (c, { section }) => {
    const pos = positionOf(c, section, 'after')
    if (typeof pos === 'string') return pos
    if (!defends(pos.fen, c.piece as PieceSymbol, c.from as Square, c.target as Square)) return `no ${PIECE_NAME[c.piece]} on ${c.from} defending a piece on ${c.target}`
    return targetPieceMismatch(pos.fen, c.target, c.targetPiece, c.from, 'own')
  }),
  'only-defender': v<'only-defender'>('T-305 detector: coachDetectors.onlyDefender', (c, { section }) => {
    const pos = positionOf(c, section, 'after')
    if (typeof pos === 'string') return pos
    const od = onlyDefender(pos.fen, c.target as Square)
    if (!od || od.piece !== c.piece || od.square !== c.from) return `the ${PIECE_NAME[c.piece]} on ${c.from} is not the only defender of ${c.target}`
    return targetPieceMismatch(pos.fen, c.target, c.targetPiece, c.from, 'own')
  }),
  pins: v<'pins'>('T-305 detector: coachDetectors.pins', (c, { section }) => {
    const pos = positionOf(c, section, 'after')
    if (typeof pos === 'string') return pos
    const hit = pins(pos.fen).some(
      (p) =>
        p.pinner.piece === c.pinner.piece &&
        p.pinner.square === c.pinner.square &&
        p.pinned.piece === c.pinned.piece &&
        p.pinned.square === c.pinned.square &&
        p.behind.piece === c.behind.piece &&
        p.behind.square === c.behind.square,
    )
    return hit ? null : `no pin of the ${PIECE_NAME[c.pinned.piece]} on ${c.pinned.square} by the ${PIECE_NAME[c.pinner.piece]} on ${c.pinner.square} to ${c.behind.square}`
  }),
  develops: v<'develops'>('detector: detectors.ts develops (chess.js move)', (c, { section }) => {
    const pos = positionOf(c, section, 'before')
    if (typeof pos === 'string') return pos
    if (!tryMove(pos.fen, c.san)) return `${c.san} is not legal there`
    const ok = detectMoveFacts(pos.fen, c.san).some((f) => f.kind === 'develops' && f.piece === c.piece && f.square === c.square)
    return ok ? null : `${c.san} does not develop the ${PIECE_NAME[c.piece]} to ${c.square}`
  }),
  'controls-square': v<'controls-square'>('T-305 detector: coachDetectors.controllers', (c, { section }) => {
    const pos = positionOf(c, section, 'after')
    if (typeof pos === 'string') return pos
    const ctrl = controllers(pos.fen, c.square as Square, COLOR[c.side])
    if (ctrl.length === 0) return `${c.side} does not control ${c.square}`
    if (c.from !== undefined) {
      const p = new Chess(pos.fen).get(c.from as Square)
      if (!ctrl.includes(c.from as Square) || !p || p.type !== c.piece) return `no ${PIECE_NAME[c.piece!]} on ${c.from} controlling ${c.square}`
    }
    return null
  }),
  castles: v<'castles'>('T-305 detector: coachDetectors.castlingState', (c, { section }) => {
    if (c.san !== undefined && stripSan(c.san) !== (c.wing === 'kingside' ? 'O-O' : 'O-O-O')) return `${c.san} is not ${c.wing} castling`
    const pos = positionOf(c, section, 'after')
    if (typeof pos === 'string') return pos
    return castlingState(pos.fen, COLOR[c.side]).castled === c.wing ? null : `${c.side} has not castled ${c.wing} there`
  }),
  'opens-file': v<'opens-file'>('T-305 detector: coachDetectors.fileStatus (before/after the move)', (c, { section }) => {
    const pos = positionOf(c, section, 'before')
    if (typeof pos === 'string') return pos
    const m = tryMove(pos.fen, c.san)
    if (!m) return `${c.san} is not legal there`
    const before = fileStatus(pos.fen, c.file)
    const after = fileStatus(m.after, c.file)
    const half = c.side === 'white' ? 'half-open-white' : 'half-open-black'
    if (c.status === 'open') return after === 'open' && before !== 'open' ? null : `${c.san} does not open the ${c.file}-file`
    return after === half && before !== half && before !== 'open' ? null : `${c.san} does not half-open the ${c.file}-file for ${c.side}`
  }),
  'pawn-break': v<'pawn-break'>('T-305 detector: coachDetectors.pawnBreaks', (c, { section }) => {
    const pos = positionOf(c, section, 'before')
    if (typeof pos === 'string') return pos
    const b = pawnBreaks(pos.fen, COLOR[c.side]).find((x) => sameSan(x.san, c.san))
    if (!b) return `${c.san} is not a pawn break for ${c.side} there`
    const extra = c.targets.filter((t) => !b.targets.includes(t as Square))
    return extra.length === 0 ? null : `${c.san} does not hit ${extra.join(', ')}`
  }),
  'can-capture': v<'can-capture'>('T-305 detector: coachDetectors.canCaptureOn (pin-aware legality)', (c, { section }) => {
    const pos = positionOf(c, section, 'after')
    if (typeof pos === 'string') return pos
    const b = new Chess(pos.fen)
    const p = b.get(c.from as Square)
    const t = b.get(c.target as Square)
    if (!p || p.type !== c.piece) return `no ${PIECE_NAME[c.piece]} on ${c.from}`
    if (!t || t.type !== c.captured) return `no ${PIECE_NAME[c.captured]} on ${c.target}`
    return canCaptureOn(pos.fen, c.from as Square, c.target as Square) ? null : `the ${PIECE_NAME[c.piece]} on ${c.from} cannot legally take on ${c.target}`
  }),
  'threatens-capture': v<'threatens-capture'>('T-305 detector: coachDetectors.captureThreats (pin-aware)', (c, { section }) => {
    const pos = positionOf(c, section, 'before')
    if (typeof pos === 'string') return pos
    const m = tryMove(pos.fen, c.san)
    if (!m) return `${c.san} is not legal there`
    if (m.piece !== c.piece) return `${c.san} does not move a ${PIECE_NAME[c.piece]}`
    const ok = captureThreats(pos.fen, c.san).some((t) => t.square === c.target && t.piece === c.targetPiece)
    return ok ? null : `${c.san} does not newly threaten the ${PIECE_NAME[c.targetPiece]} on ${c.target}`
  }),
  'material-after-line': v<'material-after-line'>('packet engine data (recorded principal line) + chess.js material count', (c, { section }) => {
    if (!sameSan(c.move, section.move)) return `a material claim about ${c.move} must be checked against ${c.move}'s own line (its ifDeviates/commonMistakes entry), not ${section.move}'s`
    if (!sameSan(c.line[0], c.move)) return `line must start with ${c.move}`
    if (c.line.length > section.line.length || c.line.some((m, i) => !sameSan(m, section.line[i]))) {
      return `line ${c.line.join(' ')} is not a prefix of the recorded line ${section.line.join(' ')}`
    }
    if (section.fens.length !== section.line.length + 1) return 'the recorded line is not legal'
    const mover = new Chess(section.fens[0]).turn()
    const d = materialBalance(section.fens[c.line.length], mover) - materialBalance(section.fens[0], mover)
    if (d !== c.delta) return `after ${c.line.join(' ')} the material change is ${d}, not ${c.delta}`
    const dEnd = materialBalance(section.fens[section.line.length], mover) - materialBalance(section.fens[0], mover)
    if (dEnd !== c.delta) return `the change of ${c.delta} does not hold to the end of the recorded line (${dEnd} there)`
    return null
  }),
  'eval-band': v<'eval-band'>("packet engine data (the move's own fixed-budget search, never MultiPV rank)", (c, { packet, section }) => {
    const san = c.move ?? section.move
    const s = moveEval(packet, san)
    if (s === undefined) return `no packet entry for ${san}`
    if (s === null) return `no engine eval after ${san}`
    return evalBandMismatch(s, c.band, c.side)
  }),
  'frequency-band': v<'frequency-band'>('explorer data (packet.explorer, Lichess masters snapshot)', (c, { packet }) => {
    const ex = packet.explorer
    if (!ex.inTree || ex.total <= 0) return 'no explorer data at this position'
    const m = ex.moves.find((x) => sameSan(x.san, c.move))
    if (!m) return `${c.move} is not in the explorer snapshot here`
    const share = m.games / ex.total
    const R = FREQUENCY_BAND_RULES
    const ok =
      c.band === 'most-popular'
        ? ex.moves.every((x) => x === m || x.games < m.games)
        : c.band === 'common'
          ? share >= R.commonFrom
          : c.band === 'occasional'
            ? share >= R.occasionalFrom && share < R.commonFrom
            : share < R.occasionalFrom
    return ok ? null : `${c.move} (${m.games} of ${ex.total} games) is not "${c.band}"`
  }),
  idea: v<'idea'>('ideas data (packet.ideas attachments + data/ideas)', (c, { packet, ideas }) => {
    const r = attachedIdea(packet, ideas, c.ideaId)
    return typeof r === 'string' ? r : null
  }),
  sharp: v<'sharp'>('T-305 detector: coachDetectors.sharp over the packet engine lines', (c, { packet, section }) => {
    if (section.kind !== 'main') return 'sharp needs the top engine lines, which only the note position has (not an alternative line)'
    const at = c.at ?? 'after'
    const view = packet.eval[at]
    return sharp(view.fen, view.lines).sharp ? null : `the position ${at} the move is not sharp (D45 thresholds)`
  }),
}

/** null when the claim holds; otherwise the reason (unknown kinds fail). */
export function verifyClaim(claim: unknown, ctx: VerifyContext): string | null {
  const kind = (claim as { kind?: unknown } | null)?.kind
  if (!isClaimKind(kind)) return `unknown claim kind ${JSON.stringify(kind)}`
  return CLAIM_VERIFIERS[kind].verify(claim as Claim, ctx)
}

// ---- binding: a clause's pattern arguments must equal its claim's arguments ------------

const SIDE_OF: Record<Color, Side> = { w: 'white', b: 'black' }
const turnOf = (fen: string): Side => SIDE_OF[new Chess(fen).turn()]
const Cap = (s: Side) => (s === 'white' ? 'White' : 'Black')
const show = (v: unknown) => (v === undefined || v === null ? 'none' : typeof v === 'string' ? v : JSON.stringify(v))

/** Ply of the claim's position on the section line, or null when it has none (or it is out of range: the verifier reports that). */
function claimPly(c: Claim, section: Section): number | null {
  if (!MOVE_KINDS.has(c.kind) && !BOARD_KINDS.has(c.kind)) return null
  const pos = positionOf(c as { at?: 'before' | 'after' | number }, section, defaultAt(c.kind))
  return typeof pos === 'string' ? null : pos.ply
}

/** Board-state claims (checked on the position after `at` plies). */
const BOARD_KINDS = new Set<ClaimKind>(['attacks', 'defends', 'only-defender', 'pins', 'controls-square', 'castles', 'can-capture', 'sharp'])

/**
 * The index in the section line of the move a claim is about: a move claim's
 * own move (played FROM its position), or, for a board claim, the last move
 * played before its position. 0 = the section's move; >= 1 = later in the
 * line ("Later, "); -1 = the position before the section's move; null = the
 * claim has no position (material, eval, frequency, idea).
 */
export function claimMoment(c: Claim, section: Section): number | null {
  const p = claimPly(c, section)
  if (p === null) return null
  return MOVE_KINDS.has(c.kind) ? p : p - 1
}

function refErrors(role: string, ref: Ref, piece: Piece, square: string): string[] {
  const out: string[] = []
  if (ref.piece !== piece) out.push(`${role}: the text names a ${PIECE_NAME[ref.piece]}, the claim a ${PIECE_NAME[piece]}`)
  if (ref.square !== null && ref.square !== square) out.push(`${role}: the text names ${ref.square}, the claim ${square}`)
  return out
}

function targetErrors(t: Target, square: string, piece: Piece | undefined): string[] {
  const out: string[] = []
  if (t.square !== square) out.push(`target: the text names ${t.square}, the claim ${square}`)
  if ((t.piece ?? undefined) !== piece) {
    out.push(`target piece: the text names ${t.piece ? `a ${PIECE_NAME[t.piece]}` : 'only the square'}, the claim ${piece ? `a ${PIECE_NAME[piece]}` : 'no targetPiece'}`)
  }
  return out
}

/** A SAN subject ("Bc4 hits f7") must be the move that put that piece on that square just before the claim's position. */
function sanSubjectErrors(role: string, san: string, piece: Piece, from: string, ply: number | null, section: Section): string[] {
  if (ply === null) return []
  if (ply < 1) return [`${role}: ${san} names a move, but the claim is about the position before ${section.move}`]
  const out: string[] = []
  const played = section.line[ply - 1]
  if (!sameSan(played, san)) out.push(`${role}: ${san} is not the move played just before the claim's position (${played} is)`)
  if (sanPiece(san) !== piece || sanDest(san) !== from) out.push(`${role}: ${san} does not put a ${PIECE_NAME[piece]} on ${from}`)
  return out
}

/** "<Side> plays <SAN>": the side to move in the position the move is made in. */
function playsErrors(side: Side, fen: string, san: string): string[] {
  const mover = turnOf(fen)
  return mover === side ? [] : [`"${Cap(side)}" with ${san}: ${san} is made in a position where ${Cap(mover)} is to move`]
}

/** Every difference between what the clause's pattern says and what the claim says (empty = bound). */
export function bindReading(r: Reading, c: Claim, ctx: VerifyContext): string[] {
  const a = r.args
  const fx = r.pattern.fixed ?? {}
  const { section, packet } = ctx
  const e: string[] = []
  const eq = (what: string, text: unknown, claim: unknown) => {
    if (text !== claim) e.push(`${what}: the text says ${show(text)}, the claim ${show(claim)}`)
  }
  const sanEq = (what: string, text: string, claim: string | undefined) => {
    if (claim === undefined || !sameSan(text, claim)) e.push(`${what}: the text names ${text}, the claim ${show(claim)}`)
  }
  const ply = claimPly(c, section)
  switch (c.kind) {
    case 'attacks':
    case 'defends':
    case 'only-defender':
      if (a.subj) e.push(...refErrors('subject', a.subj, c.piece, c.from))
      else if (a.san) e.push(...sanSubjectErrors('subject', a.san, c.piece, c.from, ply, section))
      e.push(...targetErrors(a.target!, c.target, c.targetPiece))
      break
    case 'pins':
      if (a.pinner) e.push(...refErrors('pinner', a.pinner, c.pinner.piece, c.pinner.square))
      else if (a.san) e.push(...sanSubjectErrors('pinner', a.san, c.pinner.piece, c.pinner.square, ply, section))
      e.push(...refErrors('pinned piece', a.pinned!, c.pinned.piece, c.pinned.square))
      e.push(...refErrors('piece behind', a.behind!, c.behind.piece, c.behind.square))
      break
    case 'develops':
      sanEq('move', a.san!, c.san)
      eq('piece', a.piece, c.piece)
      if (sanDest(a.san!) !== c.square) e.push(`square: ${a.san} goes to ${show(sanDest(a.san!))}, the claim says ${c.square}`)
      if (a.side && ply !== null) e.push(...playsErrors(a.side, section.fens[ply], a.san!))
      break
    case 'controls-square':
      eq('square', a.square, c.square)
      if (a.side) {
        eq('side', a.side, c.side)
        if (c.piece !== undefined) e.push(`the claim names the ${PIECE_NAME[c.piece]} on ${c.from}, the text names no piece`)
      } else if (a.subj) {
        if (c.piece === undefined || c.from === undefined) e.push('the text names a piece, the claim names none')
        else e.push(...refErrors('subject', a.subj, c.piece, c.from))
      }
      break
    case 'castles':
      eq('side', a.side, c.side)
      eq('wing', a.wing, c.wing)
      if (a.san) {
        sanEq('move', a.san, c.san)
        if (ply !== null) {
          if (ply < 1) e.push(`${a.san} names a move, but the claim is about the position before ${section.move}`)
          else {
            if (!sameSan(section.line[ply - 1], a.san)) e.push(`${a.san} is not the move played just before the claim's position (${section.line[ply - 1]} is)`)
            e.push(...playsErrors(a.side!, section.fens[ply - 1], a.san))
          }
        }
      } else if (c.san !== undefined) e.push(`the claim names the move ${c.san}, the text does not`)
      break
    case 'opens-file':
      sanEq('move', a.san!, c.san)
      eq('file', a.file, c.file)
      eq('file status', fx.status, c.status)
      if (fx.status === 'open') {
        if (ply !== null && c.side !== turnOf(section.fens[ply])) e.push(`side: for an open file the claim's side must be the side that plays ${a.san} (${turnOf(section.fens[ply])})`)
      } else eq('side', a.side, c.side)
      break
    case 'pawn-break': {
      sanEq('move', a.san!, c.san)
      const t = [...(a.targets ?? [])].sort()
      const ct = [...c.targets].sort()
      if (t.join() !== ct.join()) e.push(`targets: the text names ${t.join(', ')}, the claim ${ct.join(', ')}`)
      if (a.side) eq('side', a.side, c.side)
      if (ply !== null) e.push(...playsErrors(c.side, section.fens[ply], c.san))
      break
    }
    case 'can-capture':
      e.push(...refErrors('capturing piece', a.subj!, c.piece, c.from))
      e.push(...refErrors('captured piece', a.victim!, c.captured, c.target))
      break
    case 'threatens-capture':
      sanEq('move', a.san!, c.san)
      if (sanPiece(a.san!) !== c.piece) e.push(`piece: ${a.san} moves a ${PIECE_NAME[sanPiece(a.san!)]}, the claim a ${PIECE_NAME[c.piece]}`)
      e.push(...refErrors('threatened piece', a.victim!, c.targetPiece, c.target))
      break
    case 'material-after-line': {
      const l = a.line ?? []
      const off = c.line.length - l.length
      if (l.length === 0 || off < 0 || l.some((m, i) => !sameSan(m, c.line[off + i]))) {
        e.push(`line: the text names ${l.join(' ')}, which is not the end of the claim's line ${c.line.join(' ')}`)
      }
      const n = fx.amount ?? 0
      if (n === 0) eq('material change', 0, c.delta)
      else {
        const mover = turnOf(section.fens[0])
        const want = a.side === mover ? n : -n
        if (c.delta !== want) e.push(`material: "${Cap(a.side!)} is up ${n}" is a change of ${want} for ${mover} (the side of ${c.move}); the claim says ${c.delta}`)
      }
      break
    }
    case 'eval-band':
      sanEq('move', a.move!, c.move ?? section.move)
      eq('band', a.band, c.band)
      if (a.band !== 'equal') eq('side', a.side, c.side)
      break
    case 'frequency-band':
      sanEq('move', a.move!, c.move)
      eq('band', fx.band, c.band)
      if (a.side) e.push(...playsErrors(a.side, packet.move.fenBefore, a.move!))
      break
    case 'idea': {
      const idea = attachedIdea(packet, ctx.ideas, c.ideaId)
      if (typeof idea === 'string') break // the verifier reports it
      if (a.side !== idea.side) e.push(`side: the text names ${Cap(a.side!)}, idea "${idea.id}" is a plan for ${Cap(idea.side)}`)
      const list = fx.plan === 'off' ? idea.offPlan : idea.onPlan
      if (!list.some((m) => sameSan(m.san, a.move!))) e.push(`${a.move} is not an ${fx.plan}-plan move of idea "${idea.id}" (outside that idea's parameters)`)
      break
    }
    case 'sharp':
      eq('position', fx.at, c.at ?? 'after')
      if (a.move && !sameSan(a.move, section.move)) e.push(`move: the text names ${a.move}, the section's move is ${section.move}`)
      break
  }
  return e
}

// ---- sentences and notes ---------------------------------------------------------------

/** Every problem of one sentence in `section`: false claims and binding violations. */
export function validateSentence(s: Sentence, path: string, ctx: VerifyContext): string[] {
  const out: string[] = []
  const claims = s.claims as unknown[]
  if (!Array.isArray(claims) || claims.length === 0) return [`${path}: a sentence needs at least one claim`]
  let allKnown = true
  claims.forEach((c, i) => {
    const kind = (c as { kind?: unknown }).kind
    if (!isClaimKind(kind)) {
      out.push(`${path}.claims[${i}]: unknown claim kind ${JSON.stringify(kind)}`)
      allKnown = false
      return
    }
    const why = CLAIM_VERIFIERS[kind].verify(c as Claim, ctx)
    if (why) out.push(`${path}.claims[${i}] ${kind} [${CLAIM_VERIFIERS[kind].source}]: ${why}`)
  })
  if (!allKnown) return out
  const known = claims as Claim[]

  // Consequences: claims in an ifDeviates/commonMistakes entry are about that entry's own move and line.
  if (ctx.section.kind === 'consequence') {
    known.forEach((c, i) => {
      if (c.kind === 'develops' || c.kind === 'opens-file' || c.kind === 'pawn-break' || c.kind === 'threatens-capture') {
        const pos = positionOf(c, ctx.section, 'before')
        if (typeof pos === 'string') return
        const played = ctx.section.line[pos.ply]
        if (!played || !sameSan(played, c.san)) {
          out.push(`${path}.claims[${i}] ${c.kind}: in an entry, a move claim must be about the move its recorded line plays there (${played ?? 'none'}), not ${c.san}`)
        }
      }
      const other = c.kind === 'frequency-band' || c.kind === 'eval-band' ? c.move : undefined
      if (other !== undefined && !sameSan(other, ctx.section.move)) {
        out.push(`${path}.claims[${i}] ${c.kind}: in the ${ctx.section.move} entry it must be about ${ctx.section.move}, not ${other}`)
      }
    })
  }

  // Binding: clause i of the text is bound to claims[i] (patterns.ts).
  const reading = readSentence(s.text)
  for (const e of reading.errors) out.push(`${path}: ${e}`)
  if (reading.clauses.length !== known.length) {
    out.push(
      `${path}: the text has ${reading.clauses.length} clause(s) but the sentence has ${known.length} claim(s): each clause carries exactly one claim, in order (connectives: ${CONNECTIVES.map((c) => JSON.stringify(c)).join(' ')})`,
    )
  }
  reading.clauses.forEach((cl, i) => {
    const q = `${path} clause ${i + 1} "${cl.text}"`
    if (cl.readings.length === 0) {
      out.push(`${q}: matches no sentence pattern (src/coach/notes/patterns.ts PATTERNS); text outside the patterns is rejected`)
      return
    }
    const c = known[i]
    if (!c) return
    const same = cl.readings.filter((r) => r.pattern.kind === c.kind)
    if (same.length === 0) {
      out.push(`${q}: reads as ${[...new Set(cl.readings.map((r) => r.pattern.kind))].join('/')} but claims[${i}] is ${c.kind}`)
      return
    }
    const results = same.map((r) => bindReading(r, c, ctx))
    if (!results.some((r) => r.length === 0)) for (const e of results[0]) out.push(`${q} (pattern ${same[0].pattern.id}) vs claims[${i}]: ${e}`)
    // "Later, " exactly when the claim is about a later move of the section's line.
    const m = claimMoment(c, ctx.section)
    const later = cl.prefix === 'Later, '
    if (later && (m === null || m < 1)) out.push(`${q}: "Later, " needs a claim about a later move of the line (claims[${i}] is about ${m === null ? 'no move' : `the section's move ${ctx.section.move}`})`)
    if (!later && m !== null && m >= 1) out.push(`${q}: claims[${i}] is about a later move of the line (${ctx.section.line[m]}, move ${m + 1} of it): start the clause with "Later, "`)
  })
  // An idea sentence holds only idea clauses, so it names nothing outside that idea's own moves.
  if (known.some((c) => c.kind === 'idea') && !known.every((c) => c.kind === 'idea')) {
    out.push(`${path}: a sentence with an idea claim may hold only idea clauses (it must name nothing outside that idea's parameters)`)
  }
  return out
}

export interface ValidateOptions {
  /** Ideas data (default: every data/ideas file). */
  ideas?: readonly Idea[]
}

export interface ValidationResult {
  ok: boolean
  errors: string[]
}

/** T-307 checks of one note: schema, recorded lines, every claim, binding, consequences. */
export function validateNote(input: unknown, opts: ValidateOptions = {}): ValidationResult {
  const schema = noteSchemaErrors(input)
  if (schema.length > 0) return { ok: false, errors: schema }
  const note = input as NoteRecord
  const packet = note.packet
  const lines = checkPacketLines(packet).map((e) => `packet: ${e}`)
  if (lines.length > 0) return { ok: false, errors: lines }
  const ideas = opts.ideas ?? loadIdeas()
  const errors: string[] = []
  const main = mainSection(packet)
  const sections: Array<[string, Sentence[]]> = [
    ['why', note.why],
    ['idea', note.idea],
    ['watchFor', note.watchFor],
  ]
  for (const [name, list] of sections) list.forEach((s, i) => errors.push(...validateSentence(s, `${name}[${i}]`, { packet, section: main, ideas })))
  for (const name of ['ifDeviates', 'commonMistakes'] as const) {
    note[name].forEach((entry, i) => {
      const path = `${name}[${i}]`
      if (sameSan(entry.move, note.move)) {
        errors.push(`${path}: ${entry.move} is the note's own move`)
        return
      }
      const alt = findAlternative(packet, entry.move)
      if (!alt) {
        errors.push(`${path}: ${entry.move} has no packet sub-entry (packet.alternatives), so its consequences cannot be checked`)
        return
      }
      const section = alternativeSection(packet, alt)
      entry.sentences.forEach((s, j) => errors.push(...validateSentence(s, `${path}.sentences[${j}]`, { packet, section, ideas })))
    })
  }
  return { ok: errors.length === 0, errors }
}
