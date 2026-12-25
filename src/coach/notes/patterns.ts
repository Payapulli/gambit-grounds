/**
 * Text side of the D45 binding rule (T-307): a CLOSED SET OF SENTENCE
 * PATTERNS (lead decision "D45 validator design", 2026-12-25). It replaces the
 * free-prose reader of the first three attempts, which kept leaking
 * ("Black plays Bc4." passed; a popularity claim vouched for a whole sentence).
 *
 * A Sentence's text is one or more CLAUSES joined by a fixed connective, and
 * ends with a single full stop:
 *   connectives between clauses: CONNECTIVES ("; ", ", and ", ", while ")
 *   optional clause prefixes:    PREFIXES ("Meanwhile, ", "Also, ", "Later, ")
 * Each clause (after its prefix) must match, as a WHOLE, a pattern of
 * PATTERNS. A pattern belongs to exactly ONE claim kind and has fixed words
 * and typed argument slots. Anything else (an extra word, a missing word, a
 * pronoun, negation, a digit, a capital square, another connective such as
 * ", so") matches no pattern and the sentence is rejected. There is no
 * free-prose fallback.
 *
 * This file only READS the text: it returns, per clause, every pattern that
 * matches together with the arguments it extracted. ./validate.ts binds each
 * clause to the claim at the same index of the Sentence (clauses and claims
 * correspond 1:1, in order) and requires the extracted arguments to EQUAL the
 * claim's arguments, then verifies the claim on the board / engine / explorer
 * data. A claim never licenses words outside its own clause, so popularity and
 * evaluation words exist only inside their own pattern, bound to the one move
 * or position that pattern names.
 *
 * Slots ({type:name} in a template):
 *   san    a SAN move as chess.js writes it (Bc4, exd5, O-O, e8=Q; '+'/'#' allowed)
 *   sans   one or more SAN moves separated by single spaces
 *   sq     a square (f7)
 *   sqs    a square, or two squares joined by " and "
 *   piece  king | queen | rook | bishop | knight | pawn
 *   ref    a piece: "the <piece> on <sq>", or "the king" / "the queen" (no square)
 *   target a square, or "the <piece> on <sq>"
 *   side   White | Black (capitalised)
 *   file   a file letter, written "<file>-file" by the template
 *   wing   kingside | queenside
 *   eband  slightly better | clearly better
 * The first letter of a template's first fixed word and of "the"/"only" may
 * be upper or lower case; everything else is case-sensitive.
 */
import type { ClaimKind, EvalBand, FrequencyBand, Piece, Side } from './schema'

// ---- the pattern table ------------------------------------------------------------------

export interface PatternFixed {
  /** eval-band / frequency-band: the band the fixed words state. */
  band?: EvalBand | FrequencyBand
  /** opens-file: the file status the fixed words state. */
  status?: 'open' | 'half-open'
  /** material-after-line: the material amount in pawns the fixed words state (0 = level). */
  amount?: number
  /** idea: on-plan or off-plan move. */
  plan?: 'on' | 'off'
  /** sharp: which position the fixed words name. */
  at?: 'before' | 'after'
}

export interface Pattern {
  id: string
  kind: ClaimKind
  template: string
  fixed?: PatternFixed
}

/**
 * The closed pattern table: 2-4 phrasings per claim kind, 16 kinds. Adding a
 * phrasing is a reviewed code change (D45), never a runtime decision.
 */
