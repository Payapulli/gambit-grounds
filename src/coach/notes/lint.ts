/**
 * Structural lint of one coach note against its fact packet (T-307, D46).
 * Deterministic, board lookups with chess.js only, no engine. The rules are
 * explained in plain English in docs/COACH_NOTES_DESIGN.md; in short:
 *
 * 1. Schema (./schema.ts) first; a note with schema errors is not linted further.
 * 2. The note belongs to the packet: positionKey and move equal the packet's;
 *    every sourceId is the id of an idea or line note attached to the packet.
 * 3. Word limits: lineIdea 40, why 35, watchFor 25, each entry text 30.
 *    A word is a whitespace-separated run holding a letter or digit.
 * 4. Entries: an ifDeviates / commonMistakes move must be a packet alternative
 *    (packet.alternatives: a move with its own fixed-budget search).
 * 5. Text tokens (per section):
 *    - Squares: every letter+digits run must be a real square a1..h8 ("i9",
 *      "e0", "h10" are rejected).
 *    - Digits: allowed only inside squares and SAN moves, and as a move number
 *      ("3." or "3...", followed directly or after one space by a SAN move).
 *      Every other digit is rejected: evals, percentages, years, game counts
 *      and counts of moves ("2 moves"): write counts as words ("two moves").
 *      Non-ASCII digits and number signs ("３", "½") and figurines ("♗") are
 *      rejected outright.
 *    - SAN moves: a token is a move when it is castling, a piece move (Nf3,
 *      Bxc6+), a pawn capture (exd5), a promotion or carries +/#. A BARE pawn
 *      token like "f4" is a SQUARE unless it directly follows a move number
 *      ("3.f4", "3...f5"), an attached ellipsis ("...f5"), a play or reply
 *      verb ("plays f4", "answers f5", "answers with f5"), a possessive
 *      ("Black's h6", but not "your e4 pawn" / "Black's d5 square"), or it
 *      continues such a move in an "and"/"or" list ("plays Nf6 and h6");
 *      then it is a move.
 *    - Every move must be one of the (SAN, position) pairs the packet provides
 *      for that section (see `contexts`), compared without the +/# suffix and
 *      with chess.js disambiguation ("Nge2", not "Ne2" when both knights can
 *      go there). A stated +/# must match chess.js. A move number must be
 *      that move's real number and side ("3." White, "3..." Black).
 *    - Side: a move after "<White|Black|you|opponent> [can/should/...] plays",
 *      after "<side> answers/replies with", or after a possessive ("Black's
 *      Nf6", "your Bc4", "the opponent's Nf6") must be that side's move in a
 *      matching pair. "you" is the side that plays the note's move. The side
 *      carries over an "and"/"or" list ("Black plays Nf6 and Bc4") when the
 *      later move ends the clause or is followed by a word like "then", "in".
 *    - Pieces: "PIECE [is/now/still/sits/...] on/at SQUARE[, SQUARE and
 *      SQUARE]", "PIECE SQUARE" and "SQUARE[, SQUARE and SQUARE] PIECE" (the
 *      c4 bishop, the e4 and d5 pawns) must name a piece of that type on that
 *      square in one of the section's boards (see `contexts`); a stated colour
 *      (White's / Black's / white / black / your / opponent's) must match on
 *      the same board. "SQUARE pawn break(s)/push(es)" is not a piece mention.
 *      "White on f7" / "Black is on f7" (a side, not a piece, on a square) is
 *      rejected.
 */
import { Chess } from 'chess.js'
import type { Square } from 'chess.js'
import type { Alternative, Packet } from './packet'
import { noteSchemaErrors, type NoteRecord } from './schema'

export const WORD_LIMITS = { lineIdea: 40, why: 35, watchFor: 25, entry: 30 } as const

export interface LintError {
  /** 'schema', 'note', 'lineIdea', 'why', 'watchFor', 'ifDeviates[i]', 'commonMistakes[i]' or 'packet'. */
  section: string
  message: string
}

type Turn = 'w' | 'b'

/** A (SAN, position) pair from the packet. */
interface KnownMove {
  /** chess.js SAN, with +/#. */
  san: string
  /** Without +/#. */
  plain: string
  turn: Turn
  moveNumber: number
}

