/**
 * Evaluation, absolute and frequency word rules for coach notes (T-308, D46).
 * Deterministic: reads only the note's own fact packet. The bands, the word
 * classes and the binding rule are recorded in docs/DECISIONS.md ("D46 word
 * bands (T-308)") and explained in docs/COACH_NOTES_DESIGN.md.
 *
 * WHY THIS IS STEM-BASED (review of 5f3060e): the first version matched exact
 * words from short deny lists and looked for a negation in a fixed window of
 * three words before a hit. Every word not on a list ("favours", "ahead",
 * "masters", "standard", "main try") was silently treated as "no claim", and a
 * negation further away ("Black fails to equalise", "far from equal") was
 * missed. Now:
 * - every word is classified by ordered STEM rules (prefix patterns such as
 *   win*, los*, crush*, refut*, forc*, trap*, favo(u)r*, prefer*, domin*,
 *   popular*, frequen*, standard*, theor*), so inflections and derived forms
 *   fall in the same class as their stem;
 * - the only words that can pass are the CLOSED allowlists below (the D46 eval
 *   phrases, the absolutes with engine support, the D46 frequency words); every
 *   other evaluation-like or frequency-like stem is an "unlisted" word and
 *   always fails;
 * - a checked word fails when its SENTENCE contains any negator, comparative,
 *   hedge, modal or attempt verb, anywhere in the sentence (before or after),
 *   or when the sentence is a question.
 *
 * CLOSED VOCABULARY (review of fcb6891): the stem rules alone still treated an
 * unknown word as "no claim" ("nowhere near equal", "Black is in trouble",
 * "Few choose Bc4"). Now EVERY plain word of a note text must be in the
 * reviewed list ./vocabulary.ts, unless one of the rules here consumed it (a
 * D46 band-checked word or phrase, or a fixed non-claim phrase such as "edge
 * of"); tokens with digits (squares, SAN, move numbers) and castling are the
 * lint's. Anything else fails as an unknown word. The vocabulary holds no
 * negator, hedge, comparative or evaluation/frequency word
 * (vocabulary.test.ts), so the sentence-scoped negation check is now a second
 * line of defence. Only the exact allowlisted forms of the absolutes pass
 * ("crushes", "crushing"); other forms ("crushed", "crushingly", "loss",
 * "winner") are unlisted, so a passive "White is crushed" cannot pass as a
 * win claim for White.
 *
 * SUBJECT of a section (what an eval/frequency word is about):
 * - lineIdea / why / watchFor: the note's move. Eval = the packet's eval of the
 *   position after the move (eval.after.lines[0].score); line = the moves
 *   leading to the position + the move + the engine's best line after it.
 * - an ifDeviates / commonMistakes entry: that entry's move X (a packet
 *   alternative). Eval = X's own fixed-budget search (alternative.eval /
 *   terminal); line = the moves leading to the position + X's stored line.
 * Games of a move = its entry in packet.explorer.moves (looked up by SAN).
 * Packet evals are White's view; a side's value is the eval from that side's
 * view (negated for Black). "you" / "your" is the side that plays the NOTE's
 * move (also in entries: the entry move is played by the same side), "your
 * opponent" the other side.
 *
 * BINDING (conservative; reject rather than guess). Words are matched per
 * sentence (split at . ! ? ; :, move numbers are not boundaries).
 * - Position words (equal, slightly better, clearly better, big advantage and
 *   the absolutes win/lose/mate/refute): every move the sentence names must be
 *   on the subject's line; otherwise the word could be about another position
 *   and the sentence is rejected.
 * - Move words (frequency words, "best", "forced", "only move"): the sentence
 *   may name no move other than the subject move, and the nearest side word
 *   before the word must not be the subject's opponent.
 * - Side: "better" / "advantage" / win / lose / mate words need a side: "for
 *   SIDE" right after the phrase, else the nearest side word before it in the
 *   sentence (White, Black, White's, Black's, you, your, opponent, ...). No
 *   side -> rejected. "refute" needs none: it is about the subject move's
 *   player.
 *
 * CHARACTERS: note text may only use ASCII plus the typographic quotes and
 * dashes ’ ‘ “ ” – —. Any other non-ASCII character (homoglyph letters such as
 * Cyrillic "і", fullwidth letters, zero-width and other format characters,
 * combining marks, non-breaking spaces, "…") is rejected, so a word cannot be
 * split or disguised to slip past the stem rules. (Every character NFKC would
 * change is non-ASCII, so this also rejects every NFKC-unstable text.)
 */
