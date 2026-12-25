/**
 * Coach note schema, version 1 (T-307, D45; docs/milestones/M3-coach-voice.md
 * Part B item 2). This file is the SINGLE definition of the note format
 * stored in `data/coach/<opening>.json`; `noteSchemaErrors` is its executable
 * form. It defines shape only: whether a claim is TRUE, and whether the text
 * is bound to its claims, is checked by ./validate.ts.
 *
 * Every piece of user-visible text is a Sentence `{text, claims}` with at
 * least one claim. The claim kinds are a CLOSED list (CLAIM_KINDS); an
 * unknown kind is a schema error (and validate.ts rejects it again).
 *
 * Claim positions (`at`): a claim is checked on one board of its section's
 * line. The line of `why` / `idea` / `watchFor` is the note's move followed by
 * the packet's best engine line after it; the line of an `ifDeviates` /
 * `commonMistakes` entry is that alternative's recorded principal line
 * (packet.alternatives[].line, which starts with the alternative).
 *   'before'  the position before the section's move (packet.move.fenBefore)
 *   'after'   the position after the section's move (= ply 1)
 *   n >= 1    the position after the first n plies of the section's line
 * Defaults: claims about a move played FROM the position (develops,
 * opens-file, pawn-break, threatens-capture) default to 'before'; board-state
 * claims (attacks, defends, only-defender, pins, controls-square, castles,
 * can-capture, sharp) default to 'after'.
 *
 * Squares are lowercase algebraic ('f7'), pieces chess.js letters
 * ('p','n','b','r','q','k'), moves SAN as chess.js writes them (a trailing
 * '+'/'#' is ignored when comparing).
 */
import type { Packet } from './packet'

export const NOTE_SCHEMA_VERSION = 1

/** The closed list of claim kinds (M3 brief). Nothing else may appear. */
export const CLAIM_KINDS = [
  'attacks',
  'defends',
  'only-defender',
  'pins',
  'develops',
  'controls-square',
  'castles',
  'opens-file',
  'pawn-break',
  'can-capture',
  'threatens-capture',
  'material-after-line',
  'eval-band',
  'frequency-band',
  'idea',
  'sharp',
] as const
export type ClaimKind = (typeof CLAIM_KINDS)[number]

/** Evaluation bands (cp thresholds in validate.ts EVAL_BAND_RULES, recorded in D45). */
export const EVAL_BANDS = ['equal', 'slightly-better', 'clearly-better', 'big-advantage'] as const
export type EvalBand = (typeof EVAL_BANDS)[number]

/** Explorer frequency bands (share rules in validate.ts FREQUENCY_BAND_RULES, recorded in D45). */
export const FREQUENCY_BANDS = ['most-popular', 'common', 'occasional', 'rare'] as const
export type FrequencyBand = (typeof FREQUENCY_BANDS)[number]

export const NOTE_STATUSES = ['draft', 'validated', 'rejected'] as const
export type NoteStatus = (typeof NOTE_STATUSES)[number]

export type Piece = 'p' | 'n' | 'b' | 'r' | 'q' | 'k'
export type Sq = string
export type Side = 'white' | 'black'
export type At = 'before' | 'after' | number

export interface PieceOn {
  piece: Piece
  square: Sq
}

