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
 */
import { Chess } from 'chess.js'
import type { EngineView, Eval } from './classify'
import { lintNote, type LintError } from './notes/lint'
import type { Alternative, Packet, RecordedLine, Terminal } from './notes/packet'
import type { NoteRecord } from './notes/schema'
import { wordRuleErrors } from './notes/words'
import type { Score } from '../engine/uci'
import type { Sentence, TemplateId } from './templates'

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
      after: { depth: null, terminal: terminalOf(played.after), lines: recordedLine(played.after, ctx.after) },
    },
    explorer: { database: 'none', inTree: false, total: 0, moves: [] },
    alternatives,
    sharp: { before: noSharp, after: noSharp },
    internal: { sources: [] },
  }
  return packet as unknown as Packet
}

const FILLER = 'The engine line follows.'

/** Every lint and word-rule error of one coach-tone sentence in the context of the played move. */
export function coachToneErrors(s: Sentence, ctx: ToneContext): LintError[] {
  const packet = tonePacket(ctx)
  const alt = ALT_SUBJECT.has(s.templateId)
  if (alt && packet.alternatives.length === 0) return [{ section: 'note', message: `${s.templateId} needs the engine's better move` }]
  const note: NoteRecord = {
    schemaVersion: 1,
    positionKey: packet.positionKey,
    move: packet.move.san,
    lineIdea: FILLER,
    why: alt ? FILLER : s.text,
    watchFor: FILLER,
    ifDeviates: alt ? [{ move: packet.alternatives[0].san, text: s.text }] : [],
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
