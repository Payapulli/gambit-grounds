/**
 * Coach note validator, part 1 (T-307, D45): claim verifiers for the closed
 * claim list, the hard binding rule between a sentence's text and its claims,
 * and consequences (ifDeviates / commonMistakes) checked against each
 * alternative's own recorded line. Part 2 (T-308) adds wording allowlists,
 * tokenising of other digits/names, copy detection, length limits and hashes.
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
import { entitiesOf, entityLabel, licensedWords, relationalUses, tokenize, type Entity, type RelationalUse, type SideWord } from './binding'
import type { Alternative, Packet } from './packet'
import { isClaimKind, noteSchemaErrors, type At, type Claim, type ClaimKind, type EvalBand, type NoteRecord, type Piece, type Sentence, type Side } from './schema'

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

// ---- binding: claim arguments ---------------------------------------------------------

interface Args {
  squares: Set<string>
  pieces: Set<Piece>
  moves: Set<string>
  files: Set<string>
  /** (piece, square) pairs; a SAN token for a move that put that piece there (on the way to the claim's position) counts. */
  pairs: Array<{ piece: Piece; square: string; reach: string[] }>
}

function argsOf(c: Claim, ctx: VerifyContext): Args {
  const a: Args = { squares: new Set(), pieces: new Set(), moves: new Set(), files: new Set(), pairs: [] }
  // Moves of the section's line played to reach the claim's position.
  const reach = (): string[] => {
    const pos = positionOf(c as { at?: 'before' | 'after' | number }, ctx.section, defaultAt(c.kind))
    return typeof pos === 'string' ? [] : ctx.section.line.slice(0, pos.ply).map(stripSan)
  }
  const pair = (piece: Piece, square: string) => a.pairs.push({ piece, square, reach: reach() })
  const move = (san: string) => {
    a.moves.add(stripSan(san))
    a.pieces.add(sanPiece(san))
    const d = sanDest(san)
    if (d) a.squares.add(d)
  }
  switch (c.kind) {
    case 'attacks':
    case 'defends':
    case 'only-defender':
      a.squares.add(c.from).add(c.target)
      a.pieces.add(c.piece)
      if (c.targetPiece) a.pieces.add(c.targetPiece)
      pair(c.piece, c.from)
      break
    case 'pins':
      for (const p of [c.pinner, c.pinned, c.behind]) {
        a.squares.add(p.square)
        a.pieces.add(p.piece)
        pair(p.piece, p.square)
      }
      break
    case 'develops':
      move(c.san)
      break
    case 'controls-square':
      a.squares.add(c.square)
      if (c.piece && c.from) {
        a.squares.add(c.from)
        a.pieces.add(c.piece)
        pair(c.piece, c.from)
      }
      break
    case 'castles':
      a.pieces.add('k').add('r')
      if (c.san) a.moves.add(stripSan(c.san))
      break
    case 'opens-file':
      move(c.san)
      a.files.add(c.file)
      break
    case 'pawn-break':
      move(c.san)
      for (const t of c.targets) a.squares.add(t)
      break
    case 'can-capture': {
      a.squares.add(c.from).add(c.target)
      a.pieces.add(c.piece).add(c.captured)
      pair(c.piece, c.from)
      const pos = positionOf(c, ctx.section, 'after')
      if (typeof pos !== 'string') {
        const m = new Chess(pos.fen).moves({ verbose: true }).find((x) => x.from === c.from && x.to === c.target)
        if (m) a.moves.add(stripSan(m.san))
      }
      break
    }
    case 'threatens-capture':
      move(c.san)
      a.squares.add(c.target)
      a.pieces.add(c.targetPiece)
      break
    case 'material-after-line': {
      for (const m of c.line) a.moves.add(stripSan(m))
      const r = replay(ctx.section.fens[0], c.line)
      c.line.forEach((m, i) => {
        if (i + 1 >= r.fens.length) return
        const played = tryMove(r.fens[i], m)
        if (played?.captured) {
          a.pieces.add(played.captured as Piece)
          a.squares.add(played.to)
        }
      })
      break
    }
    case 'eval-band':
      a.moves.add(stripSan(c.move ?? ctx.section.move))
      break
    case 'frequency-band':
      a.moves.add(stripSan(c.move))
      break
    case 'idea': {
      const idea = attachedIdea(ctx.packet, ctx.ideas, c.ideaId)
      if (typeof idea !== 'string') {
        const p = ideaParams(idea)
        p.squares.forEach((s) => a.squares.add(s))
        p.pieces.forEach((s) => a.pieces.add(s))
        p.moves.forEach((s) => a.moves.add(s))
      }
      break
    }
    case 'sharp':
      break
  }
  return a
}

