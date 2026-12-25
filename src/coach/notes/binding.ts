/**
 * Text side of the D45 hard binding rule (T-307): pulls the squares, piece
 * names, files, side words and SAN moves out of a sentence, and finds every
 * verb the validator can bind (relational words such as "attacks", plus the
 * move verbs "develops" / "castles") with the things named as its SUBJECT and
 * its TARGET. ./validate.ts then requires each named thing to be an argument
 * of a claim of the same sentence, and each verb to bind to a claim of the
 * matching kind whose roles are exactly the ones named.
 *
 * FAIL CLOSED (review of attempt 1): anything this reader cannot read
 * unambiguously is reported as an error so the sentence is rejected and the
 * writer rephrases. Over-rejection is accepted; nothing unknown passes.
 *
 * CLOSED VOCABULARY (review of attempt 2): every word token must be on an
 * explicit allowlist; any other word is an error naming it. The allowlist is
 * ALLOWED_WORDS = the bindable verb forms (VERBS) + the structural words the
 * parser reads (forms of "be" except get/gets/got, CLAUSE_WORDS, on/at/from,
 * to/against/onto, with, by, ONLY_WORDS) + FUNCTION_WORDS (a, an, the, of,
 * to, on, at, from, in, into, for, with, by, against, onto) + NEUTRAL_WORDS
 * (move, square, piece, here, now, also, again, later, play, plays, played,
 * game, can). Words that can state an evaluation, frequency, plan or material
 * balance are never in ALLOWED_WORDS; they live in CLAIM_WORDS and are allowed
 * only when the sentence carries the claim that verifies them (e.g. "rare"
 * needs a frequency-band claim with band rare). CLAIM_WORDS is the extension
 * point for T-308's wording lists. The block-lists below still run first so
 * their messages are specific, but the allowlist is the gate.
 * A clause without a bindable verb that names both a bare side word and a
 * piece is rejected (nothing can be predicated of a side without a verb), and
 * a conjunct copy of a verb needs a named chess thing (a bare side word is
 * never a copied target).
 * Sentence-wide errors:
 * - any character that is not part of a word, a chess token or a clause
 *   break (digits outside move numbers, "F6", "bc4", "f6x", quotes, ...);
 * - hyphenated words hiding a piece or a file letter ("e-pawn", "king-side");
 * - negation (not, no, never, -n't, without, ...): the closed claim list has
 *   no negated claim, so a negated sentence cannot be bound;
 * - tactical words with no claim kind (hangs, forks, trades, pressure, ...);
 * - "only" / "sole" / "alone" outside a clause whose verb is a defend word
 *   (there it marks an only-defender claim);
 * - any word not in ALLOWED_WORDS and not licensed by a claim (CLAIM_WORDS).
 * Clause errors (a clause with a bindable verb):
 * - more than one bindable verb;
 * - a pronoun (it, they, this, that, ...), a plural piece or a quantifier
 *   (both, all, two, ...) anywhere in the clause.
 *
 * Tokens (parsed first, before any word):
 * - SAN move: piece moves (Bc4, Nxe5, Qh5+), pawn captures (exd5), promotions
 *   (e8=Q), castling (O-O, O-O-O); an attached move number (3.Bc4, 3...Nf6)
 *   is stripped. Check/mate signs are dropped.
 * - bare square (e4, f7, "f7-square"): a square, or a pawn move written as its square.
 * - file: "f-file".
 * - piece name: king, queen, rook, bishop, knight, pawn (any case; plural and
 *   possessive marked).
 * - side word: white, black, you/your, opponent/their (resolved by the
 *   validator: "you" is the side that plays the section's move).
 * Phrases: a piece directly next to a square, or "piece on/at/from square",
 * is a PIECE-ON-SQUARE pair (the piece entity carries the square); a side word
 * directly before a piece (or before "square piece") qualifies that piece.
 *
 * Clauses: the sentence is split at , ; : ( ) ! ? . and dashes, and before the
 * words in CLAUSE_WORDS.
 *
 * Roles of a verb inside its clause:
 * - active: subject = everything named before the verb, plus what follows
 *   "with" after it (the instrument: "take on f4 with the e5 pawn"); target =
 *   everything named after it (up to "with").
 * - passive (-ed forms, "won", "taken", "hit"/"lost" after is/are/...):
 *   target = everything named before the verb plus after it up to "by";
 *   subject = what is named after "by".
 * - pins: the target is split at "to"/"against"/"onto": PINNED before it,
 *   BEHIND after it ("Bg5 pins the knight on f6 to the queen").
 * - "which/who" clause: an empty side is filled from the previous clause (an
 *   active verb with nothing before it takes the antecedent as subject; an
 *   active verb with a subject but nothing after it, or a passive verb with
 *   nothing before it, takes the antecedent as target). The antecedent is the
 *   previous clause's target group when it had a verb, else its last named
 *   chess thing.
 * - "and/or/but/then" + an active verb with nothing before it takes the
 *   subject of the previous clause's relational verb, or, when that clause had
 *   none, everything named in it ("Bc4 develops and hits f7").
 * - compound subject ("the bishop and the knight attack f7"): the verbless
 *   clause before "and/or" gets its own copy of the verb, so each conjunct
 *   binds to its own claim.
 * - conjunct after a verb ("Qh5 hits f7 and e5", "..., the pawn on f7"): a
 *   verbless clause introduced by and/or/but/then/nor or a comma that names a
 *   square, piece, file or move gets its own copy of the previous verb with
 *   the conjunct as target (as subject when the previous verb was passive
 *   with "by"). A pin cannot take a conjunct.
 */
