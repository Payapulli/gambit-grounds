/**
 * Eval margins for the "Common mistakes" entries (T-413, D50).
 *
 * margin = eval of the note move minus eval of the weaker try, both from the
 * eval of the engine's best line after the move (packet.eval.after.lines[0]
 * for the note move, packet.alternatives[].eval for the try), turned into the
 * view of the side that plays the note move. Positive = the note move is that
 * much better; negative = the try scores better than the note move.
 * Centipawns, rounded to an integer. Packets are build-time data and are not
 * imported by the app: `npm run notes:margins` writes src/coach/marginsTable.json
 * and src/coach/margins.test.ts fails when that file is stale.
 */
import margins from './marginsTable.json'

export type MarginTable = Record<string, number>

type CpOrMate = { cp: number } | { mate: number }

interface PacketLike {
  move: { side: 'white' | 'black'; san: string }
  positionKey: string
  eval: { after: { lines: { score: CpOrMate }[] } }
  alternatives: { san: string; eval: CpOrMate | null }[]
}

const norm = (san: string): string => san.replace(/[+#]+$/, '')

export const marginKey = (positionKey: string, noteMove: string, entryMove: string): string =>
  `${positionKey}|${norm(noteMove)}|${norm(entryMove)}`

/** Margins in centipawns for every alternative with a plain cp eval on both sides; mates are left out. */
export function computeMargins(packets: readonly { packet: PacketLike }[]): MarginTable {
  const out: MarginTable = {}
  for (const { packet: p } of packets) {
    const best = p.eval.after.lines[0]?.score
    if (!best || !('cp' in best)) continue
    const sign = p.move.side === 'white' ? 1 : -1
    for (const alt of p.alternatives) {
      if (!alt.eval || !('cp' in alt.eval)) continue
      out[marginKey(p.positionKey, p.move.san, alt.san)] = Math.round(sign * (best.cp - alt.eval.cp)) + 0 // + 0 turns -0 into 0
    }
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

/** "+0.2" / "-0.8" / "0.0" from centipawns. */
export function formatMargin(cp: number): string {
  const n = Math.round(cp) / 100
  const v = Math.abs(n).toFixed(1)
  return Number(v) === 0 ? '0.0' : n > 0 ? `+${v}` : `-${v}`
}

/** The formatted margin of a commonMistakes entry, or null when there is none (for example a mate score). */
export function marginFor(positionKey: string, noteMove: string, entryMove: string, table: MarginTable = margins): string | null {
  const cp = table[marginKey(positionKey, noteMove, entryMove)]
  return cp === undefined ? null : formatMargin(cp)
}