import type { Score } from '../../engine/uci'
import { SHARP_MIN_GAP_CP } from '../coachDetectors'
import { moveTokens, tokenize, type LintError, type Tok } from './lint'
import type { Alternative, Packet, Terminal } from './packet'
import type { NoteRecord } from './schema'
import { isVocabularyWord } from './vocabulary'

type Turn = 'w' | 'b'

/**
 * Centipawn bands, from the named side's view (D46 word bands). `equal` is
 * |cp| < 30; slightly better 30..79; clearly better 80..199; big advantage
 * >= 200 or a forced mate for that side (mate counts only for "big
 * advantage" and the win words, never for the lower bands).
 */
export const EVAL_BANDS = { equalBelow: 30, slightlyFrom: 30, clearlyFrom: 80, bigFrom: 200 } as const

/**
 * Explorer share bands, share = games of the move / games of the position
 * (packet.explorer.total), exact integer arithmetic. "most popular": strictly
 * more games than every other move of the position; "common": share >= 10 %;
 * "rarely played": share < 5 %.
 */
export const FREQ_BANDS = { commonFromPercent: 10, rareBelowPercent: 5 } as const

/** "forced" / "only move": the subject move is the engine's first line AND beats the second line by at least the D45 sharp gap. */
export const ONLY_MOVE_GAP_CP = SHARP_MIN_GAP_CP

// ---- word classes ----------------------------------------------------------------------

type Rule =
  | { kind: 'band'; band: Exclude<Band, 'lost'> }
  | { kind: 'win' | 'lose' | 'mate' | 'mated' | 'refute' | 'forced' | 'best' | 'most' | 'common' | 'rare' }
  | { kind: 'never' | 'unlistedEval' | 'unlistedFreq' }
  /** A phrase that looks like a checked word but is not a claim ("edge of", "main idea"). */
  | { kind: 'none' }

const set = (...w: string[]) => new Set(w)

/** "most X" with X one of these: the D46 "most popular" (strictly most games). Any other "most" is an unlisted frequency/superlative word. */
const MOST_NEXT = set('popular', 'common', 'played', 'frequent', 'frequently', 'usual', 'often')
/** "main X" with X one of these: the D46 "main move/line" (strictly most games). */
const MAIN_MOVE_NEXT = set('move', 'moves', 'line', 'lines', 'reply', 'replies', 'choice', 'choices', 'continuation', 'continuations', 'variation', 'variations')
/** "main X" with X one of these is not a frequency claim ("the main idea of Bc4"). Any other "main X" ("main try") is an unlisted frequency word. */
const MAIN_NOT_FREQ = set(
  'idea', 'ideas', 'plan', 'plans', 'point', 'points', 'goal', 'goals', 'aim', 'aims', 'purpose', 'threat', 'threats', 'target', 'targets',
  'theme', 'themes', 'task', 'job', 'difference', 'question', 'problem', 'trick', 'motif', 'piece', 'pieces',
)
const MOVE_NOUNS = set('move', 'moves', 'reply', 'replies', 'choice', 'choices', 'option', 'options', 'continuation')

/** D46 frequency allowlist, share >= 10 %. */
const COMMON = set('common', 'commonly', 'popular', 'often', 'usual', 'usually', 'frequent', 'frequently', 'normally', 'typical', 'typically')
/** D46 frequency allowlist, share < 5 %. */
const RARE = set('rare', 'rarely', 'uncommon', 'unusual', 'seldom', 'sideline', 'sidelines')

/**
 * Ordered single-word rules, tested on the word's stem (lowercase, a trailing
 * "'s" removed). The first matching rule wins, so the allowed exact forms come
 * before the stems that catch every other form of the same word.
 */