function covers(e: Entity, a: Args): boolean {
  switch (e.type) {
    case 'move': {
      const s = stripSan(e.san)
      if (a.moves.has(s)) return true
      return a.pairs.some((p) => p.piece === sanPiece(s) && p.square === sanDest(s) && p.reach.includes(s))
    }
    case 'square':
      return a.squares.has(e.square) || a.moves.has(e.square)
    case 'piece':
      return a.pieces.has(e.piece)
    case 'file':
      return a.files.has(e.file)
    case 'side':
      // Side words are bound by the side rules in validateSentence, never by argument coverage.
      return false
  }
}

/** Claims that need no name in the text (they are about the whole position). */
const NAMELESS = new Set<ClaimKind>(['eval-band', 'idea', 'sharp'])

// ---- binding: the roles a claim offers to a verb --------------------------------------------

const SIDE_OF: Record<Color, Side> = { w: 'white', b: 'black' }
const otherSide = (s: Side): Side => (s === 'white' ? 'black' : 'white')
const turnOf = (fen: string): Side => SIDE_OF[new Chess(fen).turn()]

/** "you" = the side that plays the section's move (the note's side); "opponent" = the other side. */
export function resolveSide(w: SideWord, section: Section): Side {
  const you = turnOf(section.fens[0])
  return w === 'you' ? you : w === 'opponent' ? otherSide(you) : w
}

function colorAt(fen: string, sq: string): Side | null {
  const p = new Chess(fen).get(sq as Square)
  return p ? SIDE_OF[p.color] : null
}

function claimFen(c: Claim, section: Section): string | null {
  const pos = positionOf(c as { at?: At }, section, defaultAt(c.kind))
  return typeof pos === 'string' ? null : pos.fen
}

/** A piece a claim names: its type, its square (null = any) and its colour on the claim's board. */
interface PieceRef {
  piece: Piece
  square: string | null
  side: Side | null
}

/** What a claim role accepts from the text. */
interface RoleSpec {
  refs: PieceRef[]
  squares: Set<string>
  moves: Set<string>
  files: Set<string>
  sides: Set<Side>
}

interface Roles {
  subject: RoleSpec
  target: RoleSpec
  /** pins: the piece behind the pinned one. */
  behind: RoleSpec
  /** Sides the claim is about that no role carries (explicit side fields, idea side, mover of a frequency claim). */
  extraSides: Side[]
}

function spec(p: { refs?: PieceRef[]; squares?: Array<string | null>; moves?: string[]; files?: string[]; sides?: Array<Side | null> } = {}): RoleSpec {
  return {
    refs: p.refs ?? [],
    squares: new Set((p.squares ?? []).filter((s): s is string => s !== null)),
    moves: new Set((p.moves ?? []).map(stripSan)),
    files: new Set(p.files ?? []),
    sides: new Set((p.sides ?? []).filter((s): s is Side => s !== null)),
  }
}

const noRoles = (extraSides: Side[] = []): Roles => ({ subject: spec(), target: spec(), behind: spec(), extraSides })

/**
 * The roles of a claim for binding: SUBJECT (the piece/move/side that acts),
 * TARGET (what it acts on) and, for pins, BEHIND. Colours are read from the
 * claim's own board, so "your bishop" / "Black's pawn" are checked against
 * the real position.
 */