import type { Claim, ClaimKind, Piece } from './schema'

export type SideWord = 'white' | 'black' | 'you' | 'opponent'

export type Entity =
  | { type: 'move'; san: string }
  | { type: 'square'; square: string }
  | { type: 'file'; file: string }
  /** `square`: a piece-on-square pair; `side`: a side word qualifying the piece. */
  | { type: 'piece'; piece: Piece; plural?: true; square?: string; side?: SideWord }
  | { type: 'side'; side: SideWord }

export type Item =
  | { kind: 'entity'; entity: Entity; text: string }
  | { kind: 'word'; word: string }
  | { kind: 'break'; char: string }
  | { kind: 'bad'; text: string }

const PIECE_WORDS: Record<string, Piece> = { king: 'k', queen: 'q', rook: 'r', bishop: 'b', knight: 'n', pawn: 'p' }

const SIDE_WORDS: Record<string, SideWord> = {
  white: 'white', "white's": 'white',
  black: 'black', "black's": 'black',
  you: 'you', your: 'you', yours: 'you', yourself: 'you', "you're": 'you',
  opponent: 'opponent', "opponent's": 'opponent', opponents: 'opponent', "opponents'": 'opponent', their: 'opponent', theirs: 'opponent',
}

interface VerbDef {
  forms: string[]
  kinds: ClaimKind[]
  /** Relational: needs a named subject AND target. Move verbs (develops, castles) need a subject only. */
  relational: boolean
  polarity?: 'gain' | 'loss'
}

/** Verbs (all inflections, and the singular agent nouns) and the claim kinds they bind to. */
const VERBS: VerbDef[] = [
  {
    forms: [
      'attack', 'attacks', 'attacking', 'attacked', 'attacker',
      'hit', 'hits', 'hitting',
      'eye', 'eyes', 'eyeing', 'eyed',
      'target', 'targets', 'targeting', 'targeted', 'targetting', 'targetted',
      'aim', 'aims', 'aiming', 'aimed',
    ],
    kinds: ['attacks'],
    relational: true,
  },
  {
    forms: [
      'defend', 'defends', 'defending', 'defended', 'defender',
      'guard', 'guards', 'guarding', 'guarded', 'guardian',
      'protect', 'protects', 'protecting', 'protected', 'protector',
    ],
    kinds: ['defends', 'only-defender'],
    relational: true,
  },
  { forms: ['pin', 'pins', 'pinning', 'pinned'], kinds: ['pins'], relational: true },
  { forms: ['threaten', 'threatens', 'threatening', 'threatened'], kinds: ['threatens-capture'], relational: true },
  { forms: ['win', 'wins', 'winning', 'won'], kinds: ['material-after-line'], relational: true, polarity: 'gain' },
  { forms: ['lose', 'loses', 'losing', 'lost'], kinds: ['material-after-line'], relational: true, polarity: 'loss' },
  { forms: ['take', 'takes', 'taking', 'took', 'taken', 'capture', 'captures', 'capturing', 'captured'], kinds: ['can-capture'], relational: true },
  {
    forms: ['control', 'controls', 'controlling', 'controlled', 'cover', 'covers', 'covering', 'covered'],
    kinds: ['controls-square'],
    relational: true,
  },
  { forms: ['open', 'opens', 'opening', 'opened'], kinds: ['opens-file'], relational: true },
  { forms: ['break', 'breaks', 'breaking'], kinds: ['pawn-break'], relational: true },
  { forms: ['develop', 'develops', 'developing', 'developed'], kinds: ['develops'], relational: false },
  { forms: ['castle', 'castles', 'castling', 'castled'], kinds: ['castles'], relational: false },
]
const VERB_BY_FORM = new Map<string, VerbDef>()
for (const v of VERBS) for (const f of v.forms) VERB_BY_FORM.set(f, v)