const SINGLE: Array<[RegExp, Rule]> = [
  // Allowed, band-checked evaluation words and absolutes, EXACT forms only (the engine score must support them).
  [/^(?:equal|equals|equality|equali[sz]e|equali[sz]es|equali[sz]ed|equali[sz]ing)$/, { kind: 'band', band: 'equal' }],
  [/^(?:win|wins|winning|won|decisive|decisively|crush|crushes|crushing)$/, { kind: 'win' }],
  [/^(?:lose|loses|losing|lost|busted)$/, { kind: 'lose' }],
  [/^(?:mate|mates|mating|checkmate|checkmates|checkmating)$/, { kind: 'mate' }],
  [/^(?:mated|checkmated)$/, { kind: 'mated' }],
  [/^(?:refute|refutes|refuted|refuting|refutation)$/, { kind: 'refute' }],
  [/^forced$/, { kind: 'forced' }],
  [/^best$/, { kind: 'best' }],
  // Every other form of those stems is unlisted ("equally", "unequal", "winner", "crushed", "crushingly", "loss", "busts").
  [/^(?:(?:un|in)?equal|win(?!g)|won|decisiv|crush|los|bust|refut|(?:check|stale)mat(?!erial))/, { kind: 'unlistedEval' }],
  [/^forc/, { kind: 'never' }], // force, forces, forcing
  [/^trap/, { kind: 'never' }],
  // Unlisted frequency words (after the exact COMMON / RARE words, which are tested first).
  [
    /^(?:popular|unpopular|frequen|infrequen|common|usual|unusual|typical|atypical|normal|rar|seldom|standard|fashion|unfashion|trend|mainstream|regular|routine|theor|occasional|majority|minority|favou?rite)/,
    { kind: 'unlistedFreq' },
  ],
  [
    /^(?:widely|book|books|always|never|sometimes|mostly|generally|everyone|everybody|nobody|(?:grand)?masters?|gms|players?|experts?|professionals?|people|games|least|mainline|mainlines)$/,
    { kind: 'unlistedFreq' },
  ],
  // Unlisted evaluation and move-quality words.
  [
    /^(?:better|wors|advantag|disadvantag|favou?r|prefer|domin|superior|inferior|comfort|unbalanc|imbalanc|unclear|dubious|unsound|playabl|unplayabl|mistak|blunder|inaccura|accura|error|erroneous|draw(?!back)|excellen|brillian|strong|weak|precis|promis|danger|risk|recommend|compensat|optimal|ideal)/,
    { kind: 'unlistedEval' },
  ],
  [
    /^(?:ahead|balanced|level|sound|good|bad|badly|poor|poorly|great|greatest|fine|nice|solid|solidly|correct|correctly|incorrect|incorrectly|wrong|plus|minus|likes|liked|dislikes|pleasant|unpleasant|easier|harder|slight|objectively)$/,
    { kind: 'unlistedEval' },
  ],
]

/**
 * Negators, comparatives, hedges, modals and attempt verbs. A checked word in a
 * sentence that holds any of these is rejected: the band check cannot tell
 * whether the sentence asserts the band ("Black fails to equalise", "far from
 * equal", "has not yet managed to equalise", "3.g3 is more common").
 */
const HEDGES = set(
  'not', 'no', 'never', 'none', 'nothing', 'nobody', 'nowhere', 'neither', 'nor', 'cannot', 'hardly', 'barely', 'scarcely', 'without',
  'less', 'more', 'fewer', 'least', 'far', 'near', 'than', 'rather', 'unless', 'except', 'until', 'almost', 'nearly', 'perhaps', 'maybe',
  'possibly', 'probably', 'likely', 'unlikely', 'arguably', 'seemingly', 'apparently', 'practically', 'virtually', 'somewhat',
  'roughly', 'approximately', 'yet', 'hard', 'easy', 'easily', 'can', 'could', 'may', 'might', 'would', 'should', 'must', 'will',
  'shall', 'try', 'tries', 'tried', 'trying', 'but', 'anything', 'anyone', 'anybody', 'only', 'just', 'even', 'short', 'out', 'away',
  'reach', 'stop', 'stops', 'stopped', 'stopping',
)
const HEDGE_STEMS = /^(?:fail|struggl|lack|avoid|prevent|unabl|refus|deny|deni|escap|miss|attempt|hope|wish|seek|sought|manag|difficult|look|seem|appear|fall|fell)/
/**
 * Goal words: allowed in the vocabulary as plan words ("the plan", "you aim at
 * f7"), but a band-checked word in the same sentence still fails ("Black aims
 * to equalise" says Black is not equal yet).
 */