export type Claim =
  /** The `piece` on `from` attacks `target` (empty or holding an opponent piece). */
  | { kind: 'attacks'; piece: Piece; from: Sq; target: Sq; targetPiece?: Piece; at?: At }
  /** The `piece` on `from` defends the own piece on `target`. */
  | { kind: 'defends'; piece: Piece; from: Sq; target: Sq; targetPiece?: Piece; at?: At }
  /** The `piece` on `from` is the only defender of the piece on `target`. */
  | { kind: 'only-defender'; piece: Piece; from: Sq; target: Sq; targetPiece?: Piece; at?: At }
  /** `pinner` pins `pinned` to `behind` (absolute or relative pin, T-305 rule). */
  | { kind: 'pins'; pinner: PieceOn; pinned: PieceOn; behind: PieceOn; at?: At }
  /** `san` develops the knight/bishop `piece` from its starting square to `square`. */
  | { kind: 'develops'; piece: 'n' | 'b'; square: Sq; san: string; at?: At }
  /** `side` attacks `square`; with `piece`+`from`, that piece is one of the controllers. */
  | { kind: 'controls-square'; side: Side; square: Sq; piece?: Piece; from?: Sq; at?: At }
  /** `side` has castled on `wing` (board shape); `san`, if given, is that castling move. */
  | { kind: 'castles'; side: Side; wing: 'kingside' | 'queenside'; san?: string; at?: At }
  /** `san` makes `file` open, or half-open for `side`, when it was not before. */
  | { kind: 'opens-file'; side: Side; file: string; san: string; status: 'open' | 'half-open'; at?: At }
  /** `san` is a pawn break for `side` hitting the opponent pawns on `targets`. */
  | { kind: 'pawn-break'; side: Side; san: string; targets: Sq[]; at?: At }
  /** The `piece` on `from` can capture the `captured` piece on `target` (pin-aware). */
  | { kind: 'can-capture'; piece: Piece; from: Sq; target: Sq; captured: Piece; at?: At }
  /** After `san` (moving `piece`), that piece newly threatens to take `targetPiece` on `target`. */
  | { kind: 'threatens-capture'; san: string; piece: Piece; target: Sq; targetPiece: Piece; at?: At }
  /**
   * Playing `line` (starts with `move`, a prefix of the section's recorded
   * line) changes material by `delta` pawns for the side of `move`, and the
   * change still holds at the end of the full recorded line.
   */
  | { kind: 'material-after-line'; move: string; line: string[]; delta: number }
  /** The position after `move` (default: the section's move) is in `band` for `side` (no side for 'equal'). */
  | { kind: 'eval-band'; band: EvalBand; side?: Side; move?: string }
  /** `move` is in frequency `band` at the note's position (explorer snapshot). */
  | { kind: 'frequency-band'; move: string; band: FrequencyBand }
  /** A sourced idea attached to this position (packet.ideas). */
  | { kind: 'idea'; ideaId: string }
  /** The position is sharp (T-305 detector, D45 thresholds). */
  | { kind: 'sharp'; at?: 'before' | 'after' }

export interface Sentence {
  text: string
  /** At least one. */
  claims: Claim[]
}

export interface Consequence {
  /** SAN of an alternative to the note's move; must have a packet.alternatives entry. */
  move: string
  sentences: Sentence[]
}

export interface NoteRecord {
  schemaVersion: typeof NOTE_SCHEMA_VERSION
  /** First four FEN fields of the position before the move (= packet.positionKey). */
  positionKey: string
  /** SAN of the move the note is about (= packet.move.san). */
  move: string
  why: Sentence[]
  idea: Sentence[]
  watchFor: Sentence[]
  ifDeviates: Consequence[]
  commonMistakes: Consequence[]
  /** Footnote only (source ids of attached ideas / line notes). */
  sourceIds: string[]
  generator: { model: string; date: string }
  /** The stored fact packet, including engine version and analysis budget. */
  packet: Packet
  /** sha256 of the canonical packet (hash.ts packetHash). */
  packetHash: string
  /** sha256 of the canonical user-visible content (hash.ts contentHash of noteContent). */
  contentHash: string
  status: NoteStatus
}

/** `data/coach/<opening>.json`. */
export interface NotesFile {
  schemaVersion: typeof NOTE_SCHEMA_VERSION
  opening: string
  notes: NoteRecord[]
}

/** The user-visible content covered by contentHash. */
export function noteContent(n: NoteRecord): Pick<NoteRecord, 'positionKey' | 'move' | 'why' | 'idea' | 'watchFor' | 'ifDeviates' | 'commonMistakes' | 'sourceIds'> {
  return {
    positionKey: n.positionKey,
    move: n.move,
    why: n.why,
    idea: n.idea,
    watchFor: n.watchFor,
    ifDeviates: n.ifDeviates,
    commonMistakes: n.commonMistakes,
    sourceIds: n.sourceIds,
  }
}

// ---- executable schema -------------------------------------------------------------

const PIECES = ['p', 'n', 'b', 'r', 'q', 'k']
const SQUARE_RE = /^[a-h][1-8]$/
const HASH_RE = /^[0-9a-f]{64}$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

type Errs = string[]
type Obj = Record<string, unknown>