export const PATTERNS: readonly Pattern[] = [
  // attacks(piece, from, target, targetPiece?)
  { id: 'attacks.ref', kind: 'attacks', template: '{ref:subj} attacks {target:target}' },
  { id: 'attacks.hits', kind: 'attacks', template: '{san:san} hits {target:target}' },
  { id: 'attacks.aims', kind: 'attacks', template: '{san:san} aims at {target:target}' },
  // defends(piece, from, target, targetPiece?)
  { id: 'defends.ref', kind: 'defends', template: '{ref:subj} defends {target:target}' },
  { id: 'defends.guards', kind: 'defends', template: '{ref:subj} guards {target:target}' },
  { id: 'defends.san', kind: 'defends', template: '{san:san} defends {target:target}' },
  // only-defender(piece, from, target, targetPiece?)
  { id: 'only-defender.noun', kind: 'only-defender', template: '{ref:subj} is the only defender of {target:target}' },
  { id: 'only-defender.only', kind: 'only-defender', template: 'only {ref:subj} defends {target:target}' },
  { id: 'only-defender.passive', kind: 'only-defender', template: '{target:target} is defended only by {ref:subj}' },
  // pins(pinner, pinned, behind)
  { id: 'pins.ref', kind: 'pins', template: '{ref:pinner} pins {ref:pinned} to {ref:behind}' },
  { id: 'pins.san', kind: 'pins', template: '{san:san} pins {ref:pinned} to {ref:behind}' },
  { id: 'pins.passive', kind: 'pins', template: '{ref:pinned} is pinned to {ref:behind} by {san:san}' },
  // develops(piece, square, san)
  { id: 'develops.san', kind: 'develops', template: '{san:san} develops the {piece:piece}' },
  { id: 'develops.plays', kind: 'develops', template: '{side:side} plays {san:san}, developing the {piece:piece}' },
  { id: 'develops.with', kind: 'develops', template: '{side:side} develops the {piece:piece} with {san:san}' },
  // controls-square(side, square, piece?, from?)
  { id: 'controls-square.side', kind: 'controls-square', template: '{side:side} controls {sq:square}' },
  { id: 'controls-square.ref', kind: 'controls-square', template: '{ref:subj} controls {sq:square}' },
  { id: 'controls-square.covers', kind: 'controls-square', template: '{ref:subj} covers {sq:square}' },
  // castles(side, wing, san?)
  { id: 'castles.side', kind: 'castles', template: '{side:side} castles {wing:wing}' },
  { id: 'castles.plays', kind: 'castles', template: '{side:side} plays {san:san}, castling {wing:wing}' },
  // opens-file(side, file, san, status)
  { id: 'opens-file.open', kind: 'opens-file', template: '{san:san} opens the {file:file}-file', fixed: { status: 'open' } },
  { id: 'opens-file.half', kind: 'opens-file', template: '{san:san} gives {side:side} the half-open {file:file}-file', fixed: { status: 'half-open' } },
  // pawn-break(side, san, targets)
  { id: 'pawn-break.san', kind: 'pawn-break', template: '{san:san} is a pawn break against {sqs:targets}' },
  { id: 'pawn-break.side', kind: 'pawn-break', template: '{side:side} can break with {san:san} against {sqs:targets}' },
  // can-capture(piece, from, target, captured)
  { id: 'can-capture.take', kind: 'can-capture', template: '{ref:subj} can take {ref:victim}' },
  { id: 'can-capture.capture', kind: 'can-capture', template: '{ref:subj} can capture {ref:victim}' },
  // threatens-capture(san, piece, target, targetPiece)
  { id: 'threatens-capture.take', kind: 'threatens-capture', template: '{san:san} threatens to take {ref:victim}' },
  { id: 'threatens-capture.short', kind: 'threatens-capture', template: '{san:san} threatens {ref:victim}' },
  // material-after-line(move, line, delta): the text names the END of the claim's line
  { id: 'material.level', kind: 'material-after-line', template: 'after {sans:line}, material is level', fixed: { amount: 0 } },
  { id: 'material.pawn', kind: 'material-after-line', template: 'after {sans:line}, {side:side} is a pawn up', fixed: { amount: 1 } },
  { id: 'material.pawns', kind: 'material-after-line', template: 'after {sans:line}, {side:side} is two pawns up', fixed: { amount: 2 } },
  { id: 'material.piece', kind: 'material-after-line', template: 'after {sans:line}, {side:side} is a piece up', fixed: { amount: 3 } },
  // eval-band(band, side?, move?)
  { id: 'eval.equal', kind: 'eval-band', template: 'after {san:move}, the position is equal', fixed: { band: 'equal' } },
  { id: 'eval.equal-late', kind: 'eval-band', template: 'the position is equal after {san:move}', fixed: { band: 'equal' } },
  { id: 'eval.side', kind: 'eval-band', template: 'after {san:move}, {side:side} is {eband:band}' },
  { id: 'eval.side-late', kind: 'eval-band', template: '{side:side} is {eband:band} after {san:move}' },
  { id: 'eval.big', kind: 'eval-band', template: 'after {san:move}, {side:side} has a big advantage', fixed: { band: 'big-advantage' } },
  // frequency-band(move, band)
  { id: 'frequency.most', kind: 'frequency-band', template: '{san:move} is the most popular move here', fixed: { band: 'most-popular' } },
  { id: 'frequency.common', kind: 'frequency-band', template: '{san:move} is a common move here', fixed: { band: 'common' } },
  { id: 'frequency.occasional', kind: 'frequency-band', template: '{san:move} is an occasional choice here', fixed: { band: 'occasional' } },
  { id: 'frequency.rare', kind: 'frequency-band', template: '{san:move} is rarely played here', fixed: { band: 'rare' } },
  { id: 'frequency.plays-most', kind: 'frequency-band', template: '{side:side} most often plays {san:move} here', fixed: { band: 'most-popular' } },
  { id: 'frequency.plays-rare', kind: 'frequency-band', template: '{side:side} rarely plays {san:move} here', fixed: { band: 'rare' } },
  // idea(ideaId): a move of the idea's own onPlan / offPlan list, and the idea's side
  { id: 'idea.plan', kind: 'idea', template: 'a typical plan for {side:side} is {san:move}', fixed: { plan: 'on' } },
  { id: 'idea.plan-late', kind: 'idea', template: '{san:move} is a typical plan for {side:side}', fixed: { plan: 'on' } },
  { id: 'idea.off', kind: 'idea', template: '{san:move} is off the usual plan for {side:side}', fixed: { plan: 'off' } },
  // sharp(at?)
  { id: 'sharp.this', kind: 'sharp', template: 'this is a sharp position', fixed: { at: 'after' } },
  { id: 'sharp.after', kind: 'sharp', template: 'after {san:move}, the position is sharp', fixed: { at: 'after' } },
  { id: 'sharp.before', kind: 'sharp', template: 'before {san:move}, the position is sharp', fixed: { at: 'before' } },
]

