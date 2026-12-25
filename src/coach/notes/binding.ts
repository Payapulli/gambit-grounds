/**
 * Text side of the D45 hard binding rule (T-307): pulls the squares, piece
 * names, files and SAN moves out of a sentence, and finds every relational
 * word with the things named as its SUBJECT and its TARGET. ./validate.ts
 * then requires each of those to be an argument of a claim of the same
 * sentence (and the relational word to bind to a claim of the matching kind
 * whose subject and target are exactly the ones named).
 *
 * Deliberately simple and conservative: a sentence it cannot read
 * unambiguously is rejected (the writer rephrases), never waved through.
 *
 * Tokens (parsed first, before any word):
 * - SAN move: piece moves (Bc4, Nxe5, Qh5+), pawn captures (exd5), promotions
 *   (e8=Q), castling (O-O, O-O-O); an attached move number (3.Bc4, 3...Nf6)
 *   is stripped. Check/mate signs are dropped.
 * - bare square (e4, f7): a square, or a pawn move written as its square.
 * - file: "f-file".
 * - piece name: king, queen, rook, bishop, knight, pawn (any case, plural).
 *
 * Clauses: the sentence is split at , ; : ( ) ! ? . and dashes, and before the
 * words in CLAUSE_WORDS. At most one relational word per clause (otherwise the
 * clause is rejected as ambiguous).
 *
 * Subject and target of a relational word inside its clause:
 * - active form: subject = everything named before the word, target =
 *   everything named after it.
 * - passive form (an -ed form such as "attacked", "pinned", "won", or "hit"
 *   after is/are/was/...): target = everything named before the word plus
 *   what is named after it but before "by"; subject = what is named after "by".
 * - relative clause ("..., which only the king guards"): an empty side is
 *   filled from the previous clause: an active word with nothing named before
 *   it takes the antecedent as subject ("which attacks f7"); an active word
 *   with a subject but nothing after it takes the antecedent as target
 *   ("which only the king guards"); a passive word with nothing before it
 *   takes the antecedent as target. The antecedent is the previous clause's
 *   target group when it had a relational word, otherwise its last named thing.
 * - "and" + an active word with nothing before it ("Bc4 develops and hits
 *   f7") takes the subject of the previous clause's relational word, or, when
 *   that clause had none, everything named in it.
 */
import type { ClaimKind, Piece } from './schema'

export type Entity =
  | { type: 'move'; san: string }
  | { type: 'square'; square: string }
  | { type: 'file'; file: string }
  | { type: 'piece'; piece: Piece }

export type Item = { kind: 'entity'; entity: Entity; text: string } | { kind: 'word'; word: string } | { kind: 'break' }

const PIECE_WORDS: Record<string, Piece> = { king: 'k', queen: 'q', rook: 'r', bishop: 'b', knight: 'n', pawn: 'p' }

/** Relational words (all inflections) and the claim kinds they may bind to. */
const RELATIONAL: Array<{ forms: string[]; kinds: ClaimKind[] }> = [
  {
    forms: [
      'attack', 'attacks', 'attacking', 'attacked',
      'hit', 'hits', 'hitting',
      'eye', 'eyes', 'eyeing', 'eyed',
      'target', 'targets', 'targeting', 'targeted', 'targetting', 'targetted',
      'aim', 'aims', 'aiming', 'aimed',
    ],
    kinds: ['attacks'],
  },
  { forms: ['defend', 'defends', 'defending', 'defended', 'guard', 'guards', 'guarding', 'guarded'], kinds: ['defends', 'only-defender'] },
  { forms: ['pin', 'pins', 'pinning', 'pinned'], kinds: ['pins'] },
  { forms: ['threaten', 'threatens', 'threatening', 'threatened'], kinds: ['threatens-capture'] },
  { forms: ['win', 'wins', 'winning', 'won'], kinds: ['material-after-line'] },
]
const RELATIONAL_BY_FORM = new Map<string, ClaimKind[]>()
for (const r of RELATIONAL) for (const f of r.forms) RELATIONAL_BY_FORM.set(f, r.kinds)

/** The claim kinds a relational word binds to, or null when the word is not relational. */
export function relationalKinds(word: string): ClaimKind[] | null {
  return RELATIONAL_BY_FORM.get(word.toLowerCase()) ?? null
}

const BE = new Set(['is', 'are', 'was', 'were', 'be', 'been', 'being', 'gets', 'get', 'got', 'stays', 'remains'])
const RELATIVE = new Set(['which', 'who'])
const CLAUSE_WORDS = new Set([
  'and', 'but', 'or', 'while', 'whereas', 'so', 'because', 'since', 'which', 'who', 'when', 'whenever',
  'if', 'unless', 'until', 'after', 'before', 'then', 'though', 'although', 'once',
])

const TOKEN_RE = new RegExp(
  [
    // SAN with a piece letter, a pawn capture, a promotion or castling; optional move number.
    String.raw`(?<![A-Za-z0-9-])(?:\d+\.(?:\.\.)?\s?)?(?<move>O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][1-8]=[QRBN])[+#]?(?![A-Za-z0-9])`,
    // Bare square / pawn move; optional move number.
    String.raw`(?<![A-Za-z0-9-])(?:\d+\.(?:\.\.)?\s?)?(?<sq>[a-h][1-8])[+#]?(?![A-Za-z0-9-])`,
    String.raw`(?<![A-Za-z])(?<file>[a-h])-file(?![A-Za-z])`,
    String.raw`(?<![A-Za-z])(?<piece>[Kk]ing|[Qq]ueen|[Rr]ook|[Bb]ishop|[Kk]night|[Pp]awn)(?:s|'s)?(?![A-Za-z])`,
    String.raw`(?<word>[A-Za-z][A-Za-z']*)`,
    String.raw`(?<brk>[,;:()!?.]|\u2014|\u2013|\s-\s)`,
  ].join('|'),
  'g',
)

