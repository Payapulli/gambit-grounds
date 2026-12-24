/**
 * Ideas data format, version 1 (T-209). One file per opening:
 * `data/ideas/<opening>.json`. The format is documented in
 * docs/ARCHITECTURE.md ("Ideas layer"); `validateIdeasFile` in ./validate.ts
 * is the executable definition and every rule below is enforced there.
 *
 * Everything an idea says must be backed by a verbatim quote from an allowed
 * source (M2 Source rules, docs/milestones/M2-coach-brain.md). This file only
 * defines the shape; it contains no opening content.
 */

export const IDEAS_SCHEMA_VERSION = 1

/** Max words in a source quote (M2 Source rules). */
export const MAX_QUOTE_WORDS = 25

export type Side = 'white' | 'black'

/** What a source backs: the plan statement, the off-plan list, or a line note. */
export type Supports = 'plan' | 'offPlan' | 'lineNote'

export interface Source {
  /**
   * An allowed page only: a Wikipedia revision permalink (must contain
   * `oldid=<digits>`), a lichess.org `/opening` or `/study` page, or a
   * chess.com `/article/` or `/openings/` page. https only.
   */
  url: string
  /** Verbatim text from the page, at most MAX_QUOTE_WORDS words. */
  quote: string
  /** Date the page was read, `YYYY-MM-DD`. */
  accessed: string
  /** Who wrote the text (e.g. "Wikipedia contributors"). */
  attribution: string
  /** Licence note (e.g. "CC BY-SA 4.0"). */
  licence: string
  supports: Supports
}

/** Parameters of a detector call; the shape is checked by the detector. */
export type DetectorParams = Record<string, unknown>

export interface DetectorRef {
  /** A key of the registry in ./registry.ts. */
  id: string
  params: DetectorParams
}

/**
 * A concrete move in SAN. Version 1 supports only concrete moves, so the app
 * can match them exactly and the engine sanity harness can check them.
 */
export interface MovePattern {
  san: string
  /** Optional short text; must not go beyond the idea's quotes. */
  note?: string
}

export interface Example {
  fen: string
  /** Where the position comes from (cited line, dataset row, game). */
  origin: string
}

export interface Idea {
  /** Unique within the file, kebab-case. */
  id: string
  opening: string
  /** null when the idea applies to the whole opening. */
  variation: string | null
  /** The side whose plan this is. */
  side: Side
  /** When the idea applies: a detector over the board. */
  detector: DetectorRef
  /** Plain-English plan; must not go beyond the quotes of sources supporting `plan`. */
  plan: string
  /** Typical on-plan moves. Each positive example must allow at least one. */
  onPlan: MovePattern[]
  /** Typical off-plan moves; non-empty only if a source supports `offPlan`. */
  offPlan: MovePattern[]
  /** At least one source, and at least one that supports `plan`. */
  sources: Source[]
  examples: {
    /** Positions where the detector fires (at least one). */
    positive: Example[]
    /** Positions where the detector does not fire (at least one). */
    negative: Example[]
  }
}

/** Only where a source says so: what to do if the opponent deviates. */
export interface Deviation {
  /** The opponent's reply to `nextMove` (SAN, legal in the position after it). */
  san: string
  note: string
}

/**
 * A short note for a key position of a covered main line: the idea behind
 * the next move and, only where the source says so, what to do if the
 * opponent deviates.
 */
export interface LineNote {
  id: string
  opening: string
  variation: string | null
  /** SAN moves from the initial position; must reach `fen`. */
  moves: string[]
  /** The position the note is shown in. */
  fen: string
  /** The move the note explains, legal in `fen`; null if the note is general. */
  nextMove: string | null
  note: string
  /** Opponent replies to `nextMove` (legal after it) with what to do. */
  deviations: Deviation[]
  /** At least one source that supports `lineNote`. */
  sources: Source[]
}

export interface IdeasFile {
  schemaVersion: typeof IDEAS_SCHEMA_VERSION
  opening: string
  ideas: Idea[]
  lineNotes: LineNote[]
}