const CAPTURE_FORMS = new Set(VERBS.find((v) => v.kinds[0] === 'can-capture')!.forms)
const THREATEN_FORMS = new Set(VERBS.find((v) => v.kinds[0] === 'threatens-capture')!.forms)

/** The claim kinds a RELATIONAL word binds to, or null when the word is not relational. */
export function relationalKinds(word: string): ClaimKind[] | null {
  const v = VERB_BY_FORM.get(word.toLowerCase())
  return v && v.relational ? v.kinds : null
}

/** The claim kinds any bindable verb (relational or move verb) binds to, or null. */
export function verbKinds(word: string): ClaimKind[] | null {
  return VERB_BY_FORM.get(word.toLowerCase())?.kinds ?? null
}

/** Tactical / material words with no claim kind: always rejected (fail closed). */
const UNSUPPORTED = new Set([
  'hang', 'hangs', 'hanging', 'hung',
  'fork', 'forks', 'forking', 'forked',
  'sac', 'sacs',
  'undefended', 'unprotected', 'unguarded', 'loose',
  'mate', 'mates', 'mating', 'check', 'checks', 'checking', 'checked',
  'threat', 'threats',
  'press', 'presses', 'pressing',
  'support', 'supports', 'supporting', 'supported',
  'gain', 'gains', 'gained', 'gaining', 'net', 'nets', 'netted',
  'drop', 'drops', 'dropped', 'dropping',
  'tie', 'ties', 'tied', 'bind', 'binds',
  'attackers', 'defenders', 'protectors', 'guardians',
  'chase', 'chases', 'chased', 'kick', 'kicks', 'kicked',
  'invade', 'invades', 'infiltrate', 'infiltrates',
  'outpost', 'battery', 'discovered', 'discovery', 'xray', 'x-ray', 'x-rays',
  'fall', 'falls', 'fell', 'falling', 'collect', 'collects', 'pick', 'picks', 'picked',
  'recapture', 'recaptures', 'recaptured', 'retake', 'retakes',
  'menace', 'menaces', 'strike', 'strikes', 'hunt', 'hunts',
])
const UNSUPPORTED_STEMS = ['sacrific', 'skewer', 'trap', 'overload', 'deflect', 'decoy', 'checkmat', 'blockad', 'block', 'pressur', 'harass', 'exchang', 'trade', 'grab', 'snatch']

const NEGATION = new Set([
  'not', 'no', 'never', 'nor', 'neither', 'none', 'nothing', 'nobody', 'nowhere', 'cannot', 'without',
  'hardly', 'barely', 'fail', 'fails', 'failed', 'lack', 'lacks', 'unable',
])
const PRONOUNS = new Set(['it', 'its', "it's", 'itself', 'they', 'them', 'themselves', 'he', 'him', 'his', 'she', 'her', 'this', 'that', 'these', 'those'])
const ONLY_WORDS = new Set(['only', 'sole', 'solely', 'lone', 'alone', 'single'])
const QUANTIFIERS = new Set(['both', 'all', 'each', 'every', 'either', 'together', 'several', 'many', 'multiple', 'two', 'three', 'four', 'pair'])

