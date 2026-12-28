/**
 * Colours of the repertoire map (T-702, M5b). Pure: no React, no store.
 *
 * Bands (owner-changeable design call): green >= 70, amber 40-69, red < 40,
 * grey = no data. Three colour modes:
 *  - drilled:  how well you know the line from Daily Lines (item strengths of
 *              the node and everything below it, reach-weighted); grey while
 *              none of those items has been drilled.
 *  - real:     the T-701 real-game health (already aggregated down the tree).
 *  - combined: the mean of the two where both exist, else the one that
 *              exists, else grey.
 */
import type { ItemState } from '../progress/types'
import { itemStrength } from './strength'
import type { LineTree } from './types'

export type ColourMode = 'combined' | 'drilled' | 'real'
export const COLOUR_MODES: readonly { mode: ColourMode; label: string; help: string }[] = [
  { mode: 'combined', label: 'Combined', help: 'Average of how well you drill a line and how well you play it in real games.' },
  { mode: 'drilled', label: 'Drilled', help: 'How well you know the line from Daily Lines.' },
  { mode: 'real', label: 'Real games', help: 'How closely you follow the line in your Chess.com games.' },
]

export type Band = 'green' | 'amber' | 'red' | 'grey'
export const BAND_LABEL: Readonly<Record<Band, string>> = {
  green: 'Solid (70+)',
  amber: 'Shaky (40-69)',
  red: 'Weak (under 40)',
  grey: 'No data',
}

export const GREEN_MIN = 70
export const AMBER_MIN = 40

export function bandOf(value: number | null): Band {
  if (value === null) return 'grey'
  if (value >= GREEN_MIN) return 'green'
  if (value >= AMBER_MIN) return 'amber'
  return 'red'
}

/**
 * Drilled value of every requested node: reach-weighted mean strength of the
 * decision positions of its subtree (never-drilled ones count 0), or null
 * when none of them has been drilled yet.
 */
export function drilledValue(tree: LineTree, key: string, states: Readonly<Record<string, ItemState>>, today: string): number | null {
  const seen = new Set<string>()
  const stack = [key]
  let sw = 0
  let sws = 0
  let attempted = false
  while (stack.length > 0) {
    const k = stack.pop() as string
    if (seen.has(k)) continue
    seen.add(k)
    const n = tree.nodes[k]
    if (!n) continue
    if (n.yours && n.main !== null) {
      const state = states[k]
      if (state) attempted = true
      sw += n.w
      sws += n.w * itemStrength(state, today)
    }
    for (const m of n.moves) if (!m.repeats) stack.push(m.to)
  }
  if (!attempted) return null
  return sw > 0 ? sws / sw : 0
}

/** The value the colour is taken from, by mode (null = no data). */
export function combine(mode: ColourMode, drilled: number | null, real: number | null): number | null {
  if (mode === 'drilled') return drilled
  if (mode === 'real') return real
  if (drilled !== null && real !== null) return (drilled + real) / 2
  return drilled ?? real
}

export function nodeColour(mode: ColourMode, drilled: number | null, real: number | null): { value: number | null; band: Band } {
  const value = combine(mode, drilled, real)
  return { value, band: bandOf(value) }
}
