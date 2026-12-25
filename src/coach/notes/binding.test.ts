import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { loadIdeas } from '../../ideas/load'
import { bc4Packet } from './noteFixtures'
import type { Claim, Sentence } from './schema'
import { alternativeSection, findAlternative, mainSection, validateSentence, verifyClaim, type Section, type VerifyContext } from './validate'

/*
 * Clause-to-claim binding on the REAL stored packet of 1.e4 e5 2.Nc3 Nc6 3.Bc4
 * (data/coach/packets/vienna.json). Facts that must hold are checked by the
 * verifiers first, so every "rejected" below is rejected by the binding, not
 * because the claim is false (unless the test says so).
 */

const ideas = loadIdeas()
const p = bc4Packet()
const main: VerifyContext = { packet: p, section: mainSection(p), ideas }
const g3: VerifyContext = { packet: p, section: alternativeSection(p, findAlternative(p, 'g3')!), ideas }
const S = (text: string, ...claims: Claim[]): Sentence => ({ text, claims })
const run = (ctx: VerifyContext, text: string, ...claims: Claim[]) => validateSentence(S(text, ...claims), 's', ctx)
const errs = (ctx: VerifyContext, text: string, ...claims: Claim[]) => run(ctx, text, ...claims).join('\n')

const ATT_F7: Claim = { kind: 'attacks', piece: 'b', from: 'c4', target: 'f7' }
const ATT_F7_P: Claim = { kind: 'attacks', piece: 'b', from: 'c4', target: 'f7', targetPiece: 'p' }
const ONLY_K: Claim = { kind: 'only-defender', piece: 'k', from: 'e8', target: 'f7' }
const DEV_BC4: Claim = { kind: 'develops', piece: 'b', square: 'c4', san: 'Bc4', at: 'before' }
const POP_BC4: Claim = { kind: 'frequency-band', move: 'Bc4', band: 'most-popular' }
const CTRL_D5: Claim = { kind: 'controls-square', side: 'white', square: 'd5', piece: 'b', from: 'c4' }
const PIN: Claim = { kind: 'pins', pinner: { piece: 'b', square: 'g5' }, pinned: { piece: 'n', square: 'f6' }, behind: { piece: 'q', square: 'd8' }, at: 9 }
const NO_PATTERN = /matches no sentence pattern/

describe('the facts these tests lean on are true (verifiers)', () => {
  it('3.Bc4 board, explorer and the recorded 3.g3 line', () => {
    for (const c of [ATT_F7, ATT_F7_P, ONLY_K, DEV_BC4, POP_BC4, CTRL_D5]) expect(verifyClaim(c, main)).toBeNull()
    expect(verifyClaim(PIN, g3)).toBeNull()
  })
})

