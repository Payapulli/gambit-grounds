import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { canonicalJson, packetHash } from './hash'
import type { Packet } from './packet'
import { comparePacketsFiles, diffPaths, type PacketsFile } from './packetsFile'

const stored = JSON.parse(readFileSync(fileURLToPath(new URL('../../../data/coach/packets/vienna.json', import.meta.url)), 'utf8')) as PacketsFile
const packet: Packet = stored.packets[0].packet
const clone = (): Packet => structuredClone(packet)

/** The same object with every object's keys in reverse order (recursively). */
function reverseKeys(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(reverseKeys)
  if (typeof x !== 'object' || x === null) return x
  return Object.fromEntries(Object.keys(x).reverse().map((k) => [k, reverseKeys((x as Record<string, unknown>)[k])]))
}

describe('packetHash', () => {
  it('is a sha256 hex digest; the same packet gives the same hash', () => {
    expect(packetHash(packet)).toMatch(/^[0-9a-f]{64}$/)
    expect(packetHash(clone())).toBe(packetHash(packet))
    expect(stored.packets[0].packetHash).toBe(packetHash(packet))
  })

  it('key order does not change the hash', () => {
    expect(JSON.stringify(reverseKeys(packet))).not.toBe(JSON.stringify(packet))
    expect(packetHash(reverseKeys(packet))).toBe(packetHash(packet))
  })

  const edits: Array<[string, (p: Packet) => void]> = [
    ['schemaVersion', (p) => ((p as { schemaVersion: number }).schemaVersion = 2)],
    ['move.san', (p) => (p.move.san = 'Bb5')],
    ['engine.name', (p) => (p.engine.name = 'Other engine')],
    ['engine.budget.depth (nested)', (p) => (p.engine.budget.depth = 18)],
    ['eval.before.lines[0].score (nested)', (p) => (p.eval.before.lines[0].score = { cp: ('cp' in p.eval.before.lines[0].score ? p.eval.before.lines[0].score.cp : 0) + 1 })],
    ['board.after.pressure.f7.onlyDefender (nested)', (p) => (p.board.after.pressure.f7.onlyDefender = null)],
    ['alternatives[0].line (array item)', (p) => (p.alternatives[0].line = [...p.alternatives[0].line, 'h4'])],
    ['explorer.played.games', (p) => (p.explorer.played!.games += 1)],
    ['internal: an extra source', (p) => p.internal.sources.push({ owner: 'idea', ownerId: 'x', opening: 'x', url: 'https://example.org', quote: 'x', supports: 'plan' })],
    ['array order (alternatives reversed)', (p) => p.alternatives.reverse()],
  ]
  for (const [name, edit] of edits) {
    it(`changing ${name} changes the hash`, () => {
      const p = clone()
      edit(p)
      expect(packetHash(p)).not.toBe(packetHash(packet))
    })
  }
})

describe('canonicalJson', () => {
  it('sorts keys recursively and keeps array order', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, 1], c: null } })).toBe('{"a":{"c":null,"d":[3,1]},"b":1}')
  })
  it('rejects values JSON cannot hold exactly', () => {
    expect(() => canonicalJson({ a: undefined })).toThrow(/undefined/)
    expect(() => canonicalJson({ a: Number.NaN })).toThrow(/non-finite/)
    expect(() => canonicalJson({ a: Infinity })).toThrow(/non-finite/)
  })
  it('rejects non-plain objects (Date, Map, Set, class instances), also nested', () => {
    class Box {
      v = 1
    }
    expect(() => canonicalJson(new Date(0))).toThrow(/non-plain object at \$/)
    expect(() => canonicalJson({ a: new Map([['k', 1]]) })).toThrow(/non-plain object at \$\.a/)
    expect(() => canonicalJson({ a: [new Set([1])] })).toThrow(/non-plain object at \$\.a\[0\]/)
    expect(() => canonicalJson({ a: new Box() })).toThrow(/non-plain object/)
    // Null-prototype objects are plain data.
    const bare = Object.create(null) as Record<string, unknown>
    bare.b = 2
    bare.a = 1
    expect(canonicalJson(bare)).toBe('{"a":1,"b":2}')
  })
  it('keeps a "__proto__" key as data (null-prototype output objects)', () => {
    const parsed = JSON.parse('{"b":1,"__proto__":{"x":1}}') as unknown
    expect(canonicalJson(parsed)).toBe('{"__proto__":{"x":1},"b":1}')
    expect(packetHash(parsed)).not.toBe(packetHash({ b: 1 }))
  })
})

describe('comparing stored and regenerated packets', () => {
  it('identical files: no differences', () => {
    expect(comparePacketsFiles(stored, structuredClone(stored))).toEqual([])
  })
  it('a changed nested field is reported with its path', () => {
    const fresh = structuredClone(stored)
    fresh.packets[0].packet.board.after.pressure.f7.onlyDefender = null
    fresh.packets[0].packetHash = packetHash(fresh.packets[0].packet)
    const d = comparePacketsFiles(stored, fresh)
    expect(d).toHaveLength(1)
    expect(d[0]).toContain('$.board.after.pressure.f7.onlyDefender')
    expect(diffPaths({ a: [1, 2] }, { a: [1] })).toEqual(['$.a (length 2 vs 1)'])
  })
  it('a stale stored hash, a missing packet and an extra packet are reported', () => {
    const bad = structuredClone(stored)
    bad.packets[0].packetHash = '0'.repeat(64)
    expect(comparePacketsFiles(bad, stored).some((m) => m.includes('stored packetHash does not match'))).toBe(true)
    const fewer = { ...structuredClone(stored), packets: stored.packets.slice(1) }
    expect(comparePacketsFiles(fewer, stored).some((m) => m.includes('no stored packet'))).toBe(true)
    expect(comparePacketsFiles(stored, fewer).some((m) => m.includes('no longer in the inputs'))).toBe(true)
  })
})
