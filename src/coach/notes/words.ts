/**
 * Evaluation, absolute and frequency word rules for coach notes (T-308, D46).
 * Deterministic: reads only the note's own fact packet. The bands and the
 * binding rule are recorded in docs/DECISIONS.md ("D46 word bands (T-308)")
 * and explained in docs/COACH_NOTES_DESIGN.md.
 *
 * SUBJECT of a section (what an eval/frequency word is about):
 * - lineIdea / why / watchFor: the note's move. Eval = the packet's eval of the
 *   position after the move (eval.after); line = the moves leading to the
 *   position + the move + the engine's best line after it.
 * - an ifDeviates / commonMistakes entry: that entry's move X (a packet
 *   alternative). Eval = X's own fixed-budget search (alternative.eval /
 *   terminal); line = the moves leading to the position + X's stored line.
 * Packet evals are White's view; a side's value is the eval from that side's
 * view (negated for Black). "you" / "your" is the side that plays the NOTE's
 * move (also in entries: the entry move is played by the same side), "your
 * opponent" the other side.
 *
 * BINDING (conservative; reject rather than guess). Words are matched per
 * sentence (split at . ! ? ; :, move numbers are not boundaries).
 * - Position words (equal, slightly better, clearly better, big advantage and
 *   the absolutes win/lose/decisive/crushing/busted/refute): every move the
 *   sentence names must be on the subject's line; otherwise the word could be
 *   about another position and the sentence is rejected.
 * - Move words (frequency words, "best", "forced", "only move"): the sentence
 *   may name no move other than the subject move, and the nearest side word
 *   before the word must not be the subject's opponent.
 * - Side: "better" / "advantage" / win / lose words need a side: "for SIDE"
 *   right after the phrase, else the nearest side word before it in the
 *   sentence (White, Black, White's, Black's, you, your, opponent, ...). No
 *   side -> rejected. "refute" needs none: it is about the subject move's
 *   player.
 * - A checked word with a negation or comparative in the three words before
 *   it (not, no, never, less, more, without, isn't, ...) is rejected: the
 *   band check could not tell what is meant.
 */
import type { Score } from '../../engine/uci'
import { SHARP_MIN_GAP_CP } from '../coachDetectors'
import { moveTokens, tokenize, type LintError, type Tok } from './lint'
import type { Alternative, Packet, Terminal } from './packet'
import type { NoteRecord } from './schema'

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

// ---- word lists ----------------------------------------------------------------------

const set = (...w: string[]) => new Set(w)
const EQUAL = set('equal', 'equals', 'equality', 'equalise', 'equalises', 'equalised', 'equalising', 'equalize', 'equalizes', 'equalized', 'equalizing', 'equally')
const WIN = set('win', 'wins', 'winning', 'won', 'winner', 'winners', 'decisive', 'decisively', 'crushing', 'crush', 'crushes', 'crushed')
const LOSE = set('lose', 'loses', 'losing', 'lost', 'loser', 'losers', 'busted')
const REFUTE = set('refute', 'refutes', 'refuted', 'refuting', 'refutation', 'refutations')
/** Absolutes no packet fact can support: always rejected. */
const NEVER = set('trap', 'traps', 'trapped', 'trapping', 'force', 'forces', 'forcing')
const COMMON = set('popular', 'common', 'commonly', 'often', 'frequent', 'frequently', 'usual', 'usually', 'normally', 'typically')
const RARE = set('rare', 'rarely', 'uncommon', 'unusual', 'seldom', 'sideline', 'sidelines')
const MOST_NEXT = set('popular', 'common', 'played', 'frequent', 'usual', 'often')
const MAIN_NEXT = set('move', 'line', 'lines')
const UNLISTED_FREQ = set('sometimes', 'occasionally', 'mostly', 'generally', 'fashionable', 'unpopular', 'frequency', 'popularity')
const UNLISTED_EVAL = set(
  'better', 'worse', 'worst', 'advantage', 'advantages', 'advantageous', 'disadvantage', 'disadvantages', 'favourable', 'favorable',
  'unfavourable', 'unfavorable', 'superior', 'inferior', 'preferable', 'comfortable', 'comfortably', 'balanced', 'level', 'unclear',
  'dubious', 'sound', 'unsound', 'playable', 'mistake', 'mistakes', 'blunder', 'blunders', 'blundered', 'inaccuracy', 'inaccuracies',
  'inaccurate', 'error', 'errors', 'draw', 'draws', 'drawn', 'drawish', 'excellent', 'brilliant', 'strongest', 'weakest',
)
const QUALITY = set('good', 'bad', 'strong', 'weak', 'poor', 'great', 'fine', 'nice', 'solid', 'accurate', 'precise')
const MOVE_NOUNS = set('move', 'moves', 'reply', 'replies', 'choice', 'choices', 'option', 'options', 'continuation')
const NEGATORS = set(
  'not', 'no', 'never', 'hardly', 'barely', 'neither', 'nor', 'cannot', "can't", "isn't", "aren't", "wasn't", "weren't", "doesn't",
  "don't", "didn't", "won't", "shouldn't", 'less', 'more', 'without', 'nothing',
)
type SideRef = Turn | 'you' | 'other'
const SIDE_WORDS: Record<string, SideRef> = {
  white: 'w', "white's": 'w', black: 'b', "black's": 'b', you: 'you', your: 'you', yours: 'you', "you're": 'you',
  opponent: 'other', opponents: 'other', "opponent's": 'other',
}
const SIDE_NAME: Record<Turn, string> = { w: 'White', b: 'Black' }
const EVAL_SYMBOLS_RE = /[±∓⩲⩱∞]|\+-|-\+|\+\/-|-\/\+|\+=|=\+|[!?]{2}/

