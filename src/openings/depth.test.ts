/**
 * Book-depth report (T-205): `npm run explorer:depth`.
 * Plies-in-book for the sample lines in data/fixtures/depth-lines.json, with
 * the MVP baseline (the Vienna-only book of data/openings/vienna.json) next to
 * the new explorer-snapshot numbers.
 */
import { describe, expect, it } from 'vitest'
import { Game, START_FEN } from '../chess/game'
import { viennaBook } from './book'
import { explorerBook, pliesInExplorer } from './explorer'
import fixture from '../../data/fixtures/depth-lines.json'

interface SampleLine {
  tree: 'vienna' | 'kid'
  label: string
  san: string
}
const lines = fixture.lines as SampleLine[]

/** Plies of the line that stay in the MVP Vienna book. */
function pliesInMvpBook(sans: string[]): number {
  const g = new Game(START_FEN)
  let plies = 0
  for (const san of sans) {
    const before = g.fen()
    const r = viennaBook.reportMove(before, san)
    if (r.status !== 'in-book') break
    g.move(san)
    plies++
  }
  return plies
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

describe('book depth report', () => {
  const rows = lines.map((l) => {
    const sans = l.san.split(' ')
    return { ...l, sans, baseline: pliesInMvpBook(sans), now: pliesInExplorer(explorerBook, sans) }
  })

  it('has at least 10 sample lines covering both trees', () => {
    expect(rows.length).toBeGreaterThanOrEqual(10)
    expect(rows.filter((r) => r.tree === 'vienna').length).toBeGreaterThanOrEqual(5)
    expect(rows.filter((r) => r.tree === 'kid').length).toBeGreaterThanOrEqual(5)
  })

  it('every sample line is legal', () => {
    for (const r of rows) {
      const g = new Game(START_FEN)
      for (const san of r.sans) expect(g.move(san), `${r.label}: ${san}`).not.toBeNull()
    }
  })

  it('reports depths and the median increases over the MVP baseline', () => {
    const table = rows
      .map((r) => `${r.tree.padEnd(6)} ${String(r.baseline).padStart(2)} -> ${String(r.now).padStart(2)}  (${r.sans.length} plies)  ${r.label}`)
      .join('\n')
    const base = median(rows.map((r) => r.baseline))
    const now = median(rows.map((r) => r.now))
    const perTree = (t: string) => `${t}: median ${median(rows.filter((r) => r.tree === t).map((r) => r.baseline))} -> ${median(rows.filter((r) => r.tree === t).map((r) => r.now))}`
    console.log(`BOOK DEPTH (plies in book, MVP baseline -> explorer snapshot)\n${table}\nmedian overall: ${base} -> ${now}; ${perTree('vienna')}; ${perTree('kid')}`)
    expect(now).toBeGreaterThan(base)
    for (const r of rows) expect(r.now).toBeGreaterThanOrEqual(r.baseline)
  })

  it('goes at least 12 plies deep in the main lines of both trees', () => {
    expect(Math.max(...rows.filter((r) => r.tree === 'vienna').map((r) => r.now))).toBeGreaterThanOrEqual(12)
    expect(Math.max(...rows.filter((r) => r.tree === 'kid').map((r) => r.now))).toBeGreaterThanOrEqual(12)
  })
})