const GOAL_STEMS = /^(?:aim|plan|intend|want|need)/
/** A negator, hedge, modal, comparative or attempt verb: never in the vocabulary (vocabulary.test.ts). */
export const isNegationOrHedge = (lower: string): boolean => HEDGES.has(lower) || lower.endsWith("n't") || HEDGE_STEMS.test(lower)
const isHedge = (lower: string): boolean => isNegationOrHedge(lower) || GOAL_STEMS.test(lower)

type SideRef = Turn | 'you' | 'other'
const SIDE_WORDS: Record<string, SideRef> = {
  white: 'w', "white's": 'w', black: 'b', "black's": 'b', you: 'you', your: 'you', yours: 'you', "you're": 'you',
  opponent: 'other', opponents: 'other', "opponent's": 'other',
}
const SIDE_NAME: Record<Turn, string> = { w: 'White', b: 'Black' }
const EVAL_SYMBOLS_RE = /[±∓⩲⩱∞]|\+-|-\+|\+\/-|-\/\+|\+=|=\+|[!?]{2}/
/** Non-ASCII characters a note may use: typographic quotes and dashes. */
const TYPOGRAPHIC = set('\u2018', '\u2019', '\u201C', '\u201D', '\u2013', '\u2014')
/** Characters other rules already report (eval symbols, figurines, number signs). */
const REPORTED_ELSEWHERE_RE = /[±∓⩲⩱∞\u2654-\u265F]|\p{N}/u

const ALLOWED_EVAL = 'equal, slightly better, clearly better, big advantage'
const ALLOWED_FREQ = 'most popular, main move/line, common/popular/often/usually/frequently/normally/typically, rare/rarely/uncommon/unusual/seldom/sideline'

// ---- subjects ------------------------------------------------------------------------

interface Subject {
  san: string
  plain: string
  player: Turn
  /** White's view. */
  score: Score | null
  terminal: Terminal | null
  engineRank: number | null
  gapBefore: number | null
  games: number | null
  total: number
  mostGames: boolean
  /** Plain SANs a position-word sentence may name. */
  line: Set<string>
  /** "after Bc4" for messages. */
  where: string
}

