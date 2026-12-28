import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { LineTree } from './types'

/*
 * T-705: the coach notes (data/coach/notes/<set>.json) are looked up by
 * position key while you drill a line tree (src/coach/coachNotes.ts). When a
 * tree is rebuilt from another snapshot, every position a note talks about
 * must stay a node of that opening's tree, or the note silently stops showing
 * in drills.
 *
 * NOT_IN_TREE_BEFORE_T705 lists the note keys that were already NOT nodes of
 * the trees committed before T-705 (main at 8fa7499: Vienna 1 of 28 keys,
 * Caro-Kann 2 of 36, KID 4 of 50). Those notes serve the Play and Explorer
 * screens (scope from the masters-<set>.json snapshots, src/coach/notes/sets.ts)
 * and were never reachable in a drill; they are the only keys allowed to be
 * missing. The list may only shrink.
 */
const read = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'))

const NOT_IN_TREE_BEFORE_T705: Record<string, readonly string[]> = {
  vienna: ['rnbqkb1r/pppp1ppp/5n2/4p3/4P3/2N3P1/PPPP1P1P/R1BQKBNR b KQkq -'],
  'caro-kann': [
    'r2qkbnr/pp1n1ppp/2p1p3/3pPb2/3P4/5N2/PPP1BPPP/RNBQ1RK1 b kq -',
    'rn1qkb1r/pp2nppp/2p1p3/3pPb2/3P4/5N2/PPP1BPPP/RNBQ1RK1 b kq -',
  ],
  kid: [
    'r1bq1rk1/ppp2pbp/2np1np1/3Pp3/2P1P3/2N2N2/PP2BPPP/R1BQ1RK1 b - -',
    'rnbq1rk1/ppp2pbp/3p1np1/8/2PNP3/2N1B3/PP2BPPP/R2QK2R b KQ -',
    'r1bq1rk1/ppp1ppbp/n2p1np1/6B1/2PPP3/2N5/PP1QBPPP/R3K1NR b KQ -',
    'rnbq1rk1/ppp2pbp/3p1np1/3Pp3/2P1P3/2N1BP2/PP4PP/R2QKBNR b KQ -',
  ],
}

const SETS: ReadonlyArray<readonly [set: string, opening: string]> = [
  ['vienna', 'vienna'],
  ['caro-kann', 'caro-kann'],
  ['kid', 'kings-indian'],
]

describe.each(SETS)('coach notes %s on the committed %s tree', (set, opening) => {
  const notes = (read(`data/coach/notes/${set}.json`) as { notes: { positionKey: string }[] }).notes
  const tree = read(`data/repertoire/${opening}.tree.json`) as LineTree

  it('every note position key is a node of the tree, apart from the keys that were not in the pre-T-705 tree either', () => {
    const keys = [...new Set(notes.map((n) => n.positionKey))]
    expect(keys.length).toBeGreaterThan(0)
    const missing = keys.filter((k) => tree.nodes[k] === undefined)
    console.log(`T-705 notes ${set}: ${notes.length} notes, ${keys.length} position keys, ${keys.length - missing.length} in the ${opening} tree`)
    const allowed = new Set(NOT_IN_TREE_BEFORE_T705[set])
    expect(missing.filter((k) => !allowed.has(k))).toEqual([])
  })
})