/** The sentence as a list of named things, words and clause breaks. */
export function tokenize(text: string): Item[] {
  const out: Item[] = []
  for (const m of text.matchAll(TOKEN_RE)) {
    const g = m.groups!
    if (g.move) out.push({ kind: 'entity', entity: { type: 'move', san: g.move }, text: m[0] })
    else if (g.sq) out.push({ kind: 'entity', entity: { type: 'square', square: g.sq }, text: m[0] })
    else if (g.file) out.push({ kind: 'entity', entity: { type: 'file', file: g.file }, text: m[0] })
    else if (g.piece) out.push({ kind: 'entity', entity: { type: 'piece', piece: PIECE_WORDS[g.piece.toLowerCase()] }, text: m[0] })
    else if (g.word) out.push({ kind: 'word', word: g.word.toLowerCase() })
    else out.push({ kind: 'break' })
  }
  return out
}

/** Every square, file, piece name and SAN move named in `text`, in order. */
export function entitiesOf(text: string): Entity[] {
  return tokenize(text).flatMap((i) => (i.kind === 'entity' ? [i.entity] : []))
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
  }
}

export interface RelationalUse {
  word: string
  kinds: ClaimKind[]
  passive: boolean
  subject: Entity[]
  target: Entity[]
}

interface Clause {
  intro: string | null
  items: Array<Exclude<Item, { kind: 'break' }>>
}

function clausesOf(items: Item[]): Clause[] {
  const out: Clause[] = []
  let cur: Clause = { intro: null, items: [] }
  const flush = () => {
    if (cur.items.length > 0 || cur.intro) out.push(cur)
  }
  for (const it of items) {
    if (it.kind === 'break') {
      flush()
      cur = { intro: null, items: [] }
    } else if (it.kind === 'word' && CLAUSE_WORDS.has(it.word)) {
      flush()
      cur = { intro: it.word, items: [] }
    } else cur.items.push(it)
  }
  flush()
  return out
}

function isPassive(word: string, prev: string | null): boolean {
  if (word.endsWith('ed') || word === 'won') return true
  return word === 'hit' && prev !== null && BE.has(prev)
}

/**
 * Every relational word of `text` with its subject and target, plus the
 * reasons the text could not be read (more than one relational word in a
 * clause).
 */
export function relationalUses(text: string): { uses: RelationalUse[]; errors: string[] } {
  const uses: RelationalUse[] = []
  const errors: string[] = []
  let prev: { entities: Entity[]; use: RelationalUse | null } | null = null
  for (const clause of clausesOf(tokenize(text))) {
    const verbs = clause.items.map((it, i) => ({ it, i })).filter((x) => x.it.kind === 'word' && relationalKinds(x.it.word) !== null)
    const entities = clause.items.flatMap((i) => (i.kind === 'entity' ? [i.entity] : []))
    if (verbs.length > 1) {
      errors.push(`more than one relational word in one clause: ${verbs.map((v) => (v.it as { word: string }).word).join(', ')}`)
      prev = { entities, use: null }
      continue
    }
    if (verbs.length === 0) {
      prev = { entities, use: null }
      continue
    }
    const { it, i } = verbs[0]
    const word = (it as { word: string }).word
    const prevWord = i > 0 && clause.items[i - 1].kind === 'word' ? (clause.items[i - 1] as { word: string }).word : null
    const passive = isPassive(word, prevWord)
    const before = clause.items.slice(0, i).flatMap((x) => (x.kind === 'entity' ? [x.entity] : []))
    const afterItems = clause.items.slice(i + 1)
    let subject: Entity[]
    let target: Entity[]
    if (passive) {
      const by = afterItems.findIndex((x) => x.kind === 'word' && x.word === 'by')
      const tail = by === -1 ? afterItems : afterItems.slice(0, by)
      const agent = by === -1 ? [] : afterItems.slice(by + 1)
      target = [...before, ...tail.flatMap((x) => (x.kind === 'entity' ? [x.entity] : []))]
      subject = agent.flatMap((x) => (x.kind === 'entity' ? [x.entity] : []))
    } else {
      subject = before
      target = afterItems.flatMap((x) => (x.kind === 'entity' ? [x.entity] : []))
    }
    if (prev && clause.intro && RELATIVE.has(clause.intro)) {
      const antecedent = prev.use && prev.use.target.length > 0 ? prev.use.target : prev.entities.slice(-1)
      if (!passive && subject.length === 0) subject = antecedent
      else if (!passive && target.length === 0) target = antecedent
      else if (passive && target.length === 0) target = antecedent
    } else if (prev && clause.intro === 'and' && !passive && subject.length === 0) {
      subject = prev.use ? prev.use.subject : prev.entities
    }
    const use: RelationalUse = { word, kinds: relationalKinds(word)!, passive, subject, target }
    uses.push(use)
    prev = { entities, use }
  }
  return { uses, errors }
}
