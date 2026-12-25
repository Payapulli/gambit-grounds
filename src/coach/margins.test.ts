import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { computeMargins, formatMargin, marginFor, type MarginTable } from './margins'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const MARGINS = `${ROOT}src/coach/marginsTable.json`
const readPackets = (set: string) => JSON.parse(readFileSync(`${ROOT}data/coach/packets/${set}.json`, 'utf8')).packets
const all = () => computeMargins([...readPackets('vienna'), ...readPackets('kid')])
const AFTER_1E4_E5_2NC3 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR b KQkq -'

// `npm run notes:margins` sets UPDATE_MARGINS=1 to rewrite the file.
if (process.env.UPDATE_MARGINS === '1') writeFileSync(MARGINS, `${JSON.stringify(all(), null, 2)}\n`)

describe('commonMistakes margins (T-413, D50)', () => {
  it('formats signed pawn values with one decimal', () => {
    expect(formatMargin(24)).toBe('+0.2')
    expect(formatMargin(-80)).toBe('-0.8')
    expect(formatMargin(0)).toBe('0.0')
    expect(formatMargin(-3)).toBe('0.0')
  })

  // Hand-checked from data/coach/packets/vienna.json, position after 1.e4 e5 2.Nc3, note move 2...Nf6 (Black).
  // Best line after Nf6 scores +10 (White's view). Weaker tries (White's view): Bc5 +34, d6 +58, Bb4 +42.
  // Black's view of note minus try = -(10 - 34) = +24, -(10 - 58) = +48, -(10 - 42) = +32 centipawns.
  it('matches three hand-checked Vienna entries', () => {
    const t = all()
    expect(t[`${AFTER_1E4_E5_2NC3}|Nf6|Bc5`]).toBe(24)
    expect(t[`${AFTER_1E4_E5_2NC3}|Nf6|d6`]).toBe(48)
    expect(t[`${AFTER_1E4_E5_2NC3}|Nf6|Bb4`]).toBe(32)
    expect(marginFor(AFTER_1E4_E5_2NC3, 'Nf6', 'Bc5')).toBe('+0.2')
    expect(marginFor(AFTER_1E4_E5_2NC3, 'Nf6', 'd6')).toBe('+0.5')
    expect(marginFor(AFTER_1E4_E5_2NC3, 'Nf6', 'Bb4')).toBe('+0.3')
  })

  it('flips the sign for White note moves and leaves mates out', () => {
    const t = computeMargins([
      {
        packet: {
          move: { side: 'white', san: 'Nf3' },
          positionKey: 'k',
          eval: { after: { lines: [{ score: { cp: -20 } }] } },
          alternatives: [
            { san: 'h3', eval: { cp: -50 } },
            { san: 'a3', eval: { cp: 0 } },
            { san: 'Qh5', eval: { mate: -3 } },
          ],
        },
      },
    ])
    expect(t).toEqual({ 'k|Nf3|a3': -20, 'k|Nf3|h3': 30 })
  })

  it('gives every Vienna commonMistakes entry a margin, and src/coach/marginsTable.json is current', () => {
    const stored = JSON.parse(readFileSync(MARGINS, 'utf8')) as MarginTable
    expect(stored).toEqual(all())
    const notes = JSON.parse(readFileSync(`${ROOT}data/coach/notes/vienna.json`, 'utf8')).notes as {
      positionKey: string
      move: string
      commonMistakes: { move: string }[]
    }[]
    for (const n of notes) for (const e of n.commonMistakes) expect(marginFor(n.positionKey, n.move, e.move), `${n.move}/${e.move}`).not.toBeNull()
  })
})
