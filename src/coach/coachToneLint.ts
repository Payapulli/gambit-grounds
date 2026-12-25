/**
 * Runs the coach-tone template sentences of one move explanation through the
 * coach-note lint and word rules (T-313 acceptance: src/coach/notes/lint.ts,
 * words.ts and the closed vocabulary of vocabulary.ts). Used by unit tests
 * (src/coach/coachTone.test.ts, explain.golden.test.ts); never at runtime.
 *
 * Each sentence is placed in a one-note test record against a minimal packet
 * built only from the data the card itself used: the position, the move, the
 * engine view before (its best move and line) and after (best reply, line).
 * A 'main' sentence is the note's `why` (about the move played: board before
 * and after it, the engine line after it); an 'entry' sentence is an
 * ifDeviates entry for the engine's better move (its stored line = the
 * engine's line before the move, eval = the eval before the move). Nothing is
 * added to the packet that the card did not have, so a sentence that names a
 * move, piece or band the data does not support fails here.
 */
import { Chess } from 'chess.js'
import type { Score } from '../engine/uci'
import type { EngineView, Eval } from './classify'
import type { MoveExplanation, MoveExplanationInput } from './explain'
import { lintNote, type LintError } from './notes/lint'
import type { Packet } from './notes/packet'
import type { NoteRecord } from './notes/schema'
import { wordRuleErrors } from './notes/words'
import { COACH_TONE_TEMPLATES, type TemplateId } from './templates'

export interface ToneInput {
  fenBefore: string
  move: MoveExplanationInput['move']
  before: EngineView
  after: EngineView
}

export interface ToneResult {
  templateId: TemplateId
  text: string
  section: 'main' | 'entry'
  errors: LintError[]
}

const HASH = '0'.repeat(64)
/** Text for the sections a check does not use (in the closed vocabulary, no checked words). */
const FILLER = 'A move.'

function toScore(e: Eval): Score | null {
  if ('cp' in e) return { cp: e.cp }
  if ('mate' in e) return { mate: e.mate }
  return null
}

function terminalOf(fen: string): 'checkmate' | 'stalemate' | null {
  const c = new Chess(fen)
  return c.isCheckmate() ? 'checkmate' : c.isStalemate() ? 'stalemate' : null
}

/** The minimal packet for one move (see the module comment). */
export function tonePacket(i: ToneInput): Packet {
  const played = new Chess(i.fenBefore).move(i.move)
  const best = i.before.bestMove
  const bestIsPlayed = best !== null && best.uci === played.lan
  const sb = toScore(i.before.eval)
  const sa = toScore(i.after.eval)
  const bestLine = i.before.pv.length > 0 ? i.before.pv : best ? [best.san] : []
  const reply = i.after.bestMove
  const replyLine = i.after.pv.length > 0 ? i.after.pv : reply ? [reply.san] : []
  const altTerminal = best && !bestIsPlayed ? terminalOf(new Chess(i.fenBefore).move(best.san).after) : null
  const packet = {
    positionKey: i.fenBefore.split(' ').slice(0, 4).join(' '),
    move: {
      san: played.san,
      uci: played.lan,
      side: played.color === 'w' ? 'white' : 'black',
      fenBefore: i.fenBefore,
      fenAfter: played.after,
      line: [],
      engineRank: bestIsPlayed ? 1 : null,
    },
    eval: {
      before: { depth: null, terminal: null, lines: best && sb ? [{ uci: best.uci, san: best.san, scoreStm: sb, score: sb, pv: bestLine }] : [] },
      after: {
        depth: null,
        terminal: terminalOf(played.after),
        lines: reply && sa ? [{ uci: reply.uci, san: reply.san, scoreStm: sa, score: sa, pv: replyLine }] : [],
      },
    },
    explorer: { database: 'none', inTree: false, total: 0, moves: [] },
    alternatives: best && !bestIsPlayed ? [{ san: best.san, uci: best.uci, engineRank: 1, eval: sb, terminal: altTerminal, line: bestLine }] : [],
    internal: { sources: [] },
    sharp: { before: { sharp: false, forcingMoves: [], gapCp: null }, after: { sharp: false, forcingMoves: [], gapCp: null } },
  }
  return packet as unknown as Packet
}

function noteFor(p: Packet, text: string, section: 'main' | 'entry'): NoteRecord {
  return {
    schemaVersion: 1,
    positionKey: p.positionKey,
    move: p.move.san,
    lineIdea: FILLER,
    why: section === 'main' ? text : FILLER,
    watchFor: FILLER,
    ifDeviates: section === 'entry' && p.alternatives[0] ? [{ move: p.alternatives[0].san, text }] : [],
    commonMistakes: [],
    sourceIds: [],
    generator: { model: 'template', date: '2026-12-25' },
    packetHash: HASH,
    contentHash: HASH,
    status: 'draft',
  }
}

/** Lint + word-rule errors for every coach-tone sentence of `e` (data and status lines are skipped by design, templates.ts DATA_TEMPLATES). */
export function coachToneErrors(i: ToneInput, e: Pick<MoveExplanation, 'sentences'>): ToneResult[] {
  const packet = tonePacket(i)
  const out: ToneResult[] = []
  for (const s of e.sentences) {
    const section = COACH_TONE_TEMPLATES[s.templateId]
    if (!section) continue
    const note = noteFor(packet, s.text, section)
    const errors =
      section === 'entry' && packet.alternatives.length === 0
        ? [{ section: 'ifDeviates[0]', message: 'no engine better move to bind this sentence to' }]
        : [...lintNote(note, packet), ...wordRuleErrors(note, packet)]
    out.push({ templateId: s.templateId, text: s.text, section, errors })
  }
  return out
}
