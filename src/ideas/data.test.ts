import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { validateIdeasFile } from './validate'

/**
 * Every real ideas file (data/ideas/*.json) must pass the validator,
 * including detector checks on its positive and negative examples. Until the
 * first ideas task (T-210) adds a file, the list is empty.
 */
/**
 * SAN moves named by an example's origin: "initial position" gives [], and
 * "after 1.e4 e5 2.Nc3 ..." gives the moves up to the first "(" or ";".
 * null when the origin names no move list.
 */
function originMoves(origin: string): string[] | null {
  if (/^initial position\b/.test(origin)) return []
  const m = /^after ([^(;]+)/.exec(origin)
  if (!m) return null
  return m[1]
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/^\d+\.(\.\.)?/, ''))
    .filter(Boolean)
}

const DIR = fileURLToPath(new URL('../../data/ideas/', import.meta.url))
const FILES = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.endsWith('.json')).sort() : []

describe('data/ideas files', () => {
  it('lists only .json files from data/ideas', () => {
    for (const f of FILES) expect(f).toMatch(/^[a-z0-9-]+\.json$/)
  })
  for (const f of FILES) {
    it(`${f} is valid under schema version 1`, () => {
      const r = validateIdeasFile(JSON.parse(readFileSync(join(DIR, f), 'utf8')))
      expect(r.ok ? [] : r.errors).toEqual([])
    })
  }
  for (const f of FILES) {
    it(`${f}: every example position is reached by replaying the moves in its origin (no hand-typed positions)`, () => {
      const d = JSON.parse(readFileSync(join(DIR, f), 'utf8')) as {
        ideas?: Array<{ id?: string; examples?: { positive?: Array<{ fen: string; origin: string }>; negative?: Array<{ fen: string; origin: string }> } }>
      }
      const problems: string[] = []
      for (const idea of d.ideas ?? []) {
        for (const kind of ['positive', 'negative'] as const) {
          ;(idea.examples?.[kind] ?? []).forEach((ex, i) => {
            const where = `${idea.id} ${kind}[${i}]`
            const moves = originMoves(ex.origin)
            if (moves === null) {
              problems.push(`${where}: origin must start with "after <moves>" or "initial position"`)
              return
            }
            const g = new Chess()
            try {
              for (const m of moves) g.move(m)
            } catch {
              problems.push(`${where}: origin moves are not legal: ${moves.join(' ')}`)
              return
            }
            const want = g.fen()
            if (new Chess(ex.fen).fen() !== want) problems.push(`${where}: fen ${ex.fen} but the origin moves give ${want}`)
          })
        }
      }
      expect(problems).toEqual([])
    })
  }
  it('idea ids are unique across files', () => {
    const ids = FILES.flatMap((f) => {
      const d = JSON.parse(readFileSync(join(DIR, f), 'utf8')) as { ideas?: Array<{ id?: string }> }
      return (d.ideas ?? []).map((i) => i.id)
    })
    expect(new Set(ids).size).toBe(ids.length)
  })
})