/** Clause connectives (exact strings, between two clauses). ", so" is deliberately absent: no verifier checks a cause. */
export const CONNECTIVES: readonly string[] = ['; ', ', and ', ', while ']

/** Optional clause prefixes. "Later, " is allowed only on a claim about a later move of the line (validate.ts). */
export const PREFIXES: readonly string[] = ['Meanwhile, ', 'Also, ', 'Later, ']

// ---- compiled patterns ------------------------------------------------------------------

export interface Ref {
  piece: Piece
  /** null for "the king" / "the queen" written without a square. */
  square: string | null
}

export interface Target {
  square: string
  /** null when the text names only the square. */
  piece: Piece | null
}

export type ArgValue = string | string[] | Ref | Target

export interface PatternArgs {
  san?: string
  move?: string
  line?: string[]
  square?: string
  targets?: string[]
  piece?: Piece
  side?: Side
  file?: string
  wing?: 'kingside' | 'queenside'
  band?: EvalBand
  subj?: Ref
  pinner?: Ref
  pinned?: Ref
  behind?: Ref
  victim?: Ref
  target?: Target
}

export interface Reading {
  pattern: Pattern
  args: PatternArgs
}

const SAN = String.raw`(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][1-8](?:=[QRBN])?)[+#]?`
const SQ = '[a-h][1-8]'
const PIECE = 'king|queen|rook|bishop|knight|pawn'
const PIECE_LETTER: Record<string, Piece> = { king: 'k', queen: 'q', rook: 'r', bishop: 'b', knight: 'n', pawn: 'p' }

type SlotType = 'san' | 'sans' | 'sq' | 'sqs' | 'piece' | 'ref' | 'target' | 'side' | 'file' | 'wing' | 'eband'

interface Compiled {
  pattern: Pattern
  re: RegExp
  slots: Array<{ type: SlotType; name: string }>
}