const BE = new Set(['is', 'are', 'was', 'were', 'be', 'been', 'being', 'gets', 'get', 'got', 'stays', 'remains'])
const RELATIVE = new Set(['which', 'who'])
const CARRY = new Set(['and', 'or', 'but', 'then'])
const CONJUNCT = new Set(['and', 'or', 'but', 'then', 'nor'])
const CLAUSE_WORDS = new Set([
  'and', 'but', 'or', 'nor', 'while', 'whereas', 'so', 'because', 'since', 'which', 'who', 'when', 'whenever',
  'if', 'unless', 'until', 'after', 'before', 'then', 'though', 'although', 'once',
])

const AT_WORDS = new Set(['on', 'at', 'from'])
const PIN_SPLIT = new Set(['to', 'against', 'onto'])
const WITH = new Set(['with'])
const BY = new Set(['by'])

// ---- closed vocabulary (T-307 review of attempt 2) ------------------------------------------

/** Articles and prepositions. None of them can state a chess fact on its own. */
export const FUNCTION_WORDS: readonly string[] = ['a', 'an', 'the', 'of', 'to', 'on', 'at', 'from', 'in', 'into', 'for', 'with', 'by', 'against', 'onto']

/**
 * Neutral words always allowed. Deliberately small: none of them can assert a
 * chess fact, an evaluation, a plan, a frequency or a material balance.
 */
export const NEUTRAL_WORDS: readonly string[] = ['move', 'square', 'piece', 'here', 'now', 'also', 'again', 'later', 'play', 'plays', 'played', 'game', 'can']

/**
 * Forms of "be" allowed as words. "get/gets/got" stay in BE (passive
 * detection) but are NOT allowed: "White gets f7" would state a gain.
 */
const BE_ALLOWED = ['is', 'are', 'was', 'were', 'be', 'been', 'being', 'stays', 'remains']

/**
 * The closed vocabulary: every word token (kind 'word') must be in this set or
 * licensed by a claim of the sentence (CLAIM_WORDS), else the sentence is
 * rejected naming the word. = bindable verb forms (VERBS) + structural words
 * the parser reads (BE_ALLOWED, CLAUSE_WORDS, on/at/from, to/against/onto,
 * with, by, ONLY_WORDS) + FUNCTION_WORDS + NEUTRAL_WORDS.
 */
export const ALLOWED_WORDS: ReadonlySet<string> = new Set([
  ...VERB_BY_FORM.keys(),
  ...BE_ALLOWED,
  ...CLAUSE_WORDS,
  ...AT_WORDS,
  ...PIN_SPLIT,
  ...WITH,
  ...BY,
  ...ONLY_WORDS,
  ...FUNCTION_WORDS,
  ...NEUTRAL_WORDS,
])

/**
 * Words a claim LICENSES: allowed only in a sentence carrying a claim for
 * which `licenses` is true. This is the extension point for T-308: its
 * evaluation, frequency and plan words go here, each bound to the claim kind
 * (and band) that verifies it. Today it holds only what the T-307 good-note
 * fixtures need.
 */
export const CLAIM_WORDS: ReadonlyArray<{ words: readonly string[]; needs: string; licenses: (c: Claim) => boolean }> = [
  { words: ['most', 'popular'], needs: 'a frequency-band claim with band most-popular', licenses: (c) => c.kind === 'frequency-band' && c.band === 'most-popular' },
  { words: ['rare'], needs: 'a frequency-band claim with band rare', licenses: (c) => c.kind === 'frequency-band' && c.band === 'rare' },
  { words: ['equal'], needs: 'an eval-band claim with band equal', licenses: (c) => c.kind === 'eval-band' && c.band === 'equal' },
  { words: ['keep', 'keeps', 'material', 'level'], needs: 'a material-after-line claim with delta 0', licenses: (c) => c.kind === 'material-after-line' && c.delta === 0 },
  { words: ['one', 'other', 'quiet', 'set-up', 'set-ups', 'often', 'meet', 'meets'], needs: 'an idea claim', licenses: (c) => c.kind === 'idea' },
  { words: ['has', 'have', 'careful'], needs: 'an only-defender claim', licenses: (c) => c.kind === 'only-defender' },
  { words: ['kingside', 'queenside'], needs: 'a castles claim', licenses: (c) => c.kind === 'castles' },
]

