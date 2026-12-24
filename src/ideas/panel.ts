/**
 * What the "Ideas in this position" panel and the "Line note" strip show for a
 * position (T-213). Pure lookups over the validated ideas data; nothing is
 * generated here.
 */
import { Chess } from 'chess.js'
import { loadIdeas, loadLineNotes } from './load'
import { runDetector } from './registry'
import type { Idea, LineNote } from './schema'

/** The panel shows at most this many ideas. */
export const PANEL_MAX_IDEAS = 3

/** FEN without the move counters (position, side, castling, en passant). */
const key = (fen: string): string => fen.split(' ').slice(0, 4).join(' ')

/**
 * Ideas whose detector fires on `fen`, for either side. The side to move comes
 * first, then more specific (variation-bound) ideas; capped at PANEL_MAX_IDEAS.
 */
export function ideasForPanel(fen: string, ideas: readonly Idea[] = loadIdeas()): Idea[] {
  const mover = new Chess(fen).turn() === 'w' ? 'white' : 'black'
  const hits = ideas.filter((i) => runDetector(i.detector, fen))
  return hits
    .map((idea, n) => ({ idea, n }))
    .sort(
      (a, b) =>
        Number(a.idea.side !== mover) - Number(b.idea.side !== mover) ||
        Number(a.idea.variation === null) - Number(b.idea.variation === null) ||
        a.n - b.n,
    )
    .map((x) => x.idea)
    .slice(0, PANEL_MAX_IDEAS)
}

/** The line note for this exact position, or null. */
export function lineNoteFor(fen: string, notes: readonly LineNote[] = loadLineNotes()): LineNote | null {
  const k = key(fen)
  return notes.find((n) => key(n.fen) === k) ?? null
}