function isObj(x: unknown): x is Obj {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return false
  const p = Object.getPrototypeOf(x)
  return p === Object.prototype || p === null
}
const isStr = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0

function keysOnly(o: Obj, allowed: readonly string[], path: string, errs: Errs): void {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) errs.push(`${path}: unknown field "${k}"`)
}
function need(o: Obj, key: string, path: string, errs: Errs): boolean {
  if (!Object.prototype.hasOwnProperty.call(o, key) || o[key] === undefined) {
    errs.push(`${path}: missing field "${key}"`)
    return false
  }
  return true
}

const check = {
  square(v: unknown, p: string, e: Errs) {
    if (typeof v !== 'string' || !SQUARE_RE.test(v)) e.push(`${p}: not a square`)
  },
  piece(v: unknown, p: string, e: Errs) {
    if (typeof v !== 'string' || !PIECES.includes(v)) e.push(`${p}: not a piece letter (p n b r q k)`)
  },
  side(v: unknown, p: string, e: Errs) {
    if (v !== 'white' && v !== 'black') e.push(`${p}: side must be "white" or "black"`)
  },
  san(v: unknown, p: string, e: Errs) {
    if (!isStr(v) || /\s/.test(v)) e.push(`${p}: not a SAN move`)
  },
  at(v: unknown, p: string, e: Errs) {
    if (v === 'before' || v === 'after') return
    if (typeof v === 'number' && Number.isInteger(v) && v >= 1) return
    e.push(`${p}: at must be "before", "after" or a ply number >= 1`)
  },
  oneOf(v: unknown, list: readonly string[], p: string, e: Errs) {
    if (typeof v !== 'string' || !list.includes(v)) e.push(`${p}: must be one of ${list.join(', ')}`)
  },
  pieceOn(v: unknown, p: string, e: Errs) {
    if (!isObj(v)) {
      e.push(`${p}: must be {piece, square}`)
      return
    }
    keysOnly(v, ['piece', 'square'], p, e)
    if (need(v, 'piece', p, e)) check.piece(v.piece, `${p}.piece`, e)
    if (need(v, 'square', p, e)) check.square(v.square, `${p}.square`, e)
  },
}

type FieldCheck = (v: unknown, p: string, e: Errs) => void
const req = (f: FieldCheck) => ({ f, optional: false })
const opt = (f: FieldCheck) => ({ f, optional: true })

const CLAIM_FIELDS: Record<ClaimKind, Record<string, { f: FieldCheck; optional: boolean }>> = {
  attacks: { piece: req(check.piece), from: req(check.square), target: req(check.square), targetPiece: opt(check.piece), at: opt(check.at) },
  defends: { piece: req(check.piece), from: req(check.square), target: req(check.square), targetPiece: opt(check.piece), at: opt(check.at) },
  'only-defender': { piece: req(check.piece), from: req(check.square), target: req(check.square), targetPiece: opt(check.piece), at: opt(check.at) },
  pins: { pinner: req(check.pieceOn), pinned: req(check.pieceOn), behind: req(check.pieceOn), at: opt(check.at) },
  develops: {
    piece: req((v, p, e) => check.oneOf(v, ['n', 'b'], p, e)),
    square: req(check.square),
    san: req(check.san),
    at: opt(check.at),
  },
  'controls-square': { side: req(check.side), square: req(check.square), piece: opt(check.piece), from: opt(check.square), at: opt(check.at) },
  castles: { side: req(check.side), wing: req((v, p, e) => check.oneOf(v, ['kingside', 'queenside'], p, e)), san: opt(check.san), at: opt(check.at) },
  'opens-file': {
    side: req(check.side),
    file: req((v, p, e) => {
      if (typeof v !== 'string' || !/^[a-h]$/.test(v)) e.push(`${p}: not a file letter`)
    }),
    san: req(check.san),
    status: req((v, p, e) => check.oneOf(v, ['open', 'half-open'], p, e)),
    at: opt(check.at),
  },
  'pawn-break': {
    side: req(check.side),
    san: req(check.san),
    targets: req((v, p, e) => {
      if (!Array.isArray(v) || v.length === 0) e.push(`${p}: must be a non-empty list of squares`)
      else v.forEach((s, i) => check.square(s, `${p}[${i}]`, e))
    }),
    at: opt(check.at),
  },
  'can-capture': { piece: req(check.piece), from: req(check.square), target: req(check.square), captured: req(check.piece), at: opt(check.at) },
  'threatens-capture': { san: req(check.san), piece: req(check.piece), target: req(check.square), targetPiece: req(check.piece), at: opt(check.at) },
  'material-after-line': {
    move: req(check.san),
    line: req((v, p, e) => {
      if (!Array.isArray(v) || v.length === 0) e.push(`${p}: must be a non-empty list of SAN moves`)
      else v.forEach((s, i) => check.san(s, `${p}[${i}]`, e))
    }),
    delta: req((v, p, e) => {
      if (typeof v !== 'number' || !Number.isInteger(v)) e.push(`${p}: must be an integer number of pawns`)
    }),
  },
  'eval-band': { band: req((v, p, e) => check.oneOf(v, EVAL_BANDS, p, e)), side: opt(check.side), move: opt(check.san) },
  'frequency-band': { move: req(check.san), band: req((v, p, e) => check.oneOf(v, FREQUENCY_BANDS, p, e)) },
  idea: { ideaId: req((v, p, e) => (isStr(v) ? undefined : e.push(`${p}: must be a non-empty string`))) },
  sharp: { at: opt((v, p, e) => check.oneOf(v, ['before', 'after'], p, e)) },
}