/** The claim-licensed words the given claims allow (see CLAIM_WORDS). */
export function licensedWords(claims: readonly Claim[]): Set<string> {
  const out = new Set<string>()
  for (const e of CLAIM_WORDS) if (claims.some((c) => e.licenses(c))) e.words.forEach((w) => out.add(w))
  return out
}

const TOKEN_RE = new RegExp(
  [
    // SAN with a piece letter, a pawn capture, a promotion or castling; optional move number.
    String.raw`(?<![A-Za-z0-9-])(?:\d+\.(?:\.\.)?\s?)?(?<move>O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][1-8]=[QRBN])[+#]?(?![A-Za-z0-9])`,
    // Bare square / pawn move ("f7-square" too); optional move number.
    String.raw`(?<![A-Za-z0-9-])(?:\d+\.(?:\.\.)?\s?)?(?<sq>[a-h][1-8])(?:-squares?)?[+#]?(?![A-Za-z0-9-])`,
    String.raw`(?<![A-Za-z])(?<file>[a-h])-files?(?![A-Za-z])`,
    String.raw`(?<![A-Za-z])(?<piece>[Kk]ing|[Qq]ueen|[Rr]ook|[Bb]ishop|[Kk]night|[Pp]awn)(?<pl>s)?(?:'s|')?(?![A-Za-z'-])`,
    String.raw`(?<word>[A-Za-z][A-Za-z']*(?:-[A-Za-z][A-Za-z']*)*)`,
    String.raw`(?<brk>[,;:()!?.]|\u2014|\u2013|\s-\s)`,
    String.raw`(?<other>\S)`,
  ].join('|'),
  'g',
)

