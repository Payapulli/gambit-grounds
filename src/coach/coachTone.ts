/**
 * Coach-tone check for the card's fallback sentences (T-313).
 *
 * The detect.* and tactic.* templates (src/coach/templates.ts) are written in
 * the coach voice, so they must pass the same structural lint (T-307,
 * ./notes/lint.ts) and word rules (T-308, ./notes/words.ts: closed vocabulary,
 * eval and frequency bands, negation rule) as a curated coach note. This
 * module builds a minimal fact packet for one played move from the engine
 * views the session already has, wraps a sentence in a note and returns every
 * lint and word-rule error. Used by unit tests over the golden positions and
 * the T-313 positions; nothing here runs in the app.
 *
 * Where a sentence goes in the note (which decides what the lint binds it to):
 * - sentences about the position after the played move (every detect.*
 *   sentence, allows-mate, hanging, only-defender, pinned-defender,
 *   capture-threat) are linted as the note's `why` (subject: the played move,
 *   its eval after the move, the engine reply line);
 * - sentences about the engine's better move (misses-mate, missed-capture)
 *   are linted as an `ifDeviates` entry for that move (subject: the better
 *   move with the engine's evaluation before the played move and its line),
 *   exactly as a note names an alternative move.
 * - T-412: the eval-swing sentence (engine.no-tactic) is linted as `why` too;
 *   its two evaluation tokens are checked against the engine views first and
 *   then removed, so every other word meets the same lint and word rules.
 *   The packet's after-move lines start with a chess.js mate in one when the
 *   engine's first move is not one (see `afterLines`).
 */
import { Chess } from 'chess.js'
import { toPov, type EngineView, type Eval } from './classify'
import { swingEval } from './explain'
import { mateInOneMoves } from './facts'
import { lintNote, type LintError } from './notes/lint'
import type { Alternative, Packet, RecordedLine, Terminal } from './notes/packet'
import type { NoteRecord } from './notes/schema'
import { wordRuleErrors } from './notes/words'
import type { Score } from '../engine/uci'
import { swingText, type Sentence, type SwingEval, type TemplateId } from './templates'

/** The eval-swing sentence (T-412): coach voice, linted by coachToneErrors with its two evaluations checked as slots. */
export const SWING_TEMPLATE: TemplateId = 'engine.no-tactic'

/** Template families written in the coach voice and checked by the lint. */
export function isCoachToneTemplate(id: TemplateId): boolean {
  return id.startsWith('detect.') || id.startsWith('tactic.')
}

/** Templates whose subject is the engine's better move (linted as an entry for it). */
const ALT_SUBJECT: ReadonlySet<TemplateId> = new Set(['tactic.misses-mate', 'tactic.missed-capture'])

export interface ToneContext {
  /** SAN moves from the initial position to fenBefore, or [] when the position is given by FEN only. */
  line: string[]
  fenBefore: string
  /** Played move, SAN. */
  san: string
  before: EngineView
  after: EngineView
}

function toScore(e: Eval): Score | null {
  if ('cp' in e) return { cp: e.cp }
  if ('mate' in e) return { mate: e.mate }
  return null
}

function terminalOf(fen: string): Terminal | null {
  const c = new Chess(fen)
  return c.isCheckmate() ? 'checkmate' : c.isStalemate() ? 'stalemate' : null
}

function recordedLine(fen: string, view: EngineView): RecordedLine[] {
  if (!view.bestMove || view.pv.length === 0) return []
  const score = toScore(view.eval)
  if (!score) return []
  const white = new Chess(fen).turn() === 'w'
  const scoreStm: Score = 'cp' in score ? { cp: white ? score.cp : -score.cp } : { mate: white ? score.mate : -score.mate }
  return [{ uci: view.bestMove.uci, san: view.bestMove.san, score, scoreStm, pv: [...view.pv] }]
}

/**
 * The after-move lines of the packet: the engine's line, preceded (T-412) by a
 * chess.js-verified mate in one when the engine's first move is not one. A
 * mate in one is a proven best reply with the exact score "mate in 1 for the
 * side to move", so the lint can bind a "has a mate in one with X" sentence to
 * it; a move that does not mate is never added.
 */
function afterLines(fenAfter: string, view: EngineView): RecordedLine[] {
  const lines = recordedLine(fenAfter, view)
  const mates = mateInOneMoves(fenAfter)
  if (mates.length === 0 || (lines[0] && mates.includes(lines[0].san))) return lines
  const m = new Chess(fenAfter).move(mates[0])
  const white = new Chess(fenAfter).turn() === 'w'
  return [{ uci: m.lan, san: m.san, scoreStm: { mate: 1 }, score: { mate: white ? 1 : -1 }, pv: [m.san] }, ...lines]
}

