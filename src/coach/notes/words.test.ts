import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { LintError } from './lint'
import type { Packet } from './packet'
import type { PacketsFile } from './packetsFile'
import type { NoteRecord } from './schema'
import { EVAL_BANDS, FREQ_BANDS, ONLY_MOVE_GAP_CP, wordRuleErrors } from './words'

/*
 * Word rules (T-308, D46 word bands) on REAL stored packets. Where a test needs
 * an eval or share the real data does not have (a 20 cp position, a mate, a
 * band boundary), it uses a deep copy of a real packet with only that number
 * changed; those tests say so.
 */
const stored = JSON.parse(readFileSync(fileURLToPath(new URL('../../../data/coach/packets/vienna.json', import.meta.url)), 'utf8')) as PacketsFile

function packetFor(line: string[], move: string): Packet {
  const p = stored.packets.find((s) => s.packet.move.san === move && s.packet.move.line.join(' ') === line.join(' '))
  if (!p) throw new Error(`no stored packet for ${line.join(' ')} ${move}`)
  return p.packet
}

/** White to move: 1.e4 e5 2.Nc3 Nc6, move 3.Bc4. */
const P = packetFor(['e4', 'e5', 'Nc3', 'Nc6'], 'Bc4')
/** Black to move: 1.e4 e5 2.Nc3, move 2...Nc6. */
const B = packetFor(['e4', 'e5', 'Nc3'], 'Nc6')

const clone = (p: Packet): Packet => structuredClone(p)
const alt = (p: Packet, san: string) => p.alternatives.find((a) => a.san === san)!

function base(p: Packet): NoteRecord {
  return {
    schemaVersion: 1,
    positionKey: p.positionKey,
    move: p.move.san,
    lineIdea: 'Develop and castle.',
    why: 'It develops a piece.',
    watchFor: 'Watch the centre.',
    ifDeviates: [],
    commonMistakes: [],
    sourceIds: [],
    generator: { model: 'test', date: '2026-12-25' },
    packetHash: 'a'.repeat(64),
    contentHash: 'b'.repeat(64),
    status: 'draft',
  }
}
const main = (p: Packet, text: string, section: 'lineIdea' | 'why' | 'watchFor' = 'why') => wordRuleErrors({ ...base(p), [section]: text }, p)
const entry = (p: Packet, move: string, text: string, list: 'ifDeviates' | 'commonMistakes' = 'ifDeviates') => wordRuleErrors({ ...base(p), [list]: [{ move, text }] }, p)
const msgs = (errs: LintError[]) => errs.map((e) => `${e.section}: ${e.message}`)
const ok = (errs: LintError[]) => expect(msgs(errs)).toEqual([])
function bad(errs: LintError[], re: RegExp): void {
  expect(errs.some((e) => re.test(e.message)), `expected ~ ${re}; got ${JSON.stringify(msgs(errs))}`).toBe(true)
}

describe('the real packet facts these tests rely on', () => {
  it('3.Bc4 packet (White): evals, ranks and explorer counts', () => {
    expect(P.move.side).toBe('white')
    expect(P.eval.after.eval).toEqual({ cp: 1 })
    expect(P.move.engineRank).toBeNull()
    expect(P.explorer.played!.games).toBe(760)
    expect(Math.max(...P.explorer.moves.filter((m) => m.san !== 'Bc4').map((m) => m.games))).toBe(633)
    expect([alt(P, 'g3').eval, alt(P, 'g3').engineRank, alt(P, 'g3').explorer!.games]).toEqual([{ cp: -1 }, 2, 633])
    expect([alt(P, 'Nf3').eval, alt(P, 'Nf3').engineRank]).toEqual([{ cp: 18 }, 1])
    expect([alt(P, 'f4').eval, alt(P, 'f4').engineRank, alt(P, 'f4').explorer!.games]).toEqual([{ cp: -27 }, null, 298])
    expect([alt(P, 'Nge2').eval, alt(P, 'Nge2').engineRank, alt(P, 'Nge2').explorer!.games]).toEqual([{ cp: 14 }, 3, 9])
    // 9 games is under 5 % and 298 / 633 are over 10 % of the position's games.
    expect(9 * 100 < FREQ_BANDS.rareBelowPercent * P.explorer.total).toBe(true)
    expect(298 * 100 >= FREQ_BANDS.commonFromPercent * P.explorer.total).toBe(true)
    expect(P.eval.after.lines[0].pv.slice(0, 3)).toEqual(['Nf6', 'Nf3', 'Nxe4'])
    expect(P.eval.after.lines[0].pv).not.toContain('Be7')
    expect(P.eval.after.lines[2].san).toBe('Be7')
  })
  it('2...Nc6 packet (Black): evals and explorer counts', () => {
    expect(B.move.side).toBe('black')
    expect(B.eval.after.eval).toEqual({ cp: 10 })
    expect([alt(B, 'Bc5').eval, alt(B, 'Bc5').explorer!.games]).toEqual([{ cp: 34 }, 317])
    expect(B.explorer.played!.games).toBe(1880)
    expect(alt(B, 'Nf6').explorer!.games).toBe(6151)
  })
})