describe('must reject: reviewer counter-examples (attempt 3) and the lead list', () => {
  it('B2: "Black plays Bc4." in the position where White plays Bc4', () => {
    expect(errs(main, 'Black plays Bc4.', DEV_BC4)).toMatch(NO_PATTERN)
    expect(errs(main, 'Black plays Bc4.', POP_BC4)).toMatch(NO_PATTERN)
    // The "plays" phrasings check the side to move of the position the move is made in.
    expect(run(main, 'White plays Bc4, developing the bishop.', DEV_BC4)).toEqual([])
    expect(errs(main, 'Black plays Bc4, developing the bishop.', DEV_BC4)).toContain('Bc4 is made in a position where White is to move')
    expect(errs(main, 'Black develops the bishop with Bc4.', DEV_BC4)).toContain('where White is to move')
    expect(run(main, 'White most often plays Bc4 here.', POP_BC4)).toEqual([])
    expect(errs(main, 'Black most often plays Bc4 here.', POP_BC4)).toContain('where White is to move')
  })

  it('B2: "White is on f7."', () => {
    expect(errs(main, 'White is on f7.', ATT_F7)).toMatch(NO_PATTERN)
    expect(errs(main, 'White is on f7.', ATT_F7_P)).toMatch(NO_PATTERN)
  })

  it('B3: "Bc4 aims at f7; g3 is the most popular move here." with a true most-popular claim for Bc4', () => {
    const e = errs(main, 'Bc4 aims at f7; g3 is the most popular move here.', ATT_F7, POP_BC4)
    expect(e).toContain('move: the text names g3, the claim Bc4')
    // With only the attack claim, the second clause has no claim of its own.
    expect(errs(main, 'Bc4 aims at f7; g3 is the most popular move here.', ATT_F7)).toContain('2 clause(s) but the sentence has 1 claim(s)')
    // With a most-popular claim for g3 the claim itself is false (633 < 760 games).
    expect(errs(main, 'Bc4 aims at f7; g3 is the most popular move here.', ATT_F7, { kind: 'frequency-band', move: 'g3', band: 'most-popular' })).toMatch(/not "most-popular"/)
    // The honest version passes.
    expect(run(main, 'Bc4 aims at f7; Bc4 is the most popular move here.', ATT_F7, POP_BC4)).toEqual([])
  })

  it('prose contradicting a true claim: wrong piece (knight vs bishop pin), wrong target (f6 vs f7)', () => {
    expect(errs(g3, 'Later, the knight on g5 pins the knight on f6 to the queen.', PIN)).toContain('pinner: the text names a knight, the claim a bishop')
    expect(errs(main, 'Bc4 aims at f6.', ATT_F7)).toContain('target: the text names f6, the claim f7')
    expect(errs(main, 'Only the king defends f6.', ONLY_K)).toContain('target: the text names f6, the claim f7')
  })

  it('hallucinated square', () => {
    expect(errs(main, 'The bishop on c4 controls d5 and h5.', CTRL_D5)).toMatch(NO_PATTERN)
    expect(errs(main, 'The bishop on c4 controls h5.', CTRL_D5)).toContain('square: the text says h5, the claim d5')
    expect(errs(main, 'Bc4 aims at f7; h5 is rarely played here.', ATT_F7)).toContain('2 clause(s) but the sentence has 1 claim(s)')
  })

  it('wrong attacker', () => {
    expect(errs(main, 'The queen on d1 attacks f7.', ATT_F7)).toContain('subject: the text names a queen, the claim a bishop')
    expect(errs(main, 'Nf3 aims at f7.', ATT_F7)).toMatch(/Nf3 is not the move played just before the claim's position \(Bc4 is\)/)
    // A false queen claim with matching prose is rejected by the verifier.
    expect(errs(main, 'The queen on d1 attacks f7.', { kind: 'attacks', piece: 'q', from: 'd1', target: 'f7' })).toContain('no queen on d1 attacking f7')
  })

  it('relational word without a claim of its kind', () => {
    expect(errs(main, 'Bc4 aims at f7.', DEV_BC4)).toContain('reads as attacks but claims[0] is develops')
    expect(errs(main, 'Only the king defends f7.', { kind: 'defends', piece: 'k', from: 'e8', target: 'f7' })).toContain('reads as only-defender but claims[0] is defends')
    expect(errs(main, 'Bc4 aims at f7, and only the king defends f7.', ATT_F7)).toContain('2 clause(s) but the sentence has 1 claim(s)')
  })

  it('sentence without claims, and unknown claim kind', () => {
    expect(run(main, 'Bc4 aims at f7.')).toEqual(['s: a sentence needs at least one claim'])
    expect(errs(main, 'Bc4 aims at f7.', { kind: 'forks' } as unknown as Claim)).toContain('unknown claim kind "forks"')
  })
})

describe('adversarial: trying to break the parser', () => {
  it('extra words, two facts in one clause, other connectives, negation, case', () => {
    for (const t of [
      'Bc4 really aims at f7.',
      'Bc4 aims at f7 and d5.',
      'Bc4 develops the bishop and aims at f7.',
      'Bc4 aims at f7, so Black must be careful.',
      'Bc4 aims at f7, which only the king guards.',
      'Bc4 does not aim at f7.',
      'Bc4 aims at F7.',
      'It aims at f7.',
    ]) {
      expect(errs(main, t, ATT_F7), t).toMatch(NO_PATTERN)
    }
  })

  it('a popularity word next to a different move, or with the other band', () => {
    const e = errs(main, 'Bc4 aims at f7, and g3 is rarely played here.', ATT_F7, POP_BC4)
    expect(e).toContain('move: the text names g3, the claim Bc4')
    expect(e).toContain('band: the text says rare, the claim most-popular')
    expect(errs(main, 'Bc4 is rarely played here.', POP_BC4)).toContain('band: the text says rare, the claim most-popular')
  })

  it('claims are bound in order: swapping the clauses or the claims fails', () => {
    expect(errs(main, 'Bc4 is the most popular move here; Bc4 aims at f7.', ATT_F7, POP_BC4)).toMatch(/reads as frequency-band but claims\[0\] is attacks/)
  })

  it('side swaps', () => {
    expect(run(main, 'White controls d5.', { kind: 'controls-square', side: 'white', square: 'd5' })).toEqual([])
    expect(errs(main, 'Black controls d5.', { kind: 'controls-square', side: 'white', square: 'd5' })).toContain('side: the text says black, the claim white')
    // "White controls d5" with a piece-specific claim: the claim names more than the text.
    expect(errs(main, 'White controls d5.', CTRL_D5)).toContain('the claim names the bishop on c4, the text names no piece')
  })

  it('pieces and squares must be exactly the claim\'s', () => {
    expect(run(main, 'The bishop on c4 controls d5.', CTRL_D5)).toEqual([])
    const swapped = errs(main, 'The bishop on d5 controls c4.', CTRL_D5)
    expect(swapped).toContain('subject: the text names d5, the claim c4')
    expect(swapped).toContain('square: the text says c4, the claim d5')
    expect(errs(main, 'Only the queen defends f7.', ONLY_K)).toContain('subject: the text names a queen, the claim a king')
    expect(run(main, 'Bc4 aims at the pawn on f7.', ATT_F7_P)).toEqual([])
    expect(errs(main, 'Bc4 aims at the knight on f7.', ATT_F7_P)).toContain('target piece: the text names a knight, the claim a pawn')
    expect(errs(main, 'Bc4 aims at f7.', ATT_F7_P)).toContain('target piece: the text names only the square, the claim a pawn')
    expect(errs(main, 'Bc4 aims at the pawn on f7.', ATT_F7)).toContain('the claim no targetPiece')
  })

  it('pinned piece and piece behind cannot be swapped', () => {
    expect(run(g3, 'Later, Bg5 pins the knight on f6 to the queen.', PIN)).toEqual([])
    expect(run(g3, 'Later, the knight on f6 is pinned to the queen by Bg5.', PIN)).toEqual([])
    const e = errs(g3, 'Later, Bg5 pins the queen to the knight on f6.', PIN)
    expect(e).toContain('pinned piece: the text names a queen, the claim a knight')
    expect(e).toContain('piece behind: the text names a knight, the claim a queen')
  })

  it('"Later, " exactly when the claim is about a later move of the line', () => {
    expect(errs(main, 'Later, Bc4 aims at f7.', ATT_F7)).toContain('"Later, " needs a claim about a later move')
    expect(errs(g3, 'Bg5 pins the knight on f6 to the queen.', PIN)).toContain('start the clause with "Later, "')
    expect(errs(main, 'Later, Bc4 is the most popular move here.', POP_BC4)).toContain('"Later, " needs a claim about a later move')
  })

  it('castling: the side that castles and the side to move when the move is made', () => {
    const OO: Claim = { kind: 'castles', side: 'black', wing: 'kingside', san: 'O-O', at: 16 }
    expect(main.section.line[15]).toBe('O-O')
    expect(run(main, 'Later, Black plays O-O, castling kingside.', OO)).toEqual([])
    const e = errs(main, 'Later, White plays O-O, castling kingside.', OO)
    expect(e).toContain('side: the text says white, the claim black')
    expect(e).toContain('O-O is made in a position where Black is to move')
    expect(errs(main, 'Later, Black castles kingside.', OO)).toContain('the claim names the move O-O, the text does not')
  })

  it('eval words exist only in their own pattern, bound to their own move', () => {
    expect(run(g3, 'After g3, the position is equal.', { kind: 'eval-band', band: 'equal' })).toEqual([])
    expect(errs(main, 'After g3, the position is equal.', { kind: 'eval-band', band: 'equal' })).toContain('move: the text names g3, the claim Bc4')
    // Real own-search eval of 3.f4 is -27: "equal", not "slightly better" for Black.
    expect(errs(main, 'Black is slightly better after f4.', { kind: 'eval-band', band: 'slightly-better', side: 'black', move: 'f4' })).toMatch(/27 cp for black is not "slightly-better"/)
    expect(errs(main, 'Bc4 aims at f7, and the position is equal.', ATT_F7, { kind: 'eval-band', band: 'equal' })).toMatch(NO_PATTERN)
  })

  it('material: the side and amount of the text must equal the claim (1.e4 d5 2.exd5, synthetic section on a real position)', () => {
    const c = new Chess()
    for (const m of ['e4', 'd5']) c.move(m)
    const before = c.fen()
    c.move('exd5')
    const section: Section = { kind: 'consequence', move: 'exd5', line: ['exd5'], fens: [before, c.fen()] }
    const ctx: VerifyContext = { ...main, section }
    const gain: Claim = { kind: 'material-after-line', move: 'exd5', line: ['exd5'], delta: 1 }
    expect(run(ctx, 'After exd5, White is a pawn up.', gain)).toEqual([])
    expect(errs(ctx, 'After exd5, Black is a pawn up.', gain)).toContain('is a change of -1 for white')
    expect(errs(ctx, 'After exd5, White is a piece up.', gain)).toContain('is a change of 3 for white')
    expect(errs(ctx, 'After exd5, material is level.', gain)).toContain('material change: the text says 0, the claim 1')
  })

  it('idea sentences name only the idea\'s own moves and side, and hold only idea clauses', () => {
    const IDEA: Claim = { kind: 'idea', ideaId: 'vienna-quiet-bc4-g3' }
    expect(run(main, 'Bc4 is a typical plan for White.', IDEA)).toEqual([])
    expect(run(main, 'A typical plan for White is g3.', IDEA)).toEqual([])
    expect(errs(main, 'f4 is a typical plan for White.', IDEA)).toContain("f4 is not an on-plan move of idea \"vienna-quiet-bc4-g3\" (outside that idea's parameters)")
    expect(errs(main, 'Bc4 is a typical plan for Black.', IDEA)).toContain('side: the text names Black')
    expect(errs(main, 'Bc4 is off the usual plan for White.', IDEA)).toContain('not an off-plan move')
    expect(errs(main, 'Bc4 is a typical plan for White, and Bc4 aims at f7.', IDEA, ATT_F7)).toContain('may hold only idea clauses')
  })
})
