import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { validateIdeasFile } from './validate'

/**
 * Every real ideas file (data/ideas/*.json) must pass the validator,
 * including detector checks on its positive and negative examples. Until the
 * first ideas task (T-210) adds a file, the list is empty.
 */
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
  it('idea ids are unique across files', () => {
    const ids = FILES.flatMap((f) => {
      const d = JSON.parse(readFileSync(join(DIR, f), 'utf8')) as { ideas?: Array<{ id?: string }> }
      return (d.ideas ?? []).map((i) => i.id)
    })
    expect(new Set(ids).size).toBe(ids.length)
  })
})