const plainOf = (s: string) => s.replace(/[+#]+$/, '')

/** Games of `san` at the position (its packet.explorer.moves entry), or null when the explorer has none. */
function gamesOf(p: Packet, san: string): number | null {
  return p.explorer.moves.find((m) => plainOf(m.san) === plainOf(san))?.games ?? null
}

function mostGames(p: Packet, san: string, games: number | null): boolean {
  if (games === null || games <= 0) return false
  return p.explorer.moves.every((m) => plainOf(m.san) === plainOf(san) || m.games < games)
}

function mainSubject(p: Packet): Subject {
  const pv = p.eval.after.lines[0]?.pv ?? []
  const games = gamesOf(p, p.move.san)
  return {
    san: p.move.san,
    plain: plainOf(p.move.san),
    player: p.move.side === 'white' ? 'w' : 'b',
    score: p.eval.after.lines[0]?.score ?? null,
    terminal: p.eval.after.terminal,
    engineRank: p.move.engineRank,
    gapBefore: p.sharp.before.gapCp,
    games,
    total: p.explorer.total,
    mostGames: mostGames(p, p.move.san, games),
    line: new Set([...p.move.line, p.move.san, ...pv].map(plainOf)),
    where: `after ${p.move.san}`,
  }
}

function altSubject(p: Packet, a: Alternative): Subject {
  const games = gamesOf(p, a.san)
  return {
    san: a.san,
    plain: plainOf(a.san),
    player: p.move.side === 'white' ? 'w' : 'b',
    score: a.eval,
    terminal: a.terminal,
    engineRank: a.engineRank,
    gapBefore: p.sharp.before.gapCp,
    games,
    total: p.explorer.total,
    mostGames: mostGames(p, a.san, games),
    line: new Set([...p.move.line, ...a.line].map(plainOf)),
    where: `after ${a.san}`,
  }
}

type Val = { cp: number } | { mate: 'for' | 'against' } | null

/** The subject's eval from `side`'s view. */
function valueFor(s: Subject, side: Turn): Val {
  if (s.terminal === 'checkmate') return { mate: side === s.player ? 'for' : 'against' }
  if (s.terminal === 'stalemate') return { cp: 0 }
  if (!s.score) return null
  if ('cp' in s.score) return { cp: side === 'w' ? s.score.cp : -s.score.cp }
  if (s.score.mate === 0) return null
  return { mate: s.score.mate > 0 === (side === 'w') ? 'for' : 'against' }
}

function describe(s: Subject): string {
  if (s.terminal) return `the position ${s.where} is ${s.terminal}`
  if (!s.score) return `the packet has no eval ${s.where}`
  if ('cp' in s.score) return `the engine eval ${s.where} is ${s.score.cp >= 0 ? '+' : ''}${s.score.cp} cp (White's view)`
  return `the engine eval ${s.where} is mate in ${Math.abs(s.score.mate)} for ${s.score.mate > 0 ? 'White' : 'Black'}`
}

type Band = 'equal' | 'slight' | 'clear' | 'big' | 'lost' | 'mateFor' | 'mateAgainst'
const BAND_TEXT: Record<Band, string> = {
  equal: `equal (|cp| < ${EVAL_BANDS.equalBelow})`,
  slight: `slightly better (${EVAL_BANDS.slightlyFrom} to ${EVAL_BANDS.clearlyFrom - 1} cp for that side)`,
  clear: `clearly better (${EVAL_BANDS.clearlyFrom} to ${EVAL_BANDS.bigFrom - 1} cp for that side)`,
  big: `big advantage (>= ${EVAL_BANDS.bigFrom} cp or a forced mate for that side)`,
  lost: `big advantage for the other side (<= -${EVAL_BANDS.bigFrom} cp or a forced mate against that side)`,
  mateFor: 'a forced mate for that side',
  mateAgainst: 'a forced mate against that side',
}

function inBand(band: Band, v: Val): boolean {
  if (!v) return false
  const cp = 'cp' in v ? v.cp : null
  const mate = 'mate' in v ? v.mate : null
  switch (band) {
    case 'equal':
      return cp !== null && Math.abs(cp) < EVAL_BANDS.equalBelow
    case 'slight':
      return cp !== null && cp >= EVAL_BANDS.slightlyFrom && cp < EVAL_BANDS.clearlyFrom
    case 'clear':
      return cp !== null && cp >= EVAL_BANDS.clearlyFrom && cp < EVAL_BANDS.bigFrom
    case 'big':
      return cp !== null ? cp >= EVAL_BANDS.bigFrom : mate === 'for'
    case 'lost':
      return cp !== null ? cp <= -EVAL_BANDS.bigFrom : mate === 'against'
    case 'mateFor':
      return mate === 'for'
    case 'mateAgainst':
      return mate === 'against'
  }
}

// ---- matching ------------------------------------------------------------------------

const stemOf = (lower: string) => lower.replace(/'s?$/, '')

/** The rule matched at word i of the sentence and its length in words, or null (not an evaluation or frequency word). */
function match(w: Tok[], i: number): { rule: Rule; len: number } | null {
  const a = stemOf(w[i].lower)
  if (/\d/.test(a)) return null // squares, SAN moves and digits are the lint's job
  const b = w[i + 1] ? stemOf(w[i + 1].lower) : undefined
  if (a === 'slightly' && b === 'better') return { rule: { kind: 'band', band: 'slight' }, len: 2 }
  if (a === 'clearly' && b === 'better') return { rule: { kind: 'band', band: 'clear' }, len: 2 }
  if (a === 'big' && b === 'advantage') return { rule: { kind: 'band', band: 'big' }, len: 2 }
  if (a === 'upper' && b === 'hand') return { rule: { kind: 'unlistedEval' }, len: 2 }
  if (a === 'edge' || a === 'top') return b === 'of' ? { rule: { kind: 'none' }, len: 2 } : { rule: { kind: 'unlistedEval' }, len: 1 }
  if (a === 'most') return b !== undefined && MOST_NEXT.has(b) ? { rule: { kind: 'most' }, len: 2 } : { rule: { kind: 'unlistedFreq' }, len: 1 }
  if (a === 'main') {
    if (b !== undefined && MAIN_MOVE_NEXT.has(b)) return { rule: { kind: 'most' }, len: 2 }
    if (b !== undefined && MAIN_NOT_FREQ.has(b)) return { rule: { kind: 'none' }, len: 2 }
    return { rule: { kind: 'unlistedFreq' }, len: 1 }
  }
  if (a === 'mainline' || a === 'mainlines') return { rule: { kind: 'most' }, len: 1 }
  // "only move" / "only good move" (and reply/choice/...): nothing else may sit between "only" and the noun.
  if (a === 'only') {
    if (b !== undefined && MOVE_NOUNS.has(b)) return { rule: { kind: 'forced' }, len: 2 }
    if (b === 'good' && w[i + 2] && MOVE_NOUNS.has(w[i + 2].lower)) return { rule: { kind: 'forced' }, len: 3 }
  }
  if (COMMON.has(a)) return { rule: { kind: 'common' }, len: 1 }
  if (RARE.has(a)) return { rule: { kind: 'rare' }, len: 1 }
  for (const [re, rule] of SINGLE) if (re.test(a)) return { rule, len: 1 }
  return null
}

/** Words that start a word-rule phrase ("most popular", "main line", "only move", "slightly better", "edge of", ...). */
export const PHRASE_STARTERS: ReadonlySet<string> = set('slightly', 'clearly', 'big', 'upper', 'edge', 'top', 'most', 'main', 'mainline', 'mainlines', 'only')

/** The word-rule class of one lowercase word on its own ("band", "win", "unlistedEval", ...), "phrase" for a phrase starter, or null. */
export function classifyWord(word: string): string | null {
  const lower = word.toLowerCase()
  if (PHRASE_STARTERS.has(stemOf(lower))) return 'phrase'
  const tok: Tok = { kind: 'word', text: lower, lower, start: 0, end: lower.length }
  return match([tok], 0)?.rule.kind ?? null
}

interface Sentence {
  start: number
  end: number
  words: Tok[]
  question: boolean
}

function sentences(text: string): Sentence[] {
  const out: Sentence[] = []
  let cur: Sentence = { start: 0, end: text.length, words: [], question: false }
  for (const t of tokenize(text)) {
    if (t.kind === 'punct' && ['.', '!', '?', ';', ':'].includes(t.text)) {
      cur.end = t.end
      cur.question = t.text === '?'
      out.push(cur)
      cur = { start: t.end, end: text.length, words: [], question: false }
    } else if (t.kind === 'word') cur.words.push(t)
  }
  out.push(cur)
  return out.filter((s) => s.words.length > 0)
}

const CASTLING_RE = /^O-O(?:-O)?[+#]?$/
const codePoint = (ch: string) => `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`

function checkSection(section: string, text: string, subject: Subject | null, you: Turn, out: LintError[]): void {
  const err = (message: string) => out.push({ section, message })
  const resolve = (r: SideRef): Turn => (r === 'you' ? you : r === 'other' ? (you === 'w' ? 'b' : 'w') : r)

  const odd = [...new Set([...text].filter((ch) => ch > '\u007F' && !TYPOGRAPHIC.has(ch) && !REPORTED_ELSEWHERE_RE.test(ch)))]
  if (odd.length > 0) {
    err(
      `non-ASCII characters are not allowed (${odd.map(codePoint).join(', ')}): write plain ASCII letters; homoglyphs, zero-width and ` +
        'other invisible characters could hide a word from the word rules (only the quotes and dashes \u2018 \u2019 \u201C \u201D \u2013 \u2014 are allowed)',
    )
  }
  const sym = EVAL_SYMBOLS_RE.exec(text)
  if (sym) err(`evaluation symbol "${sym[0]}" is not allowed; use the words ${ALLOWED_EVAL}`)
  const moves = moveTokens(text)
  for (const m of moves) if (text[m.end] === '!') err(`"${m.text}!": move annotation marks are evaluations and are not allowed`)

  const unknown = new Set<string>()
  for (const s of sentences(text)) {
    const w = s.words
    const named = moves.filter((m) => m.start >= s.start && m.start < s.end)

    // Pass 1: the word-rule hits and the words they consume.
    const hits: Array<{ at: number; len: number; rule: Rule }> = []
    const consumed = new Set<number>()
    for (let i = 0; i < w.length; ) {
      const mt = match(w, i)
      if (!mt) {
        i++
        continue
      }
      hits.push({ at: i, len: mt.len, rule: mt.rule })
      for (let k = i; k < i + mt.len; k++) consumed.add(k)
      i += mt.len
    }
    // Closed vocabulary: every other plain word must be listed (digits and castling are the lint's).
    w.forEach((t, k) => {
      if (consumed.has(k) || /\d/.test(t.text) || CASTLING_RE.test(t.text)) return
      if (!isVocabularyWord(t.lower)) unknown.add(t.lower)
    })
    const hedge = w.find((t, k) => !consumed.has(k) && isHedge(t.lower))

    /** The side word at k; "White's opponent" / "Black's opponent" is the other side of the NAMED side, not of "you". */
    const sideAt = (k: number): { ref: Turn; word: string } | null => {
      const r = SIDE_WORDS[w[k]?.lower ?? '']
      if (!r) return null
      const owner = k > 0 ? w[k - 1].lower : ''
      if (r === 'other' && (owner === "white's" || owner === "black's")) {
        return { ref: owner === "white's" ? 'b' : 'w', word: `${w[k - 1].text} ${w[k].text}` }
      }
      return { ref: resolve(r), word: w[k].text }
    }
    const sideBefore = (i: number): { ref: Turn; word: string } | null => {
      for (let k = i - 1; k >= 0; k--) {
        const sd = sideAt(k)
        if (sd) return sd
      }
      return null
    }
    const sideAfter = (j: number): { ref: Turn; word: string } | null => {
      if (w[j]?.lower !== 'for') return null
      const n = w[j + 1]?.lower
      if ((n === 'your' || n === "white's" || n === "black's") && sideAt(j + 2)?.word.includes(' ')) return sideAt(j + 2)
      if (n === 'your' && w[j + 2] && SIDE_WORDS[w[j + 2].lower] === 'other') return { ref: resolve('other'), word: `your ${w[j + 2].text}` }
      return sideAt(j + 1)
    }

    // Pass 2: check each hit.
    for (const { at, len, rule } of hits) {
      const phrase = text.slice(w[at].start, w[at + len - 1].end)
      const q = `"${phrase}"`

      if (rule.kind === 'none') continue
      if (rule.kind === 'unlistedEval') {
        err(`${q} is not an allowed evaluation word; the allowed words are ${ALLOWED_EVAL} (D46 bands)`)
        continue
      }
      if (rule.kind === 'unlistedFreq') {
        err(`${q} is not an allowed frequency word; the allowed words are ${ALLOWED_FREQ} (D46 bands)`)
        continue
      }
      if (rule.kind === 'never') {
        err(`${q} cannot be checked against the packet (no engine or explorer fact supports it), so it is never allowed`)
        continue
      }
      if (hedge) {
        err(
          `${q} is in a sentence with "${hedge.text}": negated or comparative (or hedged, conditional) evaluation/frequency wording cannot be checked; ` +
            'state the band directly in a sentence of its own',
        )
        continue
      }
      if (s.question) {
        err(`${q} is in a question: a question does not state the band; state it directly`)
        continue
      }
      if (!subject) {
        err(`${q} cannot be checked: this entry's move has no own search in the packet`)
        continue
      }

      const positionWord = ['band', 'win', 'lose', 'mate', 'mated', 'refute'].includes(rule.kind)
      if (positionWord) {
        const off = named.filter((m) => !subject.line.has(m.plain))
        if (off.length > 0) {
          err(`${q} cannot be bound to ${subject.san}: the sentence also names ${off.map((m) => m.text).join(', ')}, which is not on the ${subject.san} line the eval is for`)
          continue
        }
      } else {
        const off = named.filter((m) => m.plain !== subject.plain)
        if (off.length > 0) {
          err(`${q} cannot be bound to ${subject.san}: the sentence also names ${off.map((m) => m.text).join(', ')}; frequency and move-quality words may only name the move they are about`)
          continue
        }
        const sb = sideBefore(at)
        if (sb && sb.ref !== subject.player) {
          err(`${q} follows "${sb.word}", but ${subject.san} is ${SIDE_NAME[subject.player]}'s move; the word would be about another move`)
          continue
        }
      }

      switch (rule.kind) {
        case 'band':
        case 'win':
        case 'lose':
        case 'mate':
        case 'mated': {
          const band: Band =
            rule.kind === 'band' ? rule.band : rule.kind === 'win' ? 'big' : rule.kind === 'lose' ? 'lost' : rule.kind === 'mate' ? 'mateFor' : 'mateAgainst'
          if (band === 'equal') {
            if (!inBand('equal', valueFor(subject, 'w'))) err(`${q} needs the band ${BAND_TEXT.equal}; ${describe(subject)}`)
            break
          }
          const side = sideAfter(at + len) ?? sideBefore(at)
          if (!side) {
            err(`${q} needs a side (White, Black, you or your opponent) in the same sentence, e.g. "White is ${phrase}" or "${phrase} for Black"`)
            break
          }
          if (!inBand(band, valueFor(subject, side.ref))) {
            err(`${q} for ${SIDE_NAME[side.ref]} (from "${side.word}") needs the band ${BAND_TEXT[band]}; ${describe(subject)}`)
          }
          break
        }
        case 'refute':
          if (!inBand('lost', valueFor(subject, subject.player))) {
            err(`${q}: ${subject.san} counts as refuted only with ${BAND_TEXT.lost} for ${SIDE_NAME[subject.player]}; ${describe(subject)}`)
          }
          break
        case 'best':
          if (subject.engineRank !== 1) err(`${q}: ${subject.san} is not the engine's first line at this position (engine rank ${subject.engineRank ?? 'none'})`)
          break
        case 'forced':
          if (subject.engineRank !== 1 || subject.gapBefore === null || subject.gapBefore < ONLY_MOVE_GAP_CP) {
            err(
              `${q}: ${subject.san} must be the engine's first line and beat the second by >= ${ONLY_MOVE_GAP_CP} cp ` +
                `(engine rank ${subject.engineRank ?? 'none'}, gap ${subject.gapBefore === null ? 'unknown' : subject.gapBefore >= 100_000 ? 'mate' : `${subject.gapBefore} cp`})`,
            )
          }
          break
        case 'most':
        case 'common':
        case 'rare': {
          const g = subject.games
          if (g === null || subject.total <= 0) {
            err(`${q}: the explorer snapshot has no games for ${subject.san} here, so its frequency cannot be checked`)
            break
          }
          const share = `${g} of ${subject.total} games`
          if (rule.kind === 'most' && !subject.mostGames) err(`${q}: ${subject.san} is not the move with the most games here (${share})`)
          if (rule.kind === 'common' && g * 100 < FREQ_BANDS.commonFromPercent * subject.total) {
            err(`${q} needs a share of at least ${FREQ_BANDS.commonFromPercent} %; ${subject.san} has ${share}`)
          }
          if (rule.kind === 'rare' && g * 100 >= FREQ_BANDS.rareBelowPercent * subject.total) {
            err(`${q} needs a share below ${FREQ_BANDS.rareBelowPercent} %; ${subject.san} has ${share}`)
          }
          break
        }
      }
    }
  }
  for (const u of unknown) {
    err(`unknown word "${u}": add it to the vocabulary (src/coach/notes/vocabulary.ts) only if it carries no evaluation, frequency or negation meaning`)
  }
}

/** Word-rule errors of a schema-valid note against its packet (empty when every checked word fits its band). */
export function wordRuleErrors(note: NoteRecord, packet: Packet): LintError[] {
  const out: LintError[] = []
  const you: Turn = packet.move.side === 'white' ? 'w' : 'b'
  const main = mainSubject(packet)
  checkSection('lineIdea', note.lineIdea, main, you, out)
  checkSection('why', note.why, main, you, out)
  checkSection('watchFor', note.watchFor, main, you, out)
  for (const list of ['ifDeviates', 'commonMistakes'] as const) {
    note[list].forEach((e, i) => {
      const alt = packet.alternatives.find((a) => a.san === e.move)
      checkSection(`${list}[${i}]`, e.text, alt ? altSubject(packet, alt) : null, you, out)
    })
  }
  return out
}