export function isClaimKind(k: unknown): k is ClaimKind {
  return typeof k === 'string' && (CLAIM_KINDS as readonly string[]).includes(k)
}

export function claimSchemaErrors(c: unknown, path: string): string[] {
  const e: Errs = []
  if (!isObj(c)) return [`${path}: claim must be an object`]
  if (!isClaimKind(c.kind)) return [`${path}: unknown claim kind ${JSON.stringify(c.kind)}`]
  const fields = CLAIM_FIELDS[c.kind]
  keysOnly(c, ['kind', ...Object.keys(fields)], path, e)
  for (const [k, spec] of Object.entries(fields)) {
    if (c[k] === undefined) {
      if (!spec.optional) e.push(`${path}: missing field "${k}"`)
      continue
    }
    spec.f(c[k], `${path}.${k}`, e)
  }
  if (c.kind === 'controls-square' && (c.piece === undefined) !== (c.from === undefined)) e.push(`${path}: piece and from go together`)
  return e
}

function sentenceErrors(s: unknown, path: string, e: Errs): void {
  if (!isObj(s)) {
    e.push(`${path}: sentence must be {text, claims}`)
    return
  }
  keysOnly(s, ['text', 'claims'], path, e)
  if (need(s, 'text', path, e) && !isStr(s.text)) e.push(`${path}.text: must be non-empty text`)
  if (need(s, 'claims', path, e)) {
    if (!Array.isArray(s.claims)) e.push(`${path}.claims: must be a list`)
    else if (s.claims.length === 0) e.push(`${path}: a sentence needs at least one claim`)
    else s.claims.forEach((c, i) => e.push(...claimSchemaErrors(c, `${path}.claims[${i}]`)))
  }
}

function sentencesErrors(v: unknown, path: string, e: Errs, minOne: boolean): void {
  if (!Array.isArray(v)) {
    e.push(`${path}: must be a list of sentences`)
    return
  }
  if (minOne && v.length === 0) e.push(`${path}: needs at least one sentence`)
  v.forEach((s, i) => sentenceErrors(s, `${path}[${i}]`, e))
}

function consequencesErrors(v: unknown, path: string, e: Errs): void {
  if (!Array.isArray(v)) {
    e.push(`${path}: must be a list of {move, sentences}`)
    return
  }
  v.forEach((c, i) => {
    const p = `${path}[${i}]`
    if (!isObj(c)) {
      e.push(`${p}: must be {move, sentences}`)
      return
    }
    keysOnly(c, ['move', 'sentences'], p, e)
    if (need(c, 'move', p, e)) check.san(c.move, `${p}.move`, e)
    if (need(c, 'sentences', p, e)) sentencesErrors(c.sentences, `${p}.sentences`, e, true)
  })
}

const NOTE_FIELDS = [
  'schemaVersion',
  'positionKey',
  'move',
  'why',
  'idea',
  'watchFor',
  'ifDeviates',
  'commonMistakes',
  'sourceIds',
  'generator',
  'packet',
  'packetHash',
  'contentHash',
  'status',
] as const