describe('allowed evaluation words, real evals', () => {
  it('"equal" on the 3.Bc4 position (+1 cp) and on 2...Nc6 (+10 cp, Black to move)', () => {
    ok(main(P, 'The engine rates the position as equal.'))
    ok(main(B, 'The game stays equal.'))
    ok(main(B, 'Black equalises.'))
  })
  it('Black-to-move packet: 2...Bc5 is +34 cp for White, so White (= your opponent) is slightly better', () => {
    ok(entry(B, 'Bc5', 'After 2...Bc5, White is slightly better.'))
    ok(entry(B, 'Bc5', 'After 2...Bc5, your opponent is slightly better.'))
    ok(entry(B, 'Bc5', 'The position is slightly better for White.'))
    bad(entry(B, 'Bc5', 'After 2...Bc5, Black is slightly better.'), /slightly better" for Black .* needs the band slightly better/)
    // "you" is the side of the note's move: Black here.
    bad(entry(B, 'Bc5', 'After 2...Bc5, you are slightly better.'), /for Black \(from "you"\)/)
    bad(entry(B, 'Bc5', 'After 2...Bc5 the game is equal.'), /needs the band equal/)
  })
  it('White-to-move packet: 3.f4 is -27 cp (inside the equal band), 3.Nf3 +18', () => {
    ok(entry(P, 'f4', 'After 3.f4 exf4 4.d4 Qh4+ 5.Ke2, the game is equal.'))
    bad(entry(P, 'f4', 'After 3.f4 Black is slightly better.'), /needs the band slightly better/)
    bad(entry(P, 'Nf3', 'After 3.Nf3 White is slightly better.'), /\+18 cp/)
  })
})

describe('band boundaries (copies of the 3.Bc4 packet with only eval.after changed)', () => {
  const at = (cp: number) => {
    const p = clone(P)
    p.eval.after.eval = { cp }
    return p
  }
  it('records the D46 bands', () => {
    expect(EVAL_BANDS).toEqual({ equalBelow: 30, slightlyFrom: 30, clearlyFrom: 80, bigFrom: 200 })
    expect(FREQ_BANDS).toEqual({ commonFromPercent: 10, rareBelowPercent: 5 })
    expect(ONLY_MOVE_GAP_CP).toBe(80)
  })
  const cases: Array<[number, string, boolean]> = [
    [29, 'The game is equal.', true],
    [-29, 'The game is equal.', true],
    [30, 'The game is equal.', false],
    [29, 'White is slightly better.', false],
    [30, 'White is slightly better.', true],
    [79, 'White is slightly better.', true],
    [80, 'White is slightly better.', false],
    [80, 'White is clearly better.', true],
    [199, 'White is clearly better.', true],
    [200, 'White is clearly better.', false],
    [200, 'White has a big advantage.', true],
    [-30, 'White is slightly better.', false],
    [-30, 'Black is slightly better.', true],
    [-30, 'Your opponent is slightly better.', true],
    [-30, 'You are slightly better.', false],
  ]
  for (const [cp, text, pass] of cases) {
    it(`${cp} cp: "${text}" ${pass ? 'passes' : 'fails'}`, () => {
      if (pass) ok(main(at(cp), text))
      else bad(main(at(cp), text), /needs the band/)
    })
  }
})

describe('Black perspective (copy of the 2...Nc6 packet, eval.after = -120 cp, i.e. Black +1.2)', () => {
  const p = clone(B)
  p.eval.after.eval = { cp: -120 }
  it('Black / you are clearly better; White / your opponent are not', () => {
    ok(main(p, 'Black is clearly better.'))
    ok(main(p, 'You are clearly better.'))
    ok(main(p, 'The position is clearly better for Black.'))
    bad(main(p, 'White is clearly better.'), /for White/)
    bad(main(p, 'Your opponent is clearly better.'), /for White \(from "opponent"\)/)
    bad(main(p, 'Black has a big advantage.'), /big advantage/)
  })
})

describe('unlisted evaluation words are rejected', () => {
  for (const t of [
    'White is better.',
    'White has the upper hand.',
    'White has an edge.',
    'Black is worse.',
    'The position is unclear.',
    'Bc4 is a good move.',
    'White has a slight advantage.',
    'Bc4 is a mistake.',
    'The game is balanced.',
    'Black gets a comfortable game.',
  ]) {
    it(t, () => bad(main(P, t), /not an allowed evaluation word/))
  }
  it('"edge of the board" is not an evaluation', () => ok(main(P, 'The knight goes to the edge of the board.')))
  it('evaluation symbols and move annotations', () => {
    bad(main(P, 'White is ± here.'), /evaluation symbol/)
    bad(main(P, 'Bc4!? keeps it equal.'), /evaluation symbol "!\?"/)
    bad(main(P, 'Bc4! develops.'), /annotation marks/)
  })
})

describe('absolutes need engine support', () => {
  it("'winning' on a 20 cp position fails (copy of the 3.Bc4 packet with eval.after = +20 cp)", () => {
    const p = clone(P)
    p.eval.after.eval = { cp: 20 }
    for (const t of ['White is winning.', 'White wins.', 'This is decisive for White.', 'White has a crushing position.', 'White has won the game.']) {
      bad(main(p, t), /needs the band big advantage/)
    }
  })
  it("'winning' after 3.Nf3 (real eval +18 cp) fails", () => {
    bad(entry(P, 'Nf3', 'After 3.Nf3 White is winning.'), /needs the band big advantage .* \+18 cp/)
  })
  it('win words pass with the big-advantage band or a mate for that side, and only for that side', () => {
    const p = clone(P)
    p.eval.after.eval = { cp: 250 }
    ok(main(p, 'White is winning.'))
    bad(main(p, 'Black is winning.'), /for Black/)
    ok(main(p, 'Black is lost.'))
    bad(main(p, 'White is lost.'), /for White/)
    const m = clone(P)
    m.eval.after.eval = { mate: 3 }
    ok(main(m, 'White is winning.'))
    ok(main(m, 'Your opponent is busted.'))
    bad(main(m, 'White is clearly better.'), /needs the band clearly better/)
    const mated = clone(P)
    alt(mated, 'f4').eval = null
    alt(mated, 'f4').terminal = 'checkmate'
    ok(entry(mated, 'f4', 'After 3.f4 you are winning.'))
  })
  it('a side is required for side-bound words', () => {
    const p = clone(P)
    p.eval.after.eval = { cp: 250 }
    bad(main(p, 'It is winning.'), /needs a side/)
    bad(main(P, 'It is slightly better.'), /needs a side/)
  })
  it('negated or comparative wording is rejected', () => {
    bad(main(P, 'White is not winning.'), /negated or comparative/)
    bad(entry(P, 'g3', '3.g3 is more common.'), /negated or comparative/)
    bad(main(P, 'The game is no longer equal.'), /negated or comparative/)
  })
  it("'refuted' needs a big advantage against the move's player (real 3.f4 is -27 cp)", () => {
    bad(entry(P, 'f4', '3.f4 is refuted.'), /refuted only with/)
    const p = clone(P)
    alt(p, 'f4').eval = { cp: -250 }
    ok(entry(p, 'f4', '3.f4 is refuted.'))
  })
  it("'trap', 'force', 'forcing' are never allowed", () => {
    for (const t of ['Bc4 sets a trap.', 'Bc4 forces matters.', 'A forcing line follows.']) bad(main(P, t), /never allowed/)
  })
  it("'best move' = the engine's first line at the position (3.Nf3 is rank 1, 3.Bc4 and 3.g3 are not)", () => {
    ok(entry(P, 'Nf3', "3.Nf3 is the engine's best move."))
    bad(main(P, 'Bc4 is the best move.'), /not the engine's first line .* rank none/)
    bad(entry(P, 'g3', '3.g3 is the best move.'), /rank 2/)
  })
  it(`'forced' / 'only move' need engine rank 1 and a gap of at least ${ONLY_MOVE_GAP_CP} cp to the second line`, () => {
    bad(main(P, 'Bc4 is the only move.'), /first line and beat the second/)
    const p = clone(P)
    p.move.engineRank = 1
    p.sharp.before.gapCp = 80
    ok(main(p, 'Bc4 is the only good move.'))
    ok(main(p, 'Bc4 is forced.'))
    p.sharp.before.gapCp = 79
    bad(main(p, 'Bc4 is forced.'), /gap 79 cp/)
  })
})

describe('frequency words match explorer share bands', () => {
  it('real shares: 3.Bc4 is the most played, g3 and f4 common, Nge2 rare; 2...Nc6 common but not the most popular', () => {
    ok(main(P, 'Bc4 is the most popular move here.'))
    ok(entry(P, 'g3', '3.g3 is a common choice.'))
    ok(entry(P, 'f4', 'White often plays 3.f4.'))
    ok(entry(P, 'Nge2', '3.Nge2 is rarely played.'))
    ok(main(B, 'Black often plays Nc6 here.'))
  })
  it('wrong frequency words are rejected', () => {
    bad(entry(P, 'g3', '3.g3 is rarely played.'), /share below 5 %; g3 has 633 of/)
    bad(entry(P, 'f4', '3.f4 is the most popular move.'), /not the move with the most games/)
    bad(entry(P, 'Nge2', '3.Nge2 is common.'), /share of at least 10 %; Nge2 has 9 of/)
    bad(main(B, 'Nc6 is the main move here.'), /not the move with the most games/)
    bad(main(P, 'Bc4 is sometimes played.'), /not an allowed frequency word/)
  })
  it('share boundaries (copy of the 3.Bc4 packet: 1000 games at the position)', () => {
    const at = (games: number) => {
      const p = clone(P)
      p.explorer.total = 1000
      p.explorer.played!.games = games
      return p
    }
    ok(main(at(100), 'Bc4 is common.'))
    bad(main(at(99), 'Bc4 is common.'), /at least 10 %/)
    ok(main(at(49), 'Bc4 is rare.'))
    bad(main(at(50), 'Bc4 is rare.'), /below 5 %/)
  })
})

describe('binding: the word must be about the section subject', () => {
  it('a position word next to a move off the subject line is rejected', () => {
    // Be7 is the engine's third line after 3.Bc4, not on the best line the eval belongs to.
    bad(main(P, 'If Black plays Be7, the game is equal.', 'watchFor'), /cannot be bound to Bc4: the sentence also names Be7/)
    ok(main(P, 'After 3...Nf6 4.Nf3, the game is equal.', 'watchFor'))
    // The same move in another sentence does not matter.
    ok(main(P, 'Black can play Be7. The game is equal.', 'watchFor'))
  })
  it('a frequency word next to any other move is rejected', () => {
    bad(main(P, "Black's 3...Nf6 is the most popular reply.", 'watchFor'), /may only name the move they are about/)
  })
  it('a frequency word after the other side is rejected (it would be about their move)', () => {
    bad(entry(P, 'f4', 'In this line Black usually takes on f4.'), /follows "Black", but f4 is White's move/)
    bad(main(B, 'White usually develops next.'), /follows "White", but Nc6 is Black's move/)
  })
  it('an entry for a move without its own search cannot use checked words', () => {
    bad(entry(P, 'Bb5', '3.Bb5 is rare.', 'commonMistakes'), /no own search/)
  })
})
