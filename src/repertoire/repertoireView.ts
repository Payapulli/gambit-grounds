/**
 * Repertoire screen view model (T-408): pure functions over the line trees and
 * a ProgressStore. Every number comes from the T-404 functions in strength.ts
 * (item strength, reach-weighted opening strength, displayed rating); nothing
 * is recomputed here. "Today" is passed in as a local date `YYYY-MM-DD`.
 */
import { lookupEcoName } from '../openings/eco'
import type { ProgressStore } from '../progress/store'
import { START_RATING, type ItemState } from '../progress/types'
import { displayRating, itemStrength, openingStrength } from './strength'
import type { Colour, LineItem, LineTree } from './types'

export interface LineRowView {
  key: string
  /** ECO / book name of the position where one exists, else the moves in SAN. */
  name: string
  /** True when `name` is an opening name (so the moves are worth showing next to it). */
  named: boolean
  /** The moves leading to the position, e.g. "1. e4 e5 2. Nc3". */
  moves: string
  /** Item strength 0..100, rounded as shown. */
  strength: number
  /** Local date of the last attempt, or null for a new item. */
  lastSeen: string | null
  /** Local date the item is next due, or null for a new item. */
  nextDue: string | null
  /** Reach weight (tie-break: higher first). */
  w: number
}

export interface OpeningView {
  id: string
  name: string
  colour: Colour
  /** Reach-weighted opening strength 0..100, rounded as shown. */
  strength: number
  /** Opening rating as shown (rounded, never below 100). */
  rating: number
  /** Lines (your decision positions), weakest first, ties by higher reach weight. */
  lines: LineRowView[]
}

/** SAN plies as "1. e4 e5 2. Nc3"; black-first lines (never the case for a tree root) would start "1... ". */
export function formatSanLine(line: readonly string[]): string {
  if (line.length === 0) return 'Starting position'
  return line.map((san, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${san}` : san)).join(' ')
}

export type NameLookup = (fen: string) => string | null

const ecoName: NameLookup = (fen) => lookupEcoName(fen)?.name ?? null

function lineRow(item: LineItem, state: ItemState | undefined, today: string, nameOf: NameLookup): LineRowView {
  const moves = formatSanLine(item.line)
  const opening = nameOf(item.fen)
  return {
    key: item.key,
    name: opening ?? moves,
    named: opening !== null,
    moves,
    strength: Math.round(itemStrength(state, today)),
    lastSeen: state ? state.lastSeen : null,
    nextDue: state ? state.nextDue : null,
    w: item.w,
  }
}

/** Weakest first (by the unrounded strength), ties by higher reach weight, then the tree's own order. */
function compareLines(a: { strength: number; w: number; order: number }, b: { strength: number; w: number; order: number }): number {
  return a.strength - b.strength || b.w - a.w || a.order - b.order
}

export function openingView(tree: LineTree, store: ProgressStore, today: string, nameOf: NameLookup = ecoName): OpeningView {
  const states = store.getItemStates(tree.opening.id)
  const ranked = tree.items.map((item, order) => ({
    order,
    w: item.w,
    strength: itemStrength(states[item.key], today),
    row: lineRow(item, states[item.key], today, nameOf),
  }))
  ranked.sort(compareLines)
  const rating = store.getRatings().openings[tree.opening.id]?.rating ?? START_RATING
  return {
    id: tree.opening.id,
    name: tree.opening.name,
    colour: tree.opening.colour,
    strength: Math.round(openingStrength(tree.items, states, today)),
    rating: displayRating(rating),
    lines: ranked.map((r) => r.row),
  }
}

/** Every opening of `trees` (in their order) with its lines. */
export function repertoireView(trees: readonly LineTree[], store: ProgressStore, today: string, nameOf: NameLookup = ecoName): OpeningView[] {
  return trees.map((t) => openingView(t, store, today, nameOf))
}