/** Every schema problem of `x` as a note record (empty when it is a valid NoteRecord shape). */
export function noteSchemaErrors(x: unknown, path = 'note'): string[] {
  const e: Errs = []
  if (!isObj(x)) return [`${path}: must be an object`]
  keysOnly(x, NOTE_FIELDS, path, e)
  for (const k of NOTE_FIELDS) need(x, k, path, e)
  if (x.schemaVersion !== undefined && x.schemaVersion !== NOTE_SCHEMA_VERSION) e.push(`${path}.schemaVersion: must be ${NOTE_SCHEMA_VERSION}`)
  if (x.positionKey !== undefined && !isStr(x.positionKey)) e.push(`${path}.positionKey: must be non-empty text`)
  if (x.move !== undefined) check.san(x.move, `${path}.move`, e)
  if (x.why !== undefined) sentencesErrors(x.why, `${path}.why`, e, true)
  if (x.idea !== undefined) sentencesErrors(x.idea, `${path}.idea`, e, false)
  if (x.watchFor !== undefined) sentencesErrors(x.watchFor, `${path}.watchFor`, e, false)
  if (x.ifDeviates !== undefined) consequencesErrors(x.ifDeviates, `${path}.ifDeviates`, e)
  if (x.commonMistakes !== undefined) consequencesErrors(x.commonMistakes, `${path}.commonMistakes`, e)
  if (x.sourceIds !== undefined && (!Array.isArray(x.sourceIds) || x.sourceIds.some((s) => !isStr(s)))) e.push(`${path}.sourceIds: must be a list of non-empty strings`)
  if (x.generator !== undefined) {
    const g = x.generator
    if (!isObj(g)) e.push(`${path}.generator: must be {model, date}`)
    else {
      keysOnly(g, ['model', 'date'], `${path}.generator`, e)
      if (need(g, 'model', `${path}.generator`, e) && !isStr(g.model)) e.push(`${path}.generator.model: must be non-empty text`)
      if (need(g, 'date', `${path}.generator`, e) && (typeof g.date !== 'string' || !DATE_RE.test(g.date))) e.push(`${path}.generator.date: must be YYYY-MM-DD`)
    }
  }
  if (x.packet !== undefined) {
    const p = x.packet
    if (!isObj(p) || !isObj(p.move) || typeof p.positionKey !== 'string' || typeof (p.move as Obj).san !== 'string') e.push(`${path}.packet: must be a fact packet (packet.ts)`)
    else {
      if (x.positionKey !== undefined && p.positionKey !== x.positionKey) e.push(`${path}.packet: positionKey differs from the note's`)
      if (x.move !== undefined && (p.move as Obj).san !== x.move) e.push(`${path}.packet: move differs from the note's`)
    }
  }
  for (const k of ['packetHash', 'contentHash'] as const) {
    if (x[k] !== undefined && (typeof x[k] !== 'string' || !HASH_RE.test(x[k] as string))) e.push(`${path}.${k}: must be a sha256 hex digest`)
  }
  if (x.status !== undefined) check.oneOf(x.status, NOTE_STATUSES, `${path}.status`, e)
  return e
}

/** `x` as a NoteRecord; throws listing every schema problem. */
export function parseNote(x: unknown): NoteRecord {
  const e = noteSchemaErrors(x)
  if (e.length > 0) throw new Error(`invalid note:\n${e.join('\n')}`)
  return x as NoteRecord
}

/** Every schema problem of a notes file. */
export function notesFileSchemaErrors(x: unknown): string[] {
  if (!isObj(x)) return ['file: must be an object']
  const e: Errs = []
  keysOnly(x, ['schemaVersion', 'opening', 'notes'], 'file', e)
  if (x.schemaVersion !== NOTE_SCHEMA_VERSION) e.push(`file.schemaVersion: must be ${NOTE_SCHEMA_VERSION}`)
  if (!isStr(x.opening)) e.push('file.opening: must be non-empty text')
  if (!Array.isArray(x.notes)) e.push('file.notes: must be a list')
  else x.notes.forEach((n, i) => e.push(...noteSchemaErrors(n, `file.notes[${i}]`)))
  return e
}
