import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { Score } from '../../engine/uci'
import type { LintError } from './lint'
import type { Packet } from './packet'
import type { PacketsFile } from './packetsFile'
import type { NoteRecord } from './schema'
import { EVAL_BANDS, FREQ_BANDS, ONLY_MOVE_GAP_CP, wordRuleErrors } from './words'

/*
 * Word rules (T-308, D46 word bands) on REAL stored packets. Where a test needs
 * an eval or share the real data does not have (a 20 cp position, a mate, a
 * band boundary), it uses a deep copy of a real packet with only that number
 * changed; those tests say so. Since the slim packets (T-315) the eval after
 * the move is the best line's score (`eval.after.lines[0].score`) and a move's
 * games are its `explorer.moves` entry, so the copies change those.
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
/** Games of `san` at the packet's position (its explorer.moves entry). */
const games = (p: Packet, san: string) => p.explorer.moves.find((m) => m.san === san)!.games
/** The eval after the note's move (White's view): the best line's score. */
const afterEval = (p: Packet) => p.eval.after.lines[0].score
/** A copy-only edit: the eval after the note's move becomes `score`. */
function setAfter(p: Packet, score: Score): Packet {
  p.eval.after.lines[0].score = score
  return p
}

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
    expect(afterEval(P)).toEqual({ cp: 1 })
    expect(P.move.engineRank).toBeNull()
    expect(games(P, 'Bc4')).toBe(760)
    expect(Math.max(...P.explorer.moves.filter((m) => m.san !== 'Bc4').map((m) => m.games))).toBe(633)
    expect([alt(P, 'g3').eval, alt(P, 'g3').engineRank, games(P, 'g3')]).toEqual([{ cp: -1 }, 2, 633])
    expect([alt(P, 'Nf3').eval, alt(P, 'Nf3').engineRank]).toEqual([{ cp: 18 }, 1])
    expect([alt(P, 'f4').eval, alt(P, 'f4').engineRank, games(P, 'f4')]).toEqual([{ cp: -27 }, null, 298])
    expect([alt(P, 'Nge2').eval, alt(P, 'Nge2').engineRank, games(P, 'Nge2')]).toEqual([{ cp: 14 }, 3, 9])
    // 9 games is under 5 % and 298 / 633 are over 10 % of the position's games.
    expect(9 * 100 < FREQ_BANDS.rareBelowPercent * P.explorer.total).toBe(true)
    expect(298 * 100 >= FREQ_BANDS.commonFromPercent * P.explorer.total).toBe(true)
    expect(P.eval.after.lines[0].pv.slice(0, 3)).toEqual(['Nf6', 'Nf3', 'Nxe4'])
    expect(P.eval.after.lines[0].pv).not.toContain('Be7')
    expect(P.eval.after.lines[2].san).toBe('Be7')
  })
  it('2...Nc6 packet (Black): evals and explorer counts', () => {
    expect(B.move.side).toBe('black')
    expect(afterEval(B)).toEqual({ cp: 10 })
    expect([alt(B, 'Bc5').eval, games(B, 'Bc5')]).toEqual([{ cp: 34 }, 317])
    expect(games(B, 'Nc6')).toBe(1880)
    expect(games(B, 'Nf6')).toBe(6151)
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

describe('band boundaries (copies of the 3.Bc4 packet with only the eval after the move changed)', () => {
  const at = (cp: number) => setAfter(clone(P), { cp })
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

describe('Black perspective (copy of the 2...Nc6 packet, eval after the move = -120 cp, i.e. Black +1.2)', () => {
  const p = setAfter(clone(B), { cp: -120 })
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
  it("'winning' on a 20 cp position fails (copy of the 3.Bc4 packet with the eval after the move = +20 cp)", () => {
    const p = setAfter(clone(P), { cp: 20 })
    for (const t of ['White is winning.', 'White wins.', 'This is decisive for White.', 'White has a crushing position.', 'White has won the game.']) {
      bad(main(p, t), /needs the band big advantage/)
    }
  })
  it("'winning' after 3.Nf3 (real eval +18 cp) fails", () => {
    bad(entry(P, 'Nf3', 'After 3.Nf3 White is winning.'), /needs the band big advantage .* \+18 cp/)
  })
  it('win words pass with the big-advantage band or a mate for that side, and only for that side', () => {
    const p = setAfter(clone(P), { cp: 250 })
    ok(main(p, 'White is winning.'))
    bad(main(p, 'Black is winning.'), /for Black/)
    ok(main(p, 'Black is lost.'))
    bad(main(p, 'White is lost.'), /for White/)
    const m = setAfter(clone(P), { mate: 3 })
    ok(main(m, 'White is winning.'))
    ok(main(m, 'Your opponent is busted.'))
    bad(main(m, 'White is clearly better.'), /needs the band clearly better/)
    const mated = clone(P)
    alt(mated, 'f4').eval = null
    alt(mated, 'f4').terminal = 'checkmate'
    ok(entry(mated, 'f4', 'After 3.f4 you are winning.'))
  })
  it('a side is required for side-bound words', () => {
    const p = setAfter(clone(P), { cp: 250 })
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
    ok(entry(P, 'g3', '3.g3 is a common move.'))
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
    const at = (n: number) => {
      const p = clone(P)
      p.explorer.total = 1000
      p.explorer.moves.find((m) => m.san === 'Bc4')!.games = n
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
    ok(main(P, 'Black plays Be7 here. The game is equal.', 'watchFor'))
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

/*
 * Regression tests for the independent review of 5f3060e (CHANGES_REQUESTED).
 * Cause of the leaks: exact-word lists (any word not listed counted as "no
 * claim") and a negation window of three fixed words. The rules are now stem
 * classes with closed allowlists and sentence-scoped negation (words.ts header).
 */
describe('review B1: negation and hedging are sentence-scoped', () => {
  it('the plain claims pass on the real 2...Nc6 packet (+10 cp: equal), in both spellings', () => {
    ok(main(B, 'Black equalises.'))
    ok(main(B, 'Black equalizes.'))
    ok(main(B, 'Black has equalised.'))
    ok(main(B, 'Black has equalized.'))
  })
  for (const t of [
    'Black fails to equalise.',
    'Black fails to equalize.',
    'Black failed to equalise here.',
    'Black is far from equal.',
    'Black has not yet managed to equalise.',
    'Black has yet to equalize.',
    'Black struggles to equalise.',
    "Black doesn't equalise.",
    'Black is hardly equal.',
    'Black can equalise.',
    'Black tries to equalise.',
    'Black equalises only with difficulty.',
    'Equality is something Black does not reach.',
    'The game is equal, or nearly so.',
  ]) {
    it(`"${t}" is rejected although the eval is equal`, () => bad(main(B, t), /negated or comparative/))
  }
  it('frequency words: the negator may be anywhere in the sentence (real 3.g3, 633 of 2054 games, passes "common")', () => {
    ok(entry(P, 'g3', '3.g3 is a common move.'))
    for (const t of ['3.g3 is not common.', '3.g3 is a common choice, but less so.', '3.g3 is hardly a common choice.', 'White rarely fails to find 3.g3 common.']) {
      bad(entry(P, 'g3', t), /negated or comparative/)
    }
  })
})

describe('review B2: frequency words are a closed allowlist with D46 share bands', () => {
  // 3.Bc4 is the move with the most games (760 of 2054), so no band could excuse these: they fail because they are not allowlisted.
  for (const t of [
    'Most masters play Bc4.',
    'Most players choose Bc4.',
    'Bc4 is widely played.',
    'Bc4 is the standard reply.',
    'Bc4 is the main try.',
    'Bc4 is the favourite here.',
    'Bc4 is the favorite here.',
    'Everyone plays Bc4.',
    'Bc4 is fashionable.',
    'Bc4 is the book move.',
    'Bc4 is theory.',
    'White always plays Bc4.',
    'Bc4 is seen in most games.',
    'Bc4 is the normal move.',
    'Bc4 is played regularly.',
    'Bc4 is the commonest move.',
    'Grandmasters choose Bc4.',
  ]) {
    it(`unlisted: "${t}"`, () => bad(main(P, t), /not an allowed frequency word/))
  }
  it('allowlisted words on a 9-game move (real 3.Nge2, 9 of 2054) fail their band', () => {
    for (const t of ['3.Nge2 is the main line.', '3.Nge2 is the mainline.', '3.Nge2 is the main move.', '3.Nge2 is the most popular move.']) {
      bad(entry(P, 'Nge2', t), /not the move with the most games here \(9 of 2054 games\)/)
    }
    for (const t of ['3.Nge2 is popular.', '3.Nge2 is typical.', 'White frequently plays 3.Nge2.', '3.Nge2 is the usual reply.', '3.Nge2 is a frequent choice.', 'White normally plays 3.Nge2.', 'White typically plays 3.Nge2.']) {
      bad(entry(P, 'Nge2', t), /share of at least 10 %; Nge2 has 9 of 2054/)
    }
  })
  it('rare words on a common move (real 3.g3, 633 of 2054) fail their band', () => {
    for (const t of ['3.g3 is rare.', '3.g3 is seldom played.', '3.g3 is a sideline.', '3.g3 is uncommon.', '3.g3 is unusual.']) {
      bad(entry(P, 'g3', t), /share below 5 %; g3 has 633 of/)
    }
  })
  it('allowlisted words on the right move pass; "main idea" is not a frequency claim', () => {
    ok(main(P, 'Bc4 is the main line.'))
    ok(main(P, 'Bc4 is the mainline.'))
    ok(entry(P, 'g3', '3.g3 is popular.'))
    ok(entry(P, 'f4', 'White typically plays 3.f4.'))
    ok(entry(P, 'Nge2', '3.Nge2 is seldom played.'))
    ok(entry(P, 'Nge2', '3.Nge2 is a sideline.'))
    ok(main(P, 'The main idea of Bc4 is pressure on f7.'))
  })
})

describe('review B3: evaluation words are stems with a closed allowlist', () => {
  for (const t of [
    'Bc4 favours White.',
    'Bc4 favors White.',
    'White gets a favourable game.',
    'White is ahead.',
    'White is fine.',
    'White has a small plus.',
    'White keeps an edge.',
    "Bc4 is the engine's top choice.",
    'The engine prefers Bc4.',
    'The engine likes Bc4.',
    'White has the advantage.',
    'White has an advantage here.',
    'Black is worse.',
    'Bc4 is better.',
    'Bc4 is dubious.',
    'Bc4 is a mistake.',
    'Bc4 is a blunder.',
    'Bc4 is an inaccuracy.',
    'Bc4 is the strongest move.',
    'Bc4 is a strong move.',
    'Black is weaker here.',
    'White dominates the centre.',
    'Bc4 is accurate.',
    'Bc4 is the correct move.',
    'Bc4 is risky.',
    'Bc4 is excellent.',
    'Black has compensation.',
    'Black is inferior here.',
    'The game is drawish.',
    'The game is unequal.',
    'Bc4 busts Black.',
  ]) {
    it(`unlisted: "${t}"`, () => bad(main(P, t), /not an allowed evaluation word/))
  }
  it('absolute stems need engine support: they fail on the real 3.Bc4 eval (+1 cp)', () => {
    for (const t of ['White wins crushingly.', 'White crushes Black.', 'White plays decisively.', 'Black is busted.', 'Black is losing.', 'Black loses.']) {
      bad(main(P, t), /needs the band big advantage/)
    }
    for (const t of ['White mates.', 'White threatens checkmate.', 'White is mating.']) bad(main(P, t), /needs the band a forced mate for that side/)
    bad(main(P, 'Black gets checkmated.'), /needs the band a forced mate against that side/)
    for (const t of ['White traps the knight.', 'Bc4 forces Black back.']) bad(main(P, t), /never allowed/)
  })
  it('mate words pass only with a forced mate for the named side (copy of the 3.Bc4 packet, eval after = mate in 3 for White)', () => {
    const m = setAfter(clone(P), { mate: 3 })
    ok(main(m, 'White threatens checkmate.'))
    ok(main(m, 'White mates.'))
    ok(main(m, 'Black gets mated.'))
    ok(main(m, 'Black gets checkmated.'))
    bad(main(m, 'Black mates.'), /for Black .* forced mate for that side/)
    bad(main(m, 'White is mated.'), /for White .* forced mate against that side/)
    bad(main(m, 'It mates.'), /needs a side/)
  })
  it('no false positives on chess nouns that share a stem', () => {
    ok(main(P, 'Bc4 prepares play on the kingside wing.'))
    ok(main(P, 'After Bc4, the pawn push d5 hits the bishop on c4.'))
    ok(main(P, 'Your knight heads for the edge of the board.'))
    ok(main(P, 'Count the material on both sides.'))
  })
  it('"drawback" is not an evaluation stem hit, but it is left out of the closed vocabulary (it rates the move)', () => {
    const errs = main(P, 'The drawback of Bc4 is that d5 hits the bishop on c4.')
    bad(errs, /unknown word "drawback"/)
    expect(errs.some((e) => /not an allowed evaluation word/.test(e.message))).toBe(false)
  })
})

/*
 * Regression tests for the independent review of fcb6891 (CHANGES_REQUESTED):
 * every one of these passed attempt 2 because a word outside every stem rule
 * counted as "no claim". The closed vocabulary (./vocabulary.ts) now rejects
 * each of them on the word that carries the claim.
 */
describe('review 2: the closed vocabulary rejects every word outside the reviewed list', () => {
  // The real 2...Nc6 packet is +10 cp, inside the equal band, so "equal" itself would pass: only the negating word can fail.
  const negations: Array<[string, string]> = [
    ['Black is nowhere near equal.', 'nowhere'],
    ['The game is anything but equal.', 'anything'],
    ['Black falls short of equality.', 'falls'],
    ['Black falls short of equality.', 'short'],
    ['Equality is out of reach for Black.', 'out'],
    ['Equality is out of reach for Black.', 'reach'],
    ['White stops Black from equalising.', 'stops'],
    ['The game only looks equal.', 'only'],
    ['The game only looks equal.', 'looks'],
    ['The game isnt equal.', 'isnt'],
    ["The game isn't equal.", "isn't"],
  ]
  for (const [t, word] of negations) {
    it(`"${t}" fails on "${word}" (real 2...Nc6, +10 cp)`, () => bad(main(B, t), new RegExp(`unknown word "${word}"`)))
  }
  // Evaluation and ranking words on the real 3.Bc4 packet (+1 cp; 3.Nf3 is the engine's rank 1).
  it('"3.Nf3 is the engine\'s first choice." fails although 3.Nf3 is rank 1', () => {
    const errs = entry(P, 'Nf3', "3.Nf3 is the engine's first choice.")
    bad(errs, /unknown word "first"/)
    bad(errs, /unknown word "choice"/)
  })
  const evals: Array<[string, string]> = [
    ['Bc4 is the right move.', 'right'],
    ['Black is behind.', 'behind'],
    ["Black's position is hopeless.", 'hopeless'],
    ['Black is in trouble.', 'trouble'],
    ['White is a pawn up.', 'up'],
    ['Black is under pressure.', 'under'],
    ['The engine ranks Bc4 above 3.g3.', 'above'],
    ['White plays f4 too early.', 'too'],
  ]
  for (const [t, word] of evals) it(`"${t}" fails on "${word}"`, () => bad(main(P, t), new RegExp(`unknown word "${word}"`)))
  // Frequency words: 3.Bc4 has the most games (760 of 2054), 3.Nge2 has 9.
  it('"Few choose Bc4." fails on the most-played move', () => {
    const errs = main(P, 'Few choose Bc4.')
    bad(errs, /unknown word "few"/)
    bad(errs, /unknown word "choose"/)
  })
  const freq: Array<[string, string]> = [
    ['Many choose 3.Nge2.', 'many'],
    ['3.Nge2 is the classical reply.', 'classical'],
    ['3.Nge2 is an established choice.', 'established'],
    ['3.Nge2 is the modern reply.', 'modern'],
    ['All lines here start with 3.Nge2.', 'all'],
    ['Some players answer with 3.Nge2.', 'some'],
  ]
  for (const [t, word] of freq) it(`"${t}" fails on "${word}" (real 3.Nge2, 9 games)`, () => bad(entry(P, 'Nge2', t), new RegExp(`unknown word "${word}"`)))
  it('conditionals are not in the vocabulary', () => {
    bad(main(B, 'If White errs, Black is equal.'), /unknown word "if"/)
  })
  it('hyphens split a word, and the halves are unknown words', () => {
    bad(main(setAfter(clone(P), { cp: 250 }), 'White is win-ning.'), /unknown word "ning"/)
    bad(main(P, 'Bc4 is well-known.'), /unknown word "well"/)
    bad(main(P, 'Black is lo-sing.'), /unknown word "lo"/)
    // File letters are listed, so "the f-file" and "the e-pawn" pass.
    ok(main(P, 'Your rook goes to the f-file and your e-pawn stays on e4.'))
  })
})

describe('review 2 (non-blocking): side resolution, passive absolutes, questions', () => {
  it('"White\'s opponent" / "Black\'s opponent" name the other side of the NAMED side, not of "you" (real 2...Bc5, +34 cp for White)', () => {
    ok(entry(B, 'Bc5', "After 2...Bc5, Black's opponent is slightly better."))
    ok(entry(B, 'Bc5', "The position is slightly better for Black's opponent."))
    bad(entry(B, 'Bc5', "After 2...Bc5, White's opponent is slightly better."), /for Black \(from "White's opponent"\)/)
    bad(entry(B, 'Bc5', "The position is slightly better for White's opponent."), /for Black \(from "White's opponent"\)/)
    // On the White-to-move packet "your opponent" is Black, "White's opponent" too, "Black's opponent" is White.
    const p = setAfter(clone(P), { cp: 50 })
    ok(main(p, "Black's opponent is slightly better."))
    bad(main(p, "White's opponent is slightly better."), /for Black \(from "White's opponent"\)/)
  })
  it('passive "White is crushed" is not a win claim for White and never passes', () => {
    for (const cp of [-250, 1, 250]) bad(main(setAfter(clone(P), { cp }), 'White is crushed.'), /"crushed" is not an allowed evaluation word/)
    bad(main(setAfter(clone(P), { mate: 3 }), 'Black is crushed.'), /not an allowed evaluation word/)
  })
  it('a question does not state the band', () => {
    bad(main(P, 'Is the game equal?'), /in a question/)
    bad(main(setAfter(clone(P), { cp: 250 }), 'Is White winning?'), /in a question/)
    bad(entry(P, 'g3', 'Is 3.g3 common?'), /in a question/)
  })
})

describe('characters that could hide a word from the rules', () => {
  it('zero-width, homoglyph, fullwidth and non-breaking characters are rejected', () => {
    bad(main(P, 'White is w\u200Binning.'), /non-ASCII characters are not allowed \(U\+200B\)/)
    bad(main(P, 'White is w\u0456nning.'), /non-ASCII characters are not allowed \(U\+0456\)/)
    bad(main(P, '\uFF37hite is winning.'), /U\+FF37/)
    bad(main(P, 'Bc4 is the main\u00A0try.'), /U\+00A0/)
    bad(main(P, 'Bc4 is the main line\u2026'), /U\+2026/)
  })
  it('typographic quotes and dashes are allowed', () => {
    ok(main(P, 'Black\u2019s knight eyes e4 \u2013 and also \u201Cf2\u201D.'))
  })
})