function fragment(type: SlotType, name: string): string {
  switch (type) {
    case 'san':
      return `(?<${name}>${SAN})`
    case 'sans':
      return `(?<${name}>${SAN}(?: ${SAN})*)`
    case 'sq':
      return `(?<${name}>${SQ})`
    case 'sqs':
      return `(?<${name}>${SQ}(?: and ${SQ})?)`
    case 'piece':
      return `(?<${name}>${PIECE})`
    case 'ref':
      return `[Tt]he (?:(?<${name}_p>${PIECE}) on (?<${name}_s>${SQ})|(?<${name}_u>king|queen))`
    case 'target':
      return `(?:[Tt]he (?<${name}_p>${PIECE}) on (?<${name}_s>${SQ})|(?<${name}_q>${SQ}))`
    case 'side':
      return `(?<${name}>White|Black)`
    case 'file':
      return `(?<${name}>[a-h])`
    case 'wing':
      return `(?<${name}>kingside|queenside)`
    case 'eband':
      return `(?<${name}>slightly better|clearly better)`
  }
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function compile(p: Pattern): Compiled {
  const slots: Compiled['slots'] = []
  let src = ''
  let last = 0
  const re = /\{(\w+):(\w+)\}/g
  for (const m of p.template.matchAll(re)) {
    src += escapeRe(p.template.slice(last, m.index))
    slots.push({ type: m[1] as SlotType, name: m[2] })
    src += fragment(m[1] as SlotType, m[2])
    last = m.index! + m[0].length
  }
  src += escapeRe(p.template.slice(last))
  // The first fixed word of a clause may start with a capital letter.
  if (/^[a-z]/.test(p.template)) src = `[${p.template[0]}${p.template[0].toUpperCase()}]${src.slice(1)}`
  return { pattern: p, re: new RegExp(`^${src}$`), slots }
}

const COMPILED: readonly Compiled[] = PATTERNS.map(compile)

function extract(c: Compiled, g: Record<string, string | undefined>): PatternArgs {
  const a: Record<string, ArgValue> = {}
  for (const { type, name } of c.slots) {
    switch (type) {
      case 'ref': {
        const unsq = g[`${name}_u`]
        a[name] = unsq ? { piece: PIECE_LETTER[unsq], square: null } : { piece: PIECE_LETTER[g[`${name}_p`]!], square: g[`${name}_s`]! }
        break
      }
      case 'target': {
        const sq = g[`${name}_q`]
        a[name] = sq ? { square: sq, piece: null } : { square: g[`${name}_s`]!, piece: PIECE_LETTER[g[`${name}_p`]!] }
        break
      }
      case 'piece':
        a[name] = PIECE_LETTER[g[name]!]
        break
      case 'side':
        a[name] = g[name]!.toLowerCase()
        break
      case 'sans':
        a[name] = g[name]!.split(' ')
        break
      case 'sqs':
        a[name] = g[name]!.split(' and ')
        break
      case 'eband':
        a[name] = g[name] === 'slightly better' ? 'slightly-better' : 'clearly-better'
        break
      default:
        a[name] = g[name]!
    }
  }
  const out = a as PatternArgs
  if (c.pattern.fixed?.band && c.pattern.kind === 'eval-band') out.band = c.pattern.fixed.band as EvalBand
  return out
}

/** Every pattern the clause matches as a whole, with its extracted arguments. */
export function readClause(clause: string): Reading[] {
  const out: Reading[] = []
  for (const c of COMPILED) {
    const m = c.re.exec(clause)
    if (m) out.push({ pattern: c.pattern, args: extract(c, (m.groups ?? {}) as Record<string, string | undefined>) })
  }
  return out
}

// ---- sentences ------------------------------------------------------------------------

export interface ClauseReading {
  /** The clause text without its prefix. */
  text: string
  /** The prefix ("Later, " etc.) or null. */
  prefix: string | null
  /** Every matching pattern (empty = the clause matches no pattern). */
  readings: Reading[]
}

export interface SentenceReading {
  clauses: ClauseReading[]
  /** Structural errors (no final full stop, empty clause, ...). */
  errors: string[]
}

const PREFIX_RE = new RegExp(`^(${PREFIXES.map((p) => escapeRe(p)).join('|')})`)
const CONNECTIVE_RE = new RegExp(CONNECTIVES.map((c) => escapeRe(c)).join('|'))

/**
 * Splits a sentence into clauses at the fixed connectives and reads each
 * clause against the pattern table. The text must end with exactly one full
 * stop and contain no other one.
 */
export function readSentence(text: string): SentenceReading {
  const errors: string[] = []
  if (!text.endsWith('.')) errors.push('the sentence must end with a full stop')
  const body = text.endsWith('.') ? text.slice(0, -1) : text
  if (body.includes('.')) errors.push('one sentence per Sentence: a full stop may only end the text')
  const clauses: ClauseReading[] = []
  for (const raw of body.split(CONNECTIVE_RE)) {
    if (raw.trim() === '') {
      errors.push('empty clause between connectives')
      continue
    }
    const pm = PREFIX_RE.exec(raw)
    const prefix = pm ? pm[1] : null
    const rest = pm ? raw.slice(pm[1].length) : raw
    clauses.push({ text: rest, prefix, readings: readClause(rest) })
  }
  return { clauses, errors }
}