function rawTokens(text: string): Item[] {
  const out: Item[] = []
  for (const m of text.matchAll(TOKEN_RE)) {
    const g = m.groups!
    if (g.move) out.push({ kind: 'entity', entity: { type: 'move', san: g.move }, text: m[0] })
    else if (g.sq) out.push({ kind: 'entity', entity: { type: 'square', square: g.sq }, text: m[0] })
    else if (g.file) out.push({ kind: 'entity', entity: { type: 'file', file: g.file }, text: m[0] })
    else if (g.piece) {
      const e: Entity = { type: 'piece', piece: PIECE_WORDS[g.piece.toLowerCase()] }
      if (g.pl) e.plural = true
      out.push({ kind: 'entity', entity: e, text: m[0] })
    } else if (g.word) {
      const w = g.word.toLowerCase()
      const parts = w.split('-')
      if (parts.length > 1 && parts.some((p) => /^[a-h]$/.test(p) || PIECE_WORDS[p.replace(/'?s?$/, '')] !== undefined)) out.push({ kind: 'bad', text: g.word })
      else if (SIDE_WORDS[w]) out.push({ kind: 'entity', entity: { type: 'side', side: SIDE_WORDS[w] }, text: m[0] })
      else out.push({ kind: 'word', word: w })
    } else if (g.brk) out.push({ kind: 'break', char: g.brk.trim() })
    else out.push({ kind: 'bad', text: m[0] })
  }
  return out
}

const isEnt = (it: Item | undefined, type?: Entity['type']): it is Extract<Item, { kind: 'entity' }> =>
  !!it && it.kind === 'entity' && (type === undefined || it.entity.type === type)
const isWord = (it: Item | undefined, words: Set<string> | string): boolean =>
  !!it && it.kind === 'word' && (typeof words === 'string' ? it.word === words : words.has(it.word))

/**
 * The sentence as a list of named things, words, clause breaks and unreadable
 * characters, with piece-on-square pairs and side qualifiers attached to the
 * piece entities (a qualifying side word is folded into its piece).
 */
export function tokenize(text: string): Item[] {
  const items = rawTokens(text)
  const AT = AT_WORDS
  // Piece-on-square pairs.
  items.forEach((it, i) => {
    if (!isEnt(it, 'piece')) return
    const p = it.entity as Extract<Entity, { type: 'piece' }>
    const prev = items[i - 1]
    const next = items[i + 1]
    if (isEnt(next, 'square')) p.square = (next.entity as { square: string }).square
    else if (isWord(next, AT) && isEnt(items[i + 2], 'square')) p.square = (items[i + 2] as { entity: { square: string } }).entity.square
    else if (isEnt(prev, 'square')) p.square = (prev.entity as { square: string }).square
  })
  // Side words qualifying a piece: "your bishop", "Black's e5 pawn".
  const out: Item[] = []
  for (let i = 0; i < items.length; i++) {
    const it = items[i]
    if (isEnt(it, 'side')) {
      const side = (it.entity as { side: SideWord }).side
      const n1 = items[i + 1]
      const n2 = items[i + 2]
      const target = isEnt(n1, 'piece') ? n1 : isEnt(n1, 'square') && isEnt(n2, 'piece') ? n2 : null
      if (target) {
        ;(target.entity as Extract<Entity, { type: 'piece' }>).side = side
        continue
      }
    }
    out.push(it)
  }
  return out
}

/** Every square, file, piece name and SAN move named in `text`, in order (side words excluded). */
export function entitiesOf(text: string): Entity[] {
  return tokenize(text).flatMap((i) => (i.kind === 'entity' && i.entity.type !== 'side' ? [i.entity] : []))
}

export function entityLabel(e: Entity): string {
  switch (e.type) {
    case 'move':
      return e.san
    case 'square':
      return e.square
    case 'file':
      return `${e.file}-file`
    case 'piece':
      return Object.keys(PIECE_WORDS).find((k) => PIECE_WORDS[k] === e.piece)!
    case 'side':
      return e.side
  }
}

/**
 * Sentence-wide reasons the text cannot be bound (see header). `licensed` =
 * the claim-licensed words of the sentence's claims (licensedWords); without
 * it no CLAIM_WORDS word is allowed.
 */
export function lexicalErrors(text: string, licensed: ReadonlySet<string> = new Set()): string[] {
  const out: string[] = []
  for (const it of tokenize(text)) {
    if (it.kind === 'bad') out.push(`unreadable text "${it.text}" (write squares as e4, moves as SAN, no other digits or symbols)`)
    if (it.kind !== 'word') continue
    const w = it.word
    if (NEGATION.has(w) || w.endsWith("n't")) out.push(`negation "${w}": the claim list has no negated claim, so a negated sentence cannot be bound`)
    else if (UNSUPPORTED.has(w) || UNSUPPORTED_STEMS.some((s) => w.startsWith(s))) out.push(`"${w}" has no claim kind that can verify it`)
    else if (ALLOWED_WORDS.has(w) || licensed.has(w)) continue
    else {
      const gated = CLAIM_WORDS.find((e) => e.words.includes(w))
      if (gated) out.push(`word "${w}" is allowed only with ${gated.needs}`)
      else out.push(`word "${w}" is not in the closed vocabulary (binding.ts ALLOWED_WORDS / CLAIM_WORDS): rephrase with allowed words`)
    }
  }
  return out
}

export interface RelationalUse {
  word: string
  kinds: ClaimKind[]
  /** false for move verbs (develops, castles): the target may be empty. */
  relational: boolean
  passive: boolean
  /** "only"/"sole"/"alone" in a defend clause: binds to only-defender alone. */
  only: boolean
  /** win (gain) / lose (loss) for material-after-line. */
  polarity: 'gain' | 'loss' | null
  subject: Entity[]
  /** Everything named on the target side (for pins: pinned plus behind). */
  target: Entity[]
  /** pins: named before "to"/"against". */
  pinned: Entity[]
  /** pins: named after "to"/"against". */
  behind: Entity[]
}

export interface Reading {
  /** Relational verbs (need subject and target). */
  uses: RelationalUse[]
  /** Move verbs (develops, castles). */
  verbUses: RelationalUse[]
  /** Everything that makes the text unreadable (sentence-wide and per clause). */
  errors: string[]
  /** Chess things named in clauses without any bindable verb, per clause. */
  verbless: Entity[][]
  /** Side words that do not qualify a piece. */
  sides: Array<Extract<Entity, { type: 'side' }>>
}

type ClauseItem = Exclude<Item, { kind: 'break' } | { kind: 'bad' }>

interface Clause {
  intro: string | null
  /** The break character that ended the previous clause ('' at the start or after a clause word). */
  after: string
  items: ClauseItem[]
}

function clausesOf(items: Item[]): Clause[] {
  const out: Clause[] = []
  let cur: Clause = { intro: null, after: '', items: [] }
  const flush = () => {
    if (cur.items.length > 0 || cur.intro) out.push(cur)
  }
  for (const it of items) {
    if (it.kind === 'bad') continue
    if (it.kind === 'break') {
      flush()
      cur = { intro: null, after: it.char, items: [] }
    } else if (it.kind === 'word' && CLAUSE_WORDS.has(it.word)) {
      flush()
      cur = { intro: it.word, after: cur.items.length === 0 ? cur.after : '', items: [] }
    } else cur.items.push(it)
  }
  flush()
  return out
}

function isPassive(word: string, prev: string | null): boolean {
  if (word.endsWith('ed') || word === 'won' || word === 'taken') return true
  return (word === 'hit' || word === 'lost') && prev !== null && BE.has(prev)
}

const named = (items: readonly ClauseItem[]): Entity[] => items.flatMap((x) => (x.kind === 'entity' ? [x.entity] : []))
const chess = (l: readonly Entity[]): Entity[] => l.filter((e) => e.type !== 'side')
const indexOfWord = (items: readonly ClauseItem[], words: Set<string>): number => items.findIndex((x) => x.kind === 'word' && words.has(x.word))

/**
 * Every bindable verb of `text` with its roles, plus every reason the text
 * could not be read (see header): the validator rejects a sentence with any
 * error.
 */
export function relationalUses(text: string, licensed: ReadonlySet<string> = new Set()): Reading {
  const uses: RelationalUse[] = []
  const verbUses: RelationalUse[] = []
  const errors: string[] = lexicalErrors(text, licensed)
  const verbless: Entity[][] = []
  const sides: Reading['sides'] = []
  const items = tokenize(text)
  for (const it of items) if (it.kind === 'entity' && it.entity.type === 'side') sides.push(it.entity)

  type Prev = { entities: Entity[]; use: RelationalUse | null; verblessAt: number | null; intro: string | null }
  let prev: Prev | null = null
  const push = (u: RelationalUse) => (u.relational ? uses : verbUses).push(u)

  for (const clause of clausesOf(items)) {
    const ci = clause.items
    const entities = named(ci)
    let verbs = ci.map((it, i) => ({ it, i })).filter((x) => x.it.kind === 'word' && VERB_BY_FORM.has(x.it.word))
    // "threatens to take": the capture verb belongs to the threat.
    verbs = verbs.filter(
      ({ it, i }) => !(CAPTURE_FORMS.has((it as { word: string }).word) && i >= 2 && isWord(ci[i - 1], 'to') && ci[i - 2].kind === 'word' && THREATEN_FORMS.has((ci[i - 2] as { word: string }).word)),
    )
    const onlyHere = ci.some((x) => isWord(x, ONLY_WORDS))

    if (verbs.length > 1) {
      errors.push(`more than one relational word in one clause: ${verbs.map((v) => (v.it as { word: string }).word).join(', ')}`)
      prev = { entities, use: null, verblessAt: null, intro: clause.intro }
      continue
    }

    if (verbs.length === 0) {
      if (onlyHere) errors.push('"only" (or sole/alone) may only describe a defender, in a clause with a defend word')
      // A conjunct must name a chess thing: a bare side word ("..., and Black ...") is never a copied target.
      const conj = prev?.use && chess(entities).length > 0 && (CONJUNCT.has(clause.intro ?? '') || (clause.intro === null && clause.after === ','))
      if (conj && prev?.use) {
        const base: RelationalUse = prev.use
        if (base.kinds.includes('pins')) errors.push(`a list after "${base.word}" cannot be bound: write one pin per sentence`)
        else {
          const toSubject = base.passive && base.subject.length > 0
          const copy: RelationalUse = toSubject ? { ...base, subject: entities } : { ...base, target: entities }
          push(copy)
        }
        prev = { entities, use: base, verblessAt: null, intro: clause.intro }
        continue
      }
      const ch = chess(entities)
      // Without a verb, nothing can be predicated of a side: "White is a pawn (up)" / "Black, a knight".
      if (entities.some((e) => e.type === 'side') && entities.some((e) => e.type === 'piece')) {
        errors.push(`a clause without a bindable verb names a side and a piece ("${named(ci).map(entityLabel).join(' ')}"): use a relational word with its claim`)
      }
      let at: number | null = null
      if (ch.length > 0) {
        verbless.push(ch)
        at = verbless.length - 1
      }
      prev = { entities, use: null, verblessAt: at, intro: clause.intro }
      continue
    }

    const { it, i } = verbs[0]
    const word = (it as { word: string }).word
    const def = VERB_BY_FORM.get(word)!
    for (const x of ci) {
      if (isWord(x, PRONOUNS)) errors.push(`pronoun "${(x as { word: string }).word}" in a clause with "${word}": name the piece or square`)
      if (isWord(x, QUANTIFIERS)) errors.push(`"${(x as { word: string }).word}" in a clause with "${word}": one subject and one target per claim`)
      if (x.kind === 'entity' && x.entity.type === 'piece' && x.entity.plural) errors.push(`plural "${x.text}" in a clause with "${word}": claims are about one piece`)
    }
    const isDefend = def.kinds.includes('defends')
    if (onlyHere && !isDefend) errors.push(`"only" (or sole/alone) with "${word}": only a defender can be "the only" one`)
    const prevWord = i > 0 && ci[i - 1].kind === 'word' ? (ci[i - 1] as { word: string }).word : null
    const passive = isPassive(word, prevWord)
    const isPin = def.kinds.includes('pins')
    const before = ci.slice(0, i)
    const afterItems = ci.slice(i + 1)
    let subject: Entity[]
    let targetItems: ClauseItem[]
    if (passive) {
      const by = indexOfWord(afterItems, BY)
      targetItems = [...before, ...(by === -1 ? afterItems : afterItems.slice(0, by))]
      subject = by === -1 ? [] : named(afterItems.slice(by + 1))
    } else {
      const w = isPin ? -1 : indexOfWord(afterItems, WITH)
      targetItems = w === -1 ? afterItems : afterItems.slice(0, w)
      subject = [...named(before), ...(w === -1 ? [] : named(afterItems.slice(w + 1)))]
    }
    let target = named(targetItems)
    let pinned: Entity[] = []
    let behind: Entity[] = []
    if (isPin) {
      const t = indexOfWord(targetItems, PIN_SPLIT)
      pinned = named(t === -1 ? targetItems : targetItems.slice(0, t))
      behind = t === -1 ? [] : named(targetItems.slice(t + 1))
    }

    const beforeNamed = named(before)
    if (prev && clause.intro && RELATIVE.has(clause.intro)) {
      const antecedent = prev.use && prev.use.target.length > 0 ? prev.use.target : chess(prev.entities).slice(-1)
      if (!passive && subject.length === 0) subject = antecedent
      else if (!passive && target.length === 0) target = antecedent
      else if (passive && target.length === 0) target = antecedent
      if (isPin && pinned.length === 0 && target === antecedent) pinned = antecedent
    } else if (prev && CARRY.has(clause.intro ?? '') && !passive && subject.length === 0) {
      subject = prev.use && prev.use.relational ? prev.use.subject : prev.entities
    } else if (prev && (clause.intro === 'and' || clause.intro === 'or') && !passive && beforeNamed.length > 0 && prev.use === null && prev.verblessAt !== null) {
      // Compound subject: the previous verbless clause is a conjunct of this subject.
      const conjunct = prev.entities
      verbless.splice(prev.verblessAt, 1)
      push({ word, kinds: def.kinds, relational: def.relational, passive, only: onlyHere && isDefend, polarity: def.polarity ?? null, subject: conjunct, target, pinned, behind })
    }
    const use: RelationalUse = { word, kinds: def.kinds, relational: def.relational, passive, only: onlyHere && isDefend, polarity: def.polarity ?? null, subject, target, pinned, behind }
    push(use)
    prev = { entities, use, verblessAt: null, intro: clause.intro }
  }
  return { uses, verbUses, errors, verbless, sides }
}
