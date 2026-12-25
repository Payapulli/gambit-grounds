/**
 * Runtime lookups over the curated coach notes (T-312, D46). The notes are
 * written at build time and checked by `npm run notes:validate`; nothing is
 * generated here. Rejected notes are never shown (draft and approved are).
 */
import caroKann from '../../data/coach/notes/caro-kann.json'
import kid from '../../data/coach/notes/kid.json'
import vienna from '../../data/coach/notes/vienna.json'
import { loadIdeas, loadLineNotes } from '../ideas/load'
import type { Source } from '../ideas/schema'
import { marginFor } from './margins'
import type { NoteEntry, NoteRecord } from './notes/schema'

/** FEN without the move counters (position, side, castling, en passant). */
const key = (fen: string): string => fen.split(' ').slice(0, 4).join(' ')

const FILES: readonly { notes: unknown }[] = [vienna, kid, caroKann]

let cache: readonly NoteRecord[] | null = null

/** Every shown coach note (status is not "rejected"). */
export function loadCoachNotes(): readonly NoteRecord[] {
  if (cache) return cache
  cache = Object.freeze(FILES.flatMap((f) => (f.notes as NoteRecord[]).filter((n) => n.status !== 'rejected')))
  return cache
}

/** What the feedback card shows for the move played from `fenBefore`. */
export interface CoachCard {
  /** The line's long-term idea (same text on every note of the position). */
  lineIdea: string
  /** Set when the played move has its own note. */
  why: string | null
  watchFor: string | null
  /** Set when the played move is an alternative named by a note of this position. */
  ifDeviates: string | null
  /** For ifDeviates: the noted move(s) this move deviates from. */
  deviatesFrom: string[]
  /** Typical mistakes instead of the played move (own note only), each with its eval margin (T-413, D50). */
  commonMistakes: CommonMistake[]
  sources: Source[]
}

export interface CommonMistake {
  move: string
  text: string
  /** Signed pawn value of (the note move minus this try) for the mover, e.g. "+1.7"; null when there is none. */
  margin: string | null
}

/** The notes of one position, in file order. */
function notesAt(fen: string, notes: readonly NoteRecord[]): NoteRecord[] {
  const k = key(fen)
  return notes.filter((n) => n.positionKey === k)
}

/** The position's long-term idea (shown before you move), or null when the position has no note. */
export function lineIdeaFor(fen: string, notes: readonly NoteRecord[] = loadCoachNotes()): string | null {
  return notesAt(fen, notes)[0]?.lineIdea ?? null
}

/** Sources behind a position's notes (ideas and line notes named in sourceIds), de-duplicated by URL. */
export function sourcesForNotes(notes: readonly NoteRecord[]): Source[] {
  const ids = new Set(notes.flatMap((n) => n.sourceIds))
  if (ids.size === 0) return []
  const owners = [...loadIdeas(), ...loadLineNotes()].filter((o) => ids.has(o.id))
  const seen = new Set<string>()
  const out: Source[] = []
  for (const o of owners) {
    for (const s of o.sources) {
      if (seen.has(s.url)) continue
      seen.add(s.url)
      out.push(s)
    }
  }
  return out
}

export function sourcesForPosition(fen: string, notes: readonly NoteRecord[] = loadCoachNotes()): Source[] {
  return sourcesForNotes(notesAt(fen, notes))
}

/** The move's own note text (why, watchFor) for `san` from `fenBefore`, or null when that move has no note (T-426, Review). */
export function moveNoteText(fenBefore: string, san: string, notes: readonly NoteRecord[] = loadCoachNotes()): { why: string; watchFor: string } | null {
  const norm = (s: string) => s.replace(/[+#]$/, '')
  const own = notesAt(fenBefore, notes).find((n) => norm(n.move) === norm(san))
  return own ? { why: own.why, watchFor: own.watchFor } : null
}

/** The card for `san` played from `fenBefore`, or null when the position has no coach note. */
export function coachCardFor(fenBefore: string, san: string, notes: readonly NoteRecord[] = loadCoachNotes()): CoachCard | null {
  const here = notesAt(fenBefore, notes)
  if (here.length === 0) return null
  const norm = (s: string) => s.replace(/[+#]$/, '')
  const own = here.find((n) => norm(n.move) === norm(san))
  const hits: { note: NoteRecord; entry: NoteEntry }[] = []
  for (const n of here) {
    if (n === own) continue
    const entry = n.ifDeviates.find((e) => norm(e.move) === norm(san))
    if (entry) hits.push({ note: n, entry })
  }
  if (own) {
    // The move's own note, plus (T-312 review) what the sibling notes of this position say about choosing it instead of theirs.
    return {
      lineIdea: own.lineIdea,
      why: own.why,
      watchFor: own.watchFor,
      ifDeviates: hits[0]?.entry.text ?? null,
      deviatesFrom: hits.map((h) => h.note.move),
      commonMistakes: own.commonMistakes.map((e) => ({ move: e.move, text: e.text, margin: marginFor(own.positionKey, own.move, e.move) })),
      sources: sourcesForNotes([own]),
    }
  }
  if (hits.length === 0) {
    return { lineIdea: here[0].lineIdea, why: null, watchFor: null, ifDeviates: null, deviatesFrom: [], commonMistakes: [], sources: sourcesForNotes(here) }
  }
  return {
    lineIdea: here[0].lineIdea,
    why: null,
    watchFor: null,
    // Notes of one position name the same alternative; show the first entry.
    ifDeviates: hits[0].entry.text,
    deviatesFrom: hits.map((h) => h.note.move),
    commonMistakes: [],
    sources: sourcesForNotes(here),
  }
}