function rolesOf(c: Claim, ctx: VerifyContext): Roles {
  const { section } = ctx
  switch (c.kind) {
    case 'attacks':
    case 'defends':
    case 'only-defender': {
      const fen = claimFen(c, section)
      if (!fen) return noRoles()
      const s = colorAt(fen, c.from)
      const t = colorAt(fen, c.target)
      return {
        subject: spec({ refs: [{ piece: c.piece, square: c.from, side: s }], squares: [c.from], sides: [s] }),
        target: spec({ refs: c.targetPiece ? [{ piece: c.targetPiece, square: c.target, side: t }] : [], squares: [c.target], sides: [t] }),
        behind: spec(),
        extraSides: [],
      }
    }
    case 'pins': {
      const fen = claimFen(c, section)
      if (!fen) return noRoles()
      const one = (p: { piece: Piece; square: string }) => {
        const sd = colorAt(fen, p.square)
        return spec({ refs: [{ piece: p.piece, square: p.square, side: sd }], squares: [p.square], sides: [sd] })
      }
      return { subject: one(c.pinner), target: one(c.pinned), behind: one(c.behind), extraSides: [] }
    }
    case 'controls-square': {
      const fen = claimFen(c, section)
      if (!fen) return noRoles()
      const subject =
        c.piece && c.from ? spec({ refs: [{ piece: c.piece, square: c.from, side: colorAt(fen, c.from) }], squares: [c.from], sides: [c.side] }) : spec({ sides: [c.side] })
      return { subject, target: spec({ squares: [c.square] }), behind: spec(), extraSides: [c.side] }
    }
    case 'can-capture': {
      const fen = claimFen(c, section)
      if (!fen) return noRoles()
      const m = new Chess(fen).moves({ verbose: true }).find((x) => x.from === c.from && x.to === c.target)
      const s = colorAt(fen, c.from)
      const t = colorAt(fen, c.target)
      return {
        subject: spec({ refs: [{ piece: c.piece, square: c.from, side: s }], squares: [c.from], sides: [s], moves: m ? [m.san] : [] }),
        target: spec({ refs: [{ piece: c.captured, square: c.target, side: t }], squares: [c.target], sides: [t] }),
        behind: spec(),
        extraSides: [],
      }
    }
    case 'threatens-capture': {
      const fen = claimFen(c, section)
      if (!fen) return noRoles()
      const mover = turnOf(fen)
      const d = sanDest(c.san)
      return {
        subject: spec({ moves: [c.san], squares: [d], refs: d ? [{ piece: c.piece, square: d, side: mover }] : [], sides: [mover] }),
        target: spec({ refs: [{ piece: c.targetPiece, square: c.target, side: otherSide(mover) }], squares: [c.target], sides: [otherSide(mover)] }),
        behind: spec(),
        extraSides: [],
      }
    }
    case 'opens-file': {
      const fen = claimFen(c, section)
      if (!fen) return noRoles()
      const mover = turnOf(fen)
      const d = sanDest(c.san)
      return {
        subject: spec({ moves: [c.san], squares: [d], refs: d ? [{ piece: sanPiece(c.san), square: d, side: mover }] : [], sides: [mover] }),
        target: spec({ files: [c.file], sides: [c.side] }),
        behind: spec(),
        extraSides: [c.side],
      }
    }
    case 'pawn-break': {
      const fen = claimFen(c, section)
      if (!fen) return noRoles()
      const d = sanDest(c.san)
      return {
        subject: spec({ moves: [c.san], squares: [d], refs: [{ piece: 'p', square: d, side: c.side }], sides: [c.side] }),
        target: spec({ squares: c.targets, refs: c.targets.map((t) => ({ piece: 'p' as Piece, square: t, side: colorAt(fen, t) })), sides: [otherSide(c.side)] }),
        behind: spec(),
        extraSides: [c.side],
      }
    }
    case 'develops': {
      const fen = claimFen(c, section)
      if (!fen) return noRoles()
      const mover = turnOf(fen)
      return {
        subject: spec({ moves: [c.san], refs: [{ piece: c.piece, square: null, side: mover }], sides: [mover] }),
        target: spec({ refs: [{ piece: c.piece, square: c.square, side: mover }], squares: [c.square] }),
        behind: spec(),
        extraSides: [],
      }
    }
    case 'castles':
      return {
        subject: spec({ moves: [c.san ?? (c.wing === 'kingside' ? 'O-O' : 'O-O-O')], refs: [{ piece: 'k', square: null, side: c.side }], sides: [c.side] }),
        target: spec(),
        behind: spec(),
        extraSides: [c.side],
      }
    case 'material-after-line': {
      // Subject: the side of `move` or one of its own moves in the line. Target of a
      // gain: an opponent piece worth exactly `delta` (taken by that side); of a
      // loss: an own piece worth exactly -delta (taken by the other side).
      const r = replay(section.fens[0], c.line)
      const mover = turnOf(section.fens[0])
      const gain = c.delta > 0
      const victim = gain ? otherSide(mover) : mover
      const value = Math.abs(c.delta)
      const subject = spec({ sides: [mover] })
      // No bare side word may be the target ("wins a pawn for/from Black" is ambiguous);
      // a side-qualified piece ("Black's pawn") is checked through the refs.
      const target = spec()
      for (const p of ['p', 'n', 'b', 'r', 'q'] as Piece[]) if (PIECE_VALUE[p] === value) target.refs.push({ piece: p, square: null, side: victim })
      c.line.forEach((m, i) => {
        if (i + 1 >= r.fens.length) return
        const played = tryMove(r.fens[i], m)
        if (!played) return
        const byMover = i % 2 === 0
        if (byMover) {
          subject.moves.add(stripSan(m))
          subject.squares.add(played.to)
          subject.refs.push({ piece: played.piece as Piece, square: played.to, side: mover })
        }
        if (c.delta !== 0 && played.captured && byMover === gain && PIECE_VALUE[played.captured as Piece] === value) {
          target.squares.add(played.to)
          target.refs.push({ piece: played.captured as Piece, square: played.to, side: victim })
        }
      })
      return { subject, target, behind: spec(), extraSides: [] }
    }
    case 'eval-band':
      return noRoles(c.side ? [c.side] : [])
    case 'frequency-band':
      return noRoles([turnOf(ctx.packet.move.fenBefore)])
    case 'idea': {
      const idea = attachedIdea(ctx.packet, ctx.ideas, c.ideaId)
      return noRoles(typeof idea === 'string' ? [] : [idea.side])
    }
    case 'sharp':
      return noRoles()
  }
}

