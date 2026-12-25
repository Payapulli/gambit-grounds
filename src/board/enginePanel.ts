/**
 * Pure text helpers for the Analysis panel (T-302). No React, no engine:
 * the depth is the one the shown lines were searched to, the engine name is
 * the one the engine reported in its UCI `id name` line.
 */

/** Header text: 'depth=18 | Stockfish 19 Lite WASM'; the parts that are not known are left out. */
export function formatDepthHeader(depth: number | null, engineName: string | null): string {
  const parts: string[] = []
  if (depth !== null && Number.isFinite(depth) && depth > 0) parts.push(`depth=${Math.floor(depth)}`)
  if (engineName !== null && engineName.trim() !== '') parts.push(engineName.trim())
  return parts.join(' | ')
}

/** Opening strip text: the ECO name, 'Starting Position' at ply 0, or a note when the position is unnamed. */
export function openingStripText(ply: number, ecoName: string | null): string {
  if (ply === 0) return 'Starting Position'
  return ecoName ?? 'No named opening yet'
}

export const ANALYSIS_KEY = 'gambit-grounds.analysis'

/** The Analysis switch is on unless the user switched it off. */
export function parseAnalysisPref(value: string | null): boolean {
  return value !== 'off'
}

export const PANEL_TABS = ['analysis', 'explore'] as const
export type PanelTab = (typeof PANEL_TABS)[number]

/** The tab reached from `current` by an arrow, Home or End key; null for other keys. Wraps around. */
export function nextTab(current: PanelTab, key: string): PanelTab | null {
  const i = PANEL_TABS.indexOf(current)
  const n = PANEL_TABS.length
  if (key === 'ArrowRight') return PANEL_TABS[(i + 1) % n]
  if (key === 'ArrowLeft') return PANEL_TABS[(i + n - 1) % n]
  if (key === 'Home') return PANEL_TABS[0]
  if (key === 'End') return PANEL_TABS[n - 1]
  return null
}