const ALLOWED_EVAL = 'equal, slightly better, clearly better, big advantage'
const ALLOWED_FREQ = 'most popular, common/popular/often/usually, rarely played/rare'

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

function mostGames(p: Packet, san: string, games: number | null): boolean {
  if (games === null || games <= 0) return false
  return p.explorer.moves.every((m) => plainOf(m.san) === plainOf(san) || m.games < games)
}

function mainSubject(p: Packet): Subject {
  const pv = p.eval.after.lines[0]?.pv ?? []
  const games = p.explorer.played?.games ?? null
  return {
    san: p.move.san,
    plain: plainOf(p.move.san),
    player: p.move.side === 'white' ? 'w' : 'b',
    score: p.eval.after.eval,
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
  const games = a.explorer?.games ?? null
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

type Band = 'equal' | 'slight' | 'clear' | 'big' | 'lost'
const BAND_TEXT: Record<Band, string> = {
  equal: `equal (|cp| < ${EVAL_BANDS.equalBelow})`,
  slight: `slightly better (${EVAL_BANDS.slightlyFrom} to ${EVAL_BANDS.clearlyFrom - 1} cp for that side)`,
  clear: `clearly better (${EVAL_BANDS.clearlyFrom} to ${EVAL_BANDS.bigFrom - 1} cp for that side)`,
  big: `big advantage (>= ${EVAL_BANDS.bigFrom} cp or a forced mate for that side)`,
  lost: `big advantage for the other side (<= -${EVAL_BANDS.bigFrom} cp or a forced mate against that side)`,
}

function inBand(band: Band, v: Val): boolean {
  if (!v) return false
  const cp = 'cp' in v ? v.cp : null
  switch (band) {
    case 'equal':
      return cp !== null && Math.abs(cp) < EVAL_BANDS.equalBelow
    case 'slight':
      return cp !== null && cp >= EVAL_BANDS.slightlyFrom && cp < EVAL_BANDS.clearlyFrom
    case 'clear':
      return cp !== null && cp >= EVAL_BANDS.clearlyFrom && cp < EVAL_BANDS.bigFrom
    case 'big':
      return cp !== null ? cp >= EVAL_BANDS.bigFrom : (v as { mate: string }).mate === 'for'
    case 'lost':
      return cp !== null ? cp <= -EVAL_BANDS.bigFrom : (v as { mate: string }).mate === 'against'
  }
}

// ---- matching ------------------------------------------------------------------------

type Rule =
  | { kind: 'band'; band: Exclude<Band, 'lost'> }
  | { kind: 'win' | 'lose' | 'refute' | 'forced' | 'best' | 'most' | 'common' | 'rare' }
  | { kind: 'never' | 'unlistedEval' | 'unlistedFreq' }

/** The rule matched at word i of the sentence and its length in words, or null. */
function match(w: Tok[], i: number): { rule: Rule; len: number } | null {
  const a = w[i].lower
  const b = w[i + 1]?.lower
  if (a === 'slightly' && b === 'better') return { rule: { kind: 'band', band: 'slight' }, len: 2 }
  if (a === 'clearly' && b === 'better') return { rule: { kind: 'band', band: 'clear' }, len: 2 }
  if (a === 'big' && b === 'advantage') return { rule: { kind: 'band', band: 'big' }, len: 2 }
  if (a === 'upper' && b === 'hand') return { rule: { kind: 'unlistedEval' }, len: 2 }
  if (a === 'most' && b !== undefined && MOST_NEXT.has(b)) return { rule: { kind: 'most' }, len: 2 }
  if (a === 'main' && b !== undefined && MAIN_NEXT.has(b)) return { rule: { kind: 'most' }, len: 2 }
  if (a === 'mainline') return { rule: { kind: 'most' }, len: 1 }
  if (a === 'only') {
    for (let k = 1; k <= 3 && i + k < w.length; k++) if (MOVE_NOUNS.has(w[i + k].lower)) return { rule: { kind: 'forced' }, len: k + 1 }
  }
  if (QUALITY.has(a) && b !== undefined && MOVE_NOUNS.has(b)) return { rule: { kind: 'unlistedEval' }, len: 2 }
  if (a === 'edge') return b === 'of' ? null : { rule: { kind: 'unlistedEval' }, len: 1 }
  if (EQUAL.has(a)) return { rule: { kind: 'band', band: 'equal' }, len: 1 }
  if (WIN.has(a)) return { rule: { kind: 'win' }, len: 1 }
  if (LOSE.has(a)) return { rule: { kind: 'lose' }, len: 1 }
  if (REFUTE.has(a)) return { rule: { kind: 'refute' }, len: 1 }
  if (a === 'forced') return { rule: { kind: 'forced' }, len: 1 }
  if (a === 'best') return { rule: { kind: 'best' }, len: 1 }
  if (NEVER.has(a)) return { rule: { kind: 'never' }, len: 1 }
  if (COMMON.has(a)) return { rule: { kind: 'common' }, len: 1 }
  if (RARE.has(a)) return { rule: { kind: 'rare' }, len: 1 }
  if (UNLISTED_FREQ.has(a)) return { rule: { kind: 'unlistedFreq' }, len: 1 }
  if (UNLISTED_EVAL.has(a)) return { rule: { kind: 'unlistedEval' }, len: 1 }
  return null
}

interface Sentence {
  start: number
  end: number
  words: Tok[]
}

function sentences(text: string): Sentence[] {
  const out: Sentence[] = []
  let cur: Sentence = { start: 0, end: text.length, words: [] }
  for (const t of tokenize(text)) {
    if (t.kind === 'punct' && ['.', '!', '?', ';', ':'].includes(t.text)) {
      cur.end = t.end
      out.push(cur)
      cur = { start: t.end, end: text.length, words: [] }
    } else if (t.kind === 'word') cur.words.push(t)
  }
  out.push(cur)
  return out.filter((s) => s.words.length > 0)
}

function checkSection(section: string, text: string, subject: Subject | null, you: Turn, out: LintError[]): void {
  const err = (message: string) => out.push({ section, message })
  const resolve = (r: SideRef): Turn => (r === 'you' ? you : r === 'other' ? (you === 'w' ? 'b' : 'w') : r)

  const sym = EVAL_SYMBOLS_RE.exec(text)
  if (sym) err(`evaluation symbol "${sym[0]}" is not allowed; use the words ${ALLOWED_EVAL}`)
  const moves = moveTokens(text)
  for (const m of moves) if (text[m.end] === '!') err(`"${m.text}!": move annotation marks are evaluations and are not allowed`)

  for (const s of sentences(text)) {
    const w = s.words
    const named = moves.filter((m) => m.start >= s.start && m.start < s.end)
    const sideBefore = (i: number): { ref: Turn; word: string } | null => {
      for (let k = i - 1; k >= 0; k--) {
        const r = SIDE_WORDS[w[k].lower]
        if (r) return { ref: resolve(r), word: w[k].text }
      }
      return null
    }
    const sideAfter = (j: number): { ref: Turn; word: string } | null => {
      if (w[j]?.lower !== 'for') return null
      const n = w[j + 1]?.lower
      if (n === 'your' && w[j + 2] && SIDE_WORDS[w[j + 2].lower] === 'other') return { ref: resolve('other'), word: `your ${w[j + 2].text}` }
      const r = n ? SIDE_WORDS[n] : undefined
      return r ? { ref: resolve(r), word: w[j + 1].text } : null
    }

    let i = 0
    while (i < w.length) {
      const mt = match(w, i)
      if (!mt) {
        i++
        continue
      }
      const { rule, len } = mt
      const phrase = text.slice(w[i].start, w[i + len - 1].end)
      const at = i
      i += len
      const q = `"${phrase}"`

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
      const neg = w.slice(Math.max(0, at - 3), at).find((t) => NEGATORS.has(t.lower))
      if (neg) {
        err(`${q} after "${neg.text}": negated or comparative evaluation/frequency wording cannot be checked; state the band directly`)
        continue
      }
      if (!subject) {
        err(`${q} cannot be checked: this entry's move has no own search in the packet`)
        continue
      }

      const positionWord = rule.kind === 'band' || rule.kind === 'win' || rule.kind === 'lose' || rule.kind === 'refute'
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
        case 'lose': {
          const band: Band = rule.kind === 'band' ? rule.band : rule.kind === 'win' ? 'big' : 'lost'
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