/** Whether a named thing fits a claim role exactly (piece type, square, colour, move, file, side). */
function entityFits(e: Entity, s: RoleSpec, section: Section): boolean {
  switch (e.type) {
    case 'move': {
      const m = stripSan(e.san)
      return s.moves.has(m) || s.refs.some((r) => r.square !== null && r.piece === sanPiece(m) && r.square === sanDest(m))
    }
    case 'square':
      return s.squares.has(e.square)
    case 'file':
      return s.files.has(e.file)
    case 'side':
      return s.sides.has(resolveSide(e.side, section))
    case 'piece':
      return s.refs.some(
        (r) => r.piece === e.piece && (e.square === undefined || r.square === e.square) && (e.side === undefined || r.side === resolveSide(e.side, section)),
      )
  }
}

const fmtEntities = (l: Entity[]) => (l.length ? l.map(entityLabel).join(' ') : '-')

/** Why a verb of the text does not bind to a claim of the sentence, or null when it does. */
function bindUse(u: RelationalUse, known: Claim[], ctx: VerifyContext): string | null {
  const candidates = known.filter((c) => u.kinds.includes(c.kind))
  if (candidates.length === 0) return `relational word "${u.word}" has no ${u.kinds.join('/')} claim`
  if (u.only && !candidates.some((c) => c.kind === 'only-defender')) return `"only" with "${u.word}" needs an only-defender claim (a defends claim does not say "only")`
  if (u.subject.length === 0) return `"${u.word}" has no named subject (pronoun, missing or unreadable name): name the piece, square or move`
  if (u.relational && u.target.length === 0) return `"${u.word}" has no named target: name the square, piece or file`
  const pin = u.kinds.includes('pins')
  if (pin && u.pinned.length === 0) return `"${u.word}" names no pinned piece before "to"/"against"`
  const fits = (l: Entity[], s: RoleSpec) => l.every((e) => entityFits(e, s, ctx.section))
  const ok = candidates.some((c) => {
    if (u.only && c.kind !== 'only-defender') return false
    if (c.kind === 'material-after-line' && !(u.polarity === 'gain' ? c.delta > 0 : u.polarity === 'loss' ? c.delta < 0 : false)) return false
    const r = rolesOf(c, ctx)
    if (!fits(u.subject, r.subject)) return false
    if (pin) return fits(u.pinned, r.target) && fits(u.behind, r.behind)
    return fits(u.target, r.target)
  })
  return ok ? null : `"${u.word}" (subject ${fmtEntities(u.subject)}, target ${fmtEntities(u.target)}) does not match any ${u.kinds.join('/')} claim of this sentence`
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
  const args = known.map((c) => argsOf(c, ctx))
  const entities = entitiesOf(s.text)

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

  // Every named square, piece, file and move is an argument of a claim of this sentence.
  for (const e of entities) {
    if (!args.some((a) => covers(e, a))) out.push(`${path}: "${entityLabel(e)}" is named in the text but is not an argument of any claim of this sentence`)
  }
  // A sentence with an idea claim names nothing outside that idea's parameters.
  const ideaArgs = known.flatMap((c, i) => (c.kind === 'idea' ? [args[i]] : []))
  if (ideaArgs.length > 0) {
    for (const e of entities) {
      if (!ideaArgs.some((a) => covers(e, a))) out.push(`${path}: "${entityLabel(e)}" is outside the parameters of the sentence's idea`)
    }
  }
  // Every claim (except whole-position ones) is about something the text names.
  known.forEach((c, i) => {
    if (NAMELESS.has(c.kind)) return
    if (!entities.some((e) => covers(e, args[i]))) out.push(`${path}.claims[${i}] ${c.kind}: the text names none of its arguments`)
  })

  const roles = known.map((c) => rolesOf(c, ctx))
  // Piece-on-square pairs and side-qualified pieces ("the knight on c3", "your bishop") must be a
  // piece of a claim, on that square, of that colour (claims are verified on the real board).
  const refs = roles.flatMap((r) => [...r.subject.refs, ...r.target.refs, ...r.behind.refs])
  for (const e of entities) {
    if (e.type !== 'piece' || (e.square === undefined && e.side === undefined)) continue
    const side = e.side === undefined ? undefined : resolveSide(e.side, ctx.section)
    const hit = refs.some((r) => r.piece === e.piece && (e.square === undefined || r.square === e.square) && (side === undefined || r.side === side))
    if (!hit) {
      const desc = `${side ? `${side} ` : ''}${entityLabel(e)}${e.square ? ` on ${e.square}` : ''}`
      out.push(`${path}: the text names a ${desc}, but no claim of this sentence has that piece there (piece, square and colour must match a claim and the board)`)
    }
  }

  // Relational words and move verbs bind to a claim of the matching kind with exactly the named roles.
  // Closed vocabulary: every word is allowed outright or licensed by a claim of this sentence (binding.ts).
  const reading = relationalUses(s.text, licensedWords(known))
  for (const e of reading.errors) out.push(`${path}: ${e}`)
  for (const u of [...reading.uses, ...reading.verbUses]) {
    const why = bindUse(u, known, ctx)
    if (why) out.push(`${path}: ${why}`)
  }

  // Side words (White, Black, you, your, opponent, their) must be a side some claim of the sentence is about.
  const claimSides = new Set<Side>()
  for (const r of roles) {
    for (const sp of [r.subject, r.target, r.behind]) {
      sp.sides.forEach((x) => claimSides.add(x))
      sp.refs.forEach((x) => (x.side ? claimSides.add(x.side) : undefined))
    }
    r.extraSides.forEach((x) => claimSides.add(x))
  }
  for (const sw of reading.sides) {
    const side = resolveSide(sw.side, ctx.section)
    if (!claimSides.has(side)) out.push(`${path}: side word "${sw.side}" (${side}) is not the side of any claim of this sentence`)
  }

  // A clause without a bindable verb may name at most one thing (a piece on its square counts once),
  // unless it is a move sequence or every name is a parameter of the sentence's idea.
  for (const group of reading.verbless) {
    const paired = new Set(group.flatMap((e) => (e.type === 'piece' && e.square ? [e.square] : [])))
    const things = group.filter((e) => !(e.type === 'square' && paired.has(e.square)))
    if (things.length < 2) continue
    if (things.every((e) => e.type === 'move')) continue
    if (ideaArgs.length > 0 && group.every((e) => ideaArgs.some((a) => covers(e, a)))) continue
    out.push(`${path}: "${group.map(entityLabel).join(' ')}" names ${things.length} things in one clause without a verb the validator can bind: use a relational word with its claim, or split the sentence`)
  }

  // Wing words need a castles claim on that wing.
  const words = new Set(tokenize(s.text).flatMap((i) => (i.kind === 'word' ? [i.word] : [])))
  for (const w of ['kingside', 'queenside'] as const) {
    if (words.has(w) && !known.some((c) => c.kind === 'castles' && c.wing === w)) out.push(`${path}: "${w}" needs a castles claim on the ${w}`)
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