interface Board {
  label: string
  chess: Chess
}

interface Context {
  moves: KnownMove[]
  boards: Board[]
  /** Plain-English list of the boards for messages. */
  boardsText: string
}

// ---- packet contexts ---------------------------------------------------------------

const stripSuffix = (san: string): string => san.replace(/[+#]+$/, '')

/** Replays `sans` from `fen`; returns the pairs and the board after each ply. Illegal moves are reported. */
function replay(fen: string | null, sans: readonly string[], what: string, errs: LintError[]): { moves: KnownMove[]; after: Chess[] } {
  const c = fen === null ? new Chess() : new Chess(fen)
  const moves: KnownMove[] = []
  const after: Chess[] = []
  for (const san of sans) {
    const turn = c.turn()
    const moveNumber = Number(c.fen().split(' ')[5])
    let m
    try {
      m = c.move(san)
    } catch {
      errs.push({ section: 'packet', message: `${what}: ${san} is not legal (packet is inconsistent)` })
      break
    }
    moves.push({ san: m.san, plain: stripSuffix(m.san), turn, moveNumber })
    after.push(new Chess(c.fen()))
  }
  return { moves, after }
}

/**
 * Pairs and boards per section:
 * - base pairs (every section): the moves of the line leading to the position
 *   (packet.move.line), and at the position before the move: the played move,
 *   every explorer move, the first move of each engine line and each
 *   alternative.
 * - lineIdea / why / watchFor: base + the engine lines after the move (each
 *   prefixed by the move) + the engine lines before the move that start with
 *   it. Boards: before and after the move.
 * - an entry for alternative X: base + X's stored line + the engine line before
 *   the move that starts with X. Boards: before the move, and after every ply
 *   of X's stored line (the first is the position after X).
 */
function contexts(packet: Packet, errs: LintError[]): { main: Context; entry: (alt: Alternative) => Context; base: Context } {
  const { fenBefore, fenAfter, san: played, line } = packet.move
  const base: KnownMove[] = []
  base.push(...replay(null, line, 'packet.move.line', errs).moves)
  const firstMoves = [played, ...packet.explorer.moves.map((m) => m.san), ...packet.eval.before.lines.map((l) => l.san), ...packet.alternatives.map((a) => a.san)]
  for (const san of firstMoves) base.push(...replay(fenBefore, [san], `move ${san} at the position before`, errs).moves)

  const before: Board = { label: 'before the move', chess: new Chess(fenBefore) }
  const afterBoard: Board = { label: `after ${played}`, chess: new Chess(fenAfter) }

  const mainMoves = [...base]
  for (const l of packet.eval.after.lines) mainMoves.push(...replay(fenBefore, [played, ...l.pv], `engine line after ${played}`, errs).moves)
  for (const l of packet.eval.before.lines) {
    if (l.pv[0] === played) mainMoves.push(...replay(fenBefore, l.pv, 'engine line before the move', errs).moves)
  }
  const main: Context = { moves: mainMoves, boards: [before, afterBoard], boardsText: `before or after ${played}` }

  const entry = (alt: Alternative): Context => {
    const moves = [...base]
    const r = replay(fenBefore, alt.line, `stored line of ${alt.san}`, errs)
    moves.push(...r.moves)
    for (const l of packet.eval.before.lines) {
      if (l.pv[0] === alt.san) moves.push(...replay(fenBefore, l.pv, `engine line starting with ${alt.san}`, errs).moves)
    }
    const boards: Board[] = [before]
    r.after.forEach((chess, i) => boards.push({ label: i === 0 ? `after ${alt.san}` : `after ${alt.line.slice(0, i + 1).join(' ')}`, chess }))
    return { moves, boards, boardsText: `before the move or along the ${alt.san} line` }
  }

  return { main, entry, base: { moves: base, boards: [before], boardsText: 'before the move' } }
}

// ---- tokens ------------------------------------------------------------------------

export type TokKind = 'num' | 'ellipsis' | 'word' | 'punct'

export interface Tok {
  kind: TokKind
  text: string
  /** Lowercase, curly apostrophe as straight. */
  lower: string
  start: number
  end: number
}

const TOKEN_RE = /O-O-O[+#]?|O-O[+#]?|\d+\.(?:\.\.)?(?!\d)|\.\.\.|[A-Za-z0-9][A-Za-z0-9+#=]*(?:['\u2019][A-Za-z]+)?|\S/g

/** Tokens of a note text (move numbers, ellipses, words, single punctuation marks). Also used by ./words.ts. */
export function tokenize(s: string): Tok[] {
  const out: Tok[] = []
  for (const m of s.matchAll(TOKEN_RE)) {
    const text = m[0]
    const start = m.index ?? 0
    let kind: TokKind = 'punct'
    if (/^\d+\./.test(text)) kind = 'num'
    else if (text === '...') kind = 'ellipsis'
    else if (/^[A-Za-z0-9]/.test(text)) kind = 'word'
    out.push({ kind, text, lower: text.toLowerCase().replace(/\u2019/g, "'"), start, end: start + text.length })
  }
  return out
}

/** SAN as chess.js writes it (shape only), with an optional +/# suffix. */
const SAN_RE = /^(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][1-8](?:=[QRBN])?)([+#]?)$/
const SQUARE_RE = /^[a-h][1-8]$/

const PLAY_VERBS = new Set(['play', 'plays', 'played', 'playing', 'push', 'pushes', 'pushed'])
const REPLY_VERBS = new Set(['answer', 'answers', 'answered', 'reply', 'replies', 'replied', 'respond', 'responds', 'responded', 'meet', 'meets', 'met'])
const FILLERS = new Set([
  'can', 'could', 'should', 'must', 'may', 'might', 'will', 'would', 'often', 'usually', 'normally', 'also', 'then', 'now', 'still', 'to',
  'simply', 'typically', 'later', 'soon', 'sometimes', 'just', 'cannot', "can't", 'not', 'never', 'rarely', 'quickly', 'happily',
  'want', 'wants', 'like', 'likes', 'try', 'tries', 'aim', 'aims', 'prefer', 'prefers', 'need', 'needs', 'hope', 'hopes', 'plan', 'plans',
  'intend', 'intends', 'is', 'are', 'going', 'ready', 'able', 'has', 'have', 'had', 'happy', 'free', 'allowed', 'about',
])
const PIECE_WORDS: Record<string, 'p' | 'n' | 'b' | 'r' | 'q' | 'k'> = {
  pawn: 'p', pawns: 'p', knight: 'n', knights: 'n', bishop: 'b', bishops: 'b', rook: 'r', rooks: 'r', queen: 'q', queens: 'q', king: 'k', kings: 'k',
}
const PIECE_NAME: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }
const NOT_A_PIECE_AFTER_PAWN = new Set(['break', 'breaks', 'push', 'pushes', 'move', 'moves', 'storm', 'storms', 'lever', 'levers'])
/** Copulas and adverbs allowed between a piece (or side) word and on/at: "the knight is now on c4". */
const LINK_WORDS = new Set([
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'stands', 'stand', 'stood', 'standing', 'sits', 'sit', 'sat', 'sitting', 'remains', 'remain',
  'remained', 'stays', 'stay', 'stayed', 'lands', 'land', 'landed', 'placed', 'posted', 'located', 'now', 'still', 'already', 'then', 'also',
  'well', 'firmly', 'currently', 'safely', 'nicely', 'there', 'here', 'right', 'not', 'no', 'longer', 'left',
  // T-308 (T-307 review carry-over): "the knight has landed on c4", "the knight that is on c4", "the bishop which is on c4".
  'has', 'have', 'had', 'that', 'which',
])
/** After a possessive, a bare square followed by one of these words is a square/piece mention, not a pawn move. */
const NOT_A_MOVE_AFTER = new Set(['square', 'squares', 'outpost', 'outposts', 'point', 'points', 'area', 'file', 'diagonal', ...Object.keys(PIECE_WORDS)])
/** Words that may follow the second move of "plays Nf6 and Be7" for the side to carry over to it. */
const LIST_TAIL = new Set(['and', 'or', 'then', 'later', 'next', 'soon', 'too', 'also', 'here', 'there', 'in', 'after', 'before', 'with', 'first', 'again'])
/** Figurine chess symbols. */
const FIGURINE_RE = /[\u2654-\u265F]/u

type SideRef = Turn | 'you' | 'other'
const SUBJECTS: Record<string, SideRef> = { white: 'w', black: 'b', you: 'you', opponent: 'other' }
const POSSESSIVES: Record<string, SideRef> = { "white's": 'w', "black's": 'b', your: 'you', "opponent's": 'other' }
const COLOUR_WORDS: Record<string, SideRef> = { ...POSSESSIVES, white: 'w', black: 'b' }

const SIDE_NAME: Record<Turn, string> = { w: 'White', b: 'Black' }

// ---- section lint ------------------------------------------------------------------

interface Section {
  name: string
  text: string
  limit: number
  ctx: Context
}

function wordCount(s: string): number {
  return s.trim().split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length
}

function lintSection(sec: Section, you: Turn, out: LintError[]): void {
  const err = (message: string) => out.push({ section: sec.name, message })
  const resolve = (r: SideRef): Turn => (r === 'you' ? you : r === 'other' ? (you === 'w' ? 'b' : 'w') : r)

  const words = wordCount(sec.text)
  if (words > sec.limit) err(`${words} words, the limit is ${sec.limit}`)

  // Only ASCII digits are tokenised; any other number character ("３", "½", "²") or figurine ("♗") is rejected outright.
  const oddDigits = [...new Set([...sec.text].filter((ch) => /\p{N}/u.test(ch) && !/[0-9]/.test(ch)))]
  if (oddDigits.length > 0) err(`non-ASCII digits or number signs are not allowed (${oddDigits.join(' ')})`)
  const figurines = [...new Set([...sec.text].filter((ch) => FIGURINE_RE.test(ch)))]
  if (figurines.length > 0) err(`figurine symbols are not allowed; write moves in SAN letters (${figurines.join(' ')})`)

  const { toks, isWord, beforeConnector, numberOf, blackByEllipsis, kind, continues } = scan(sec.text, err)
  lintMoves()
  lintPieces()

  function lintMoves(): void {
  // Moves: in the packet's pairs, right number, right side.
  const sideOf = new Map<number, { side: SideRef; phrase: string }>()
  for (const [i, k] of kind) {
    if (k !== 'move') continue
    const t = toks[i]
    const m = SAN_RE.exec(t.text)!
    const plain = m[1]
    const suffix = m[2]
    let cands = sec.ctx.moves.filter((x) => x.plain === plain)
    if (cands.length === 0) {
      err(`"${t.text}" is not a legal move in this section's positions (not the played move, an explorer move or a move of the packet's engine/alternative lines)`)
      continue
    }
    if (suffix) {
      cands = cands.filter((x) => x.san.endsWith(suffix))
      if (cands.length === 0) {
        err(`"${t.text}": ${plain} does not give ${suffix === '#' ? 'mate' : 'check'} there`)
        continue
      }
    }
    const num = numberOf.get(i)
    if (num) {
      const c2 = cands.filter((x) => x.moveNumber === num.n && x.turn === num.turn)
      if (c2.length === 0) {
        const real = cands.map((x) => `${x.moveNumber}${x.turn === 'w' ? '.' : '...'}${x.plain}`)
        err(`"${num.text}${t.text}": wrong move number or side (the packet has ${[...new Set(real)].join(', ')})`)
        continue
      }
      cands = c2
    }
    if (blackByEllipsis.has(i)) {
      const c2 = cands.filter((x) => x.turn === 'b')
      if (c2.length === 0) {
        err(`"...${t.text}": ${plain} is White's move, not Black's`)
        continue
      }
      cands = c2
    }
    // Side attribution, looked up before the move number / ellipsis.
    const j = num || blackByEllipsis.has(i) ? i - 2 : i - 1
    let side: SideRef | null = null
    let phrase = ''
    if (isWord(j) && POSSESSIVES[toks[j].lower]) {
      side = POSSESSIVES[toks[j].lower]
      phrase = toks[j].text
    } else {
      let v = -1
      if (isWord(j) && (PLAY_VERBS.has(toks[j].lower) || REPLY_VERBS.has(toks[j].lower))) v = j
      else if (isWord(j) && toks[j].lower === 'with' && isWord(j - 1) && REPLY_VERBS.has(toks[j - 1].lower)) v = j - 1
      if (v >= 0) {
        let s = v - 1
        while (isWord(s) && FILLERS.has(toks[s].lower)) s--
        if (isWord(s) && SUBJECTS[toks[s].lower]) {
          side = SUBJECTS[toks[s].lower]
          phrase = sec.text.slice(toks[s].start, toks[v].end)
        }
      }
    }
    if (!side && continues.has(i)) {
      const from = sideOf.get(continues.get(i)!)
      if (from) {
        side = from.side
        phrase = `${from.phrase} ... and`
      }
    }
    if (side) sideOf.set(i, { side, phrase })
    if (side) {
      const turn = resolve(side)
      if (!cands.some((x) => x.turn === turn)) {
        err(`"${phrase} ${t.text}": ${plain} is ${SIDE_NAME[turn === 'w' ? 'b' : 'w']}'s move there, not ${SIDE_NAME[turn]}'s`)
      }
    }
  }
  }

  function lintPieces(): void {
  const isSquare = (i: number) => kind.get(i) === 'square'

  // A side (not a piece) on a square: "White on f7", "Black is on f7".
  toks.forEach((t, i) => {
    if (!isWord(i) || (t.lower !== 'white' && t.lower !== 'black')) return
    let k = i + 1
    while (isWord(k) && LINK_WORDS.has(toks[k].lower)) k++
    if (isWord(k) && (toks[k].lower === 'on' || toks[k].lower === 'at') && isSquare(k + 1)) {
      err(`"${sec.text.slice(t.start, toks[k + 1].end)}": names a side, not a piece, on a square`)
    }
  })

  // Pieces on squares.
  toks.forEach((t, i) => {
    if (!isWord(i)) return
    const piece = PIECE_WORDS[t.lower]
    if (!piece) return
    const squares: number[] = []
    let start = i
    // "PIECE [is/now/still/...] on|at SQUARE[, SQUARE and SQUARE]"
    let on = i + 1
    while (isWord(on) && LINK_WORDS.has(toks[on].lower)) on++
    if (isWord(on) && (toks[on].lower === 'on' || toks[on].lower === 'at') && isSquare(on + 1)) {
      let k = on + 1
      squares.push(k)
      for (;;) {
        let n = k + 1
        if (toks[n] && toks[n].text === ',') n++
        if (isWord(n) && (toks[n].lower === 'and' || toks[n].lower === 'or')) n++
        if (n > k + 1 && isSquare(n)) {
          squares.push(n)
          k = n
        } else break
      }
    } else if (isSquare(i + 1)) {
      squares.push(i + 1)
    }
    // "SQUARE[, SQUARE and SQUARE] PIECE": "the c4 bishop", "the e4 and d5 pawns".
    if (isSquare(i - 1) && !(piece === 'p' && isWord(i + 1) && NOT_A_PIECE_AFTER_PAWN.has(toks[i + 1].lower))) {
      let k = i - 1
      squares.push(k)
      for (;;) {
        const b = beforeConnector(k)
        if (b < 0 || !isSquare(b)) break
        squares.push(b)
        k = b
      }
      start = k
    }
    if (squares.length === 0) return
    const colourTok = toks[start - 1]
    const colourRef = colourTok && colourTok.kind === 'word' ? COLOUR_WORDS[colourTok.lower] : undefined
    const colour = colourRef ? resolve(colourRef) : null
    for (const si of squares) {
      const sq = toks[si].text as Square
      const what = `${colourTok && colourRef ? `${colourTok.text} ` : ''}${PIECE_NAME[piece]} on ${sq}`
      const typed = sec.ctx.boards.filter((b) => b.chess.get(sq)?.type === piece)
      if (typed.length === 0) {
        const there = sec.ctx.boards.map((b) => {
          const p = b.chess.get(sq)
          return `${b.label}: ${p ? `${p.color === 'w' ? 'white' : 'black'} ${PIECE_NAME[p.type]}` : 'empty'}`
        })
        err(`"${what}": no ${PIECE_NAME[piece]} on ${sq} ${sec.ctx.boardsText} (${there.join('; ')})`)
      } else if (colour && !typed.some((b) => b.chess.get(sq)?.color === colour)) {
        err(`"${what}": the ${PIECE_NAME[piece]} on ${sq} is ${SIDE_NAME[colour === 'w' ? 'b' : 'w']}'s, not ${SIDE_NAME[colour]}'s`)
      }
    }
  })
  }
}

/** A SAN move named in a note text, as the lint classifies it (bare pawn tokens only when a trigger makes them moves). */
export interface MoveToken {
  text: string
  /** SAN without +/#. */
  plain: string
  start: number
  end: number
}

/** The move tokens of `text`, with exactly the lint's classification (./words.ts binds eval words with it). */
export function moveTokens(text: string): MoveToken[] {
  const { toks, kind } = scan(text, () => {})
  const out: MoveToken[] = []
  for (const [i, k] of kind) {
    if (k !== 'move') continue
    const t = toks[i]
    out.push({ text: t.text, plain: SAN_RE.exec(t.text)![1], start: t.start, end: t.end })
  }
  return out
}

/** Tokenises `text` and classifies each word token as a move or a square (digit errors go to `err`). */
function scan(text: string, err: (message: string) => void) {
  const toks = tokenize(text)
  const isWord = (i: number) => i >= 0 && i < toks.length && toks[i].kind === 'word'
  /** Index of the token before a ", " / "and" / "or" / ", and" connector ending at i - 1, or -1. */
  const beforeConnector = (i: number): number => {
    let k = i - 1
    if (isWord(k) && (toks[k].lower === 'and' || toks[k].lower === 'or')) k--
    if (k >= 0 && toks[k].text === ',') k--
    return k < i - 1 ? k : -1
  }

  // Move numbers and ellipses bind to the SAN token right after them.
  const numberOf = new Map<number, { n: number; turn: Turn; text: string }>()
  const blackByEllipsis = new Set<number>()
  toks.forEach((t, i) => {
    if (t.kind === 'num') {
      const next = toks[i + 1]
      const gap = next ? text.slice(t.end, next.start) : ''
      if (next && next.kind === 'word' && SAN_RE.test(next.text) && (gap === '' || gap === ' ')) {
        numberOf.set(i + 1, { n: Number(t.text.replace(/\.+$/, '')), turn: t.text.endsWith('...') ? 'b' : 'w', text: t.text })
      } else {
        err(`stray number "${t.text}": a move number must be followed by a move (only move numbers, squares and moves may contain digits)`)
      }
    } else if (t.kind === 'ellipsis') {
      const next = toks[i + 1]
      if (next && next.kind === 'word' && next.start === t.end && SAN_RE.test(next.text)) blackByEllipsis.add(i + 1)
    }
  })

  // Classify word tokens: move, square or (rejected) other digits.
  const kind = new Map<number, 'move' | 'square'>()
  /** Moves introduced by a play/reply verb or a possessive, or continuing such a move in an "and"/"or" list. */
  const listed = new Set<number>()
  /** List continuation: move index -> the earlier move of the list it continues. */
  const continues = new Map<number, number>()
  const listTailOk = (i: number) => !isWord(i + 1) || LIST_TAIL.has(toks[i + 1].lower)
  const bareSquare = (i: number) => isWord(i) && SQUARE_RE.test(toks[i].text)
  /** Token i starts "SQ[, SQ][and SQ] <square/piece noun>" ("your e4 pawn", "White's d4 and e4 pawns"). */
  const squaresThenNoun = (i: number): boolean => {
    let k = i
    for (;;) {
      let n = k + 1
      if (toks[n] && toks[n].text === ',') n++
      if (isWord(n) && (toks[n].lower === 'and' || toks[n].lower === 'or')) n++
      if (n > k + 1 && bareSquare(n)) k = n
      else break
    }
    return isWord(k + 1) && NOT_A_MOVE_AFTER.has(toks[k + 1].lower)
  }
  toks.forEach((t, i) => {
    if (t.kind !== 'word') return
    const m = SAN_RE.exec(t.text)
    if (m) {
      const j = numberOf.has(i) || blackByEllipsis.has(i) ? i - 2 : i - 1
      const prev = isWord(j) ? toks[j].lower : ''
      const byVerb = PLAY_VERBS.has(prev) || REPLY_VERBS.has(prev) || (prev === 'with' && isWord(j - 1) && REPLY_VERBS.has(toks[j - 1].lower))
      const byPossessive = !!POSSESSIVES[prev] && !(SQUARE_RE.test(t.text) && squaresThenNoun(i))
      const s = j + 1
      const k = isWord(s - 1) && (toks[s - 1].lower === 'and' || toks[s - 1].lower === 'or') ? beforeConnector(s) : -1
      const byList = k >= 0 && listed.has(k) && listTailOk(i)
      if (byVerb || byPossessive) listed.add(i)
      if (byList) {
        listed.add(i)
        continues.set(i, k)
      }
      if (SQUARE_RE.test(t.text)) {
        kind.set(i, numberOf.has(i) || blackByEllipsis.has(i) || byVerb || byPossessive || byList ? 'move' : 'square')
      } else kind.set(i, 'move')
      return
    }
    if (!/\d/.test(t.text)) return
    const bad = [...t.text.matchAll(/[a-z]\d+/g)].map((x) => x[0]).filter((sq) => !SQUARE_RE.test(sq))
    if (bad.length > 0) err(`"${t.text}" names a square that does not exist (${bad.join(', ')})`)
    else if (/^\d+$/.test(t.text)) err(`stray number "${t.text}": write counts as words; evals, percentages, years and game counts are not allowed`)
    else err(`"${t.text}" is not a square or a SAN move (stray digits)`)
  })

  return { toks, isWord, beforeConnector, numberOf, blackByEllipsis, kind, continues }
}

// ---- note lint ---------------------------------------------------------------------

/** Every structural problem of `x` (a note) against `packet`; empty when the note passes. */
export function lintNote(x: unknown, packet: Packet): LintError[] {
  const schema = noteSchemaErrors(x)
  if (schema.length > 0) return schema.map((message) => ({ section: 'schema', message }))
  const note = x as NoteRecord
  const out: LintError[] = []

  if (note.positionKey !== packet.positionKey) out.push({ section: 'note', message: `positionKey "${note.positionKey}" is not the packet's "${packet.positionKey}"` })
  if (note.move !== packet.move.san) out.push({ section: 'note', message: `move ${note.move} is not the packet's move ${packet.move.san}` })
  const attached = new Set(packet.internal.sources.map((s) => s.ownerId))
  for (const id of note.sourceIds) {
    if (!attached.has(id)) out.push({ section: 'note', message: `sourceId "${id}" is not an idea or line note attached to this packet` })
  }

  const ctx = contexts(packet, out)
  const you: Turn = packet.move.side === 'white' ? 'w' : 'b'
  lintSection({ name: 'lineIdea', text: note.lineIdea, limit: WORD_LIMITS.lineIdea, ctx: ctx.main }, you, out)
  lintSection({ name: 'why', text: note.why, limit: WORD_LIMITS.why, ctx: ctx.main }, you, out)
  lintSection({ name: 'watchFor', text: note.watchFor, limit: WORD_LIMITS.watchFor, ctx: ctx.main }, you, out)

  for (const list of ['ifDeviates', 'commonMistakes'] as const) {
    note[list].forEach((e, i) => {
      const section = `${list}[${i}]`
      const alt = packet.alternatives.find((a) => a.san === e.move)
      if (!alt) {
        const ex = packet.explorer.moves.find((m) => m.san === e.move)
        let why = 'it is not an alternative in the packet'
        if (e.move === packet.move.san) why = 'it is the note\'s own move'
        else if (ex) why = `the explorer lists it (${ex.games} games) but it has no own search (sub-entry) in the packet`
        out.push({ section, message: `entry for ${e.move} not allowed: ${why}` })
      }
      lintSection({ name: section, text: e.text, limit: WORD_LIMITS.entry, ctx: alt ? ctx.entry(alt) : ctx.base }, you, out)
    })
  }
  return out
}