/** A minimal fact packet with the fields the lint and word rules read. */
export function tonePacket(ctx: ToneContext): Packet {
  const c = new Chess(ctx.fenBefore)
  const played = c.move(ctx.san)
  const best = ctx.before.bestMove
  const alternatives: Alternative[] = []
  if (best && best.uci !== played.lan) {
    const afterBest = new Chess(ctx.fenBefore)
    afterBest.move({ from: best.uci.slice(0, 2), to: best.uci.slice(2, 4), ...(best.uci.length > 4 ? { promotion: best.uci[4] } : {}) })
    alternatives.push({
      san: best.san,
      uci: best.uci,
      engineRank: 1,
      eval: toScore(ctx.before.eval),
      terminal: terminalOf(afterBest.fen()),
      line: ctx.before.pv.length > 0 ? [...ctx.before.pv] : [best.san],
    })
  }
  const noSharp = { sharp: false, forcingMoves: [], gapCp: null }
  const packet = {
    schemaVersion: 1,
    positionKey: ctx.fenBefore.split(' ').slice(0, 4).join(' '),
    move: {
      san: played.san,
      uci: played.lan,
      side: played.color === 'w' ? 'white' : 'black',
      fenBefore: ctx.fenBefore,
      fenAfter: played.after,
      line: [...ctx.line],
      engineRank: best && best.uci === played.lan ? 1 : null,
    },
    eval: {
      before: { depth: null, terminal: null, lines: recordedLine(ctx.fenBefore, ctx.before) },
      after: { depth: null, terminal: terminalOf(played.after), lines: afterLines(played.after, ctx.after) },
    },
    explorer: { database: 'none', inTree: false, total: 0, moves: [] },
    alternatives,
    sharp: { before: noSharp, after: noSharp },
    internal: { sources: [] },
  }
  return packet as unknown as Packet
}

const FILLER = 'The engine line follows.'

const sameEval = (a: SwingEval | undefined, b: SwingEval): boolean =>
  a !== undefined && ('cp' in a ? 'cp' in b && a.cp === b.cp : 'mate' in b && a.mate === b.mate)

/**
 * The eval-swing sentence (engine.no-tactic, T-412): its two evaluations are
 * slots, checked here against the engine views (mover's view, eval-bar
 * format); only those exact tokens are then removed from the text, so the rest
 * of the sentence goes through the unchanged lint and word rules. Any other
 * number stays in the text and is rejected by the lint's digit rule.
 */
function swingSlots(s: Sentence, ctx: ToneContext): { errors: LintError[]; text: string } {
  const mover = new Chess(ctx.fenBefore).turn()
  const before = swingEval(toPov(ctx.before.eval, mover))
  const after = swingEval(toPov(ctx.after.eval, mover))
  if (!before || !after) return { errors: [{ section: 'why', message: 'eval swing: the engine views have no swing (checkmate on the board)' }], text: s.text }
  const given = (s.inputs as { swing?: { before: SwingEval; after: SwingEval } }).swing
  const errors: LintError[] = []
  if (!given || !sameEval(given.before, before) || !sameEval(given.after, after)) {
    errors.push({ section: 'why', message: `eval swing inputs do not match the engine (${swingText(before)} to ${swingText(after)})` })
  }
  let text = s.text
  for (const tok of [swingText(before), swingText(after)]) {
    const esc = tok.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')
    text = text.replace(new RegExp(`(^|\\s)${esc}(?=[\\s.,;:]|$)`, 'g'), '$1')
  }
  return { errors, text }
}

/** Every lint and word-rule error of one coach-tone sentence in the context of the played move. */
export function coachToneErrors(s: Sentence, ctx: ToneContext): LintError[] {
  if (s.templateId === SWING_TEMPLATE) {
    const { errors, text } = swingSlots(s, ctx)
    return [...errors, ...lintText(text, false, s.templateId, ctx)]
  }
  return lintText(s.text, ALT_SUBJECT.has(s.templateId), s.templateId, ctx)
}

/** Lint one sentence text as the note's `why` (alt = false) or as an ifDeviates entry for the engine's better move. */
function lintText(text: string, alt: boolean, templateId: TemplateId, ctx: ToneContext): LintError[] {
  const packet = tonePacket(ctx)
  if (alt && packet.alternatives.length === 0) return [{ section: 'note', message: `${templateId} needs the engine's better move` }]
  const note: NoteRecord = {
    schemaVersion: 1,
    positionKey: packet.positionKey,
    move: packet.move.san,
    lineIdea: FILLER,
    why: alt ? FILLER : text,
    watchFor: FILLER,
    ifDeviates: alt ? [{ move: packet.alternatives[0].san, text }] : [],
    commonMistakes: [],
    sourceIds: [],
    generator: { model: 'template', date: '2026-12-25' },
    packetHash: '0'.repeat(64),
    contentHash: '0'.repeat(64),
    status: 'draft',
  }
  const lint = lintNote(note, packet)
  if (lint.some((e) => e.section === 'schema')) return lint
  return [...lint, ...wordRuleErrors(note, packet)]
}
