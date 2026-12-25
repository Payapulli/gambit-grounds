import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { CLAIM_KINDS, type Claim, type NoteRecord, type Sentence } from './schema'
import { bc4Packet, f4Packet, makeNote } from './noteFixtures'
import {
  alternativeSection,
  checkPacketLines,
  CLAIM_VERIFIERS,
  EVAL_BAND_RULES,
  findAlternative,
  mainSection,
  moveEval,
  validateNote,
  validateSentence,
  verifyClaim,
  type Section,
  type VerifyContext,
} from './validate'
import { loadIdeas } from '../../ideas/load'
import type { Packet } from './packet'

/*
 * Every position below is real: the stored Vienna packets (recorded engine
 * output, data/coach/packets/vienna.json) and their recorded engine lines.
 * Facts are not asserted from memory: the validator recomputes each claim
 * with chess.js / the T-305 detectors / the packet's engine and explorer data.
 *
 * Positions used:
 * - 1.e4 e5 2.Nc3 Nc6 3.Bc4 (move Bc4): the c4 bishop hits f7, whose only
 *   defender is the e8 king (also pinned down by the T-306 packet test).
 * - its alternative 3.g3 with recorded line g3 Bc5 Bg2 Nf6 Nf3 d6 d3 a5 Bg5 h6
 *   Bxf6 Qxf6 Nd5 Qd8 c3 a4: after ply 9 (Bg5) the g5 bishop pins the f6
 *   knight to the d8 queen; Bxf6 Qxf6 trades bishop for knight.
 * - 1.e4 e5 2.Nc3 Nf6 3.f4 (move f4), best line f4 d5 fxe5 Nxe4 ...
 */

const ideas = loadIdeas()
const ok = (n: NoteRecord) => validateNote(n, { ideas })
const errorsOf = (n: NoteRecord) => ok(n).errors.join('\n')

const S = (text: string, ...claims: Claim[]): Sentence => ({ text, claims })

// ---- good notes ------------------------------------------------------------------------

const BC4_WHY = S(
  'Bc4 aims at f7, which only the king guards.',
  { kind: 'attacks', piece: 'b', from: 'c4', target: 'f7' },
  { kind: 'only-defender', piece: 'k', from: 'e8', target: 'f7' },
)
const BC4_POPULAR = S('Bc4 is the most popular move here.', { kind: 'frequency-band', move: 'Bc4', band: 'most-popular' })
const BC4_IDEA = S('Bc4 is one of your quiet set-ups, with g3 the other.', { kind: 'idea', ideaId: 'vienna-quiet-bc4-g3' })
const BC4_WATCH = S('Your bishop on c4 also covers d5.', { kind: 'controls-square', side: 'white', square: 'd5', piece: 'b', from: 'c4' })
const G3_PIN = S('Later Bg5 pins the knight on f6 to the queen.', {
  kind: 'pins',
  pinner: { piece: 'b', square: 'g5' },
  pinned: { piece: 'n', square: 'f6' },
  behind: { piece: 'q', square: 'd8' },
  at: 9,
})
const G3_EQUAL = S('After g3 the game stays equal.', { kind: 'eval-band', band: 'equal' })
const G3_TRADE = S('Bxf6 and Qxf6 keep the material level.', {
  kind: 'material-after-line',
  move: 'g3',
  line: ['g3', 'Bc5', 'Bg2', 'Nf6', 'Nf3', 'd6', 'd3', 'a5', 'Bg5', 'h6', 'Bxf6', 'Qxf6'],
  delta: 0,
})
const BB5_RARE = S('Bb5 is rare here.', { kind: 'frequency-band', move: 'Bb5', band: 'rare' })

function goodBc4(): NoteRecord {
  return makeNote(bc4Packet(), {
    why: [BC4_WHY, BC4_POPULAR],
    idea: [BC4_IDEA],
    watchFor: [BC4_WATCH],
    ifDeviates: [{ move: 'g3', sentences: [G3_PIN, G3_EQUAL, G3_TRADE] }],
    commonMistakes: [{ move: 'Bb5', sentences: [BB5_RARE] }],
  })
}

function goodF4(): NoteRecord {
  return makeNote(f4Packet(), {
    why: [
      S('f4 is a pawn break against e5.', { kind: 'pawn-break', side: 'white', san: 'f4', targets: ['e5'] }),
      S('f4 threatens to take the pawn on e5.', { kind: 'threatens-capture', san: 'f4', piece: 'p', target: 'e5', targetPiece: 'p' }),
    ],
    idea: [S('Black often meets f4 with d5.', { kind: 'idea', ideaId: 'vienna-falkbeer-d5' })],
    watchFor: [
      S('Black can take on f4 with the e5 pawn.', { kind: 'can-capture', piece: 'p', from: 'e5', target: 'f4', captured: 'p' }),
      S('Later fxe5 opens the f-file for you.', { kind: 'opens-file', side: 'white', file: 'f', san: 'fxe5', status: 'half-open', at: 2 }),
    ],
    commonMistakes: [{ move: 'd3', sentences: [S('d3 is rare here.', { kind: 'frequency-band', move: 'd3', band: 'rare' })] }],
  })
}

/** goodBc4 with one section replaced. */
function bc4With(parts: Partial<Pick<NoteRecord, 'why' | 'idea' | 'watchFor' | 'ifDeviates' | 'commonMistakes'>>): NoteRecord {
  const g = goodBc4()
  return makeNote(bc4Packet(), { why: g.why, idea: g.idea, watchFor: g.watchFor, ifDeviates: g.ifDeviates, commonMistakes: g.commonMistakes, ...parts })
}

describe('good notes on real Vienna packets pass', () => {
  it('3.Bc4: f7 pressure, popularity, idea, d5 control, 3.g3 consequences, 3.Bb5 frequency', () => {
    expect(ok(goodBc4())).toEqual({ ok: true, errors: [] })
  })
  it('3.f4 (after 2...Nf6): pawn break, capture threat, idea, exf4 available, the f-file after fxe5', () => {
    expect(ok(goodF4())).toEqual({ ok: true, errors: [] })
  })
})

// ---- deliberately bad notes ---------------------------------------------------------------

describe('bad notes are rejected', () => {
  it('prose contradicting a true claim: text names f6 while the claims target f7', () => {
    const n = bc4With({ why: [{ ...BC4_WHY, text: 'Bc4 aims at f6, which only the king guards.' }] })
    const e = errorsOf(n)
    expect(ok(n).ok).toBe(false)
    expect(e).toContain('"f6" is named in the text but is not an argument of any claim')
    expect(e).toMatch(/"aims" \(subject Bc4, target f6\) does not match any attacks claim/)
  })

  it('prose contradicting a true claim: text says the knight pins while the claim is a bishop pin', () => {
    const n = bc4With({ ifDeviates: [{ move: 'g3', sentences: [{ ...G3_PIN, text: 'Later the knight on g5 pins the knight on f6 to the queen.' }] }] })
    // Every token is some argument (g5, knight, f6, queen): only the binding catches it.
    expect(errorsOf(n)).not.toContain('is not an argument')
    expect(errorsOf(n)).toMatch(/"pins" \(subject knight g5, target knight f6 queen\) does not match any pins claim/)
  })

  it('a false claim fails even when the prose matches it: f6 instead of f7, knight pin instead of bishop pin', () => {
    const f6 = bc4With({
      why: [
        S(
          'Bc4 aims at f6, which only the king guards.',
          { kind: 'attacks', piece: 'b', from: 'c4', target: 'f6' },
          { kind: 'only-defender', piece: 'k', from: 'e8', target: 'f6' },
        ),
      ],
    })
    expect(errorsOf(f6)).toContain('no bishop on c4 attacking f6')
    expect(errorsOf(f6)).toContain('is not the only defender of f6')
    const knightPin = bc4With({
      ifDeviates: [{ move: 'g3', sentences: [S('Later the knight on g5 pins the knight on f6 to the queen.', { ...(G3_PIN.claims[0] as Extract<Claim, { kind: 'pins' }>), pinner: { piece: 'n', square: 'g5' } })] }],
    })
    expect(errorsOf(knightPin)).toContain('no pin of the knight on f6 by the knight on g5 to d8')
  })

  it('hallucinated square: a square no claim of the sentence carries', () => {
    const n = bc4With({ watchFor: [{ ...BC4_WATCH, text: 'Your bishop on c4 also covers d5 and h5.' }] })
    expect(errorsOf(n)).toContain('"h5" is named in the text but is not an argument of any claim of this sentence')
  })

  it('wrong attacker: the queen named instead of the bishop (true claim), or a false queen claim', () => {
    const named = bc4With({ why: [{ ...BC4_WHY, text: 'The queen aims at f7, which only the king guards.' }] })
    expect(errorsOf(named)).toContain('"queen" is named in the text but is not an argument')
    expect(errorsOf(named)).toMatch(/"aims" \(subject queen, target f7\) does not match/)
    const claimed = bc4With({
      why: [S('The queen aims at f7, which only the king guards.', { kind: 'attacks', piece: 'q', from: 'd1', target: 'f7' }, BC4_WHY.claims[1])],
    })
    expect(errorsOf(claimed)).toContain('no queen on d1 attacking f7')
  })

  it('relational word without a claim of its kind', () => {
    const n = bc4With({ why: [S('Bc4 eyes the centre.', { kind: 'develops', piece: 'b', square: 'c4', san: 'Bc4' })] })
    expect(errorsOf(n)).toContain('relational word "eyes" has no attacks claim')
    const guards = bc4With({ why: [S('Bc4 aims at f7, which only the king guards.', BC4_WHY.claims[0])] })
    expect(errorsOf(guards)).toContain('"king" is named in the text but is not an argument')
    expect(errorsOf(guards)).toContain('relational word "guards" has no defends/only-defender claim')
  })

  it('unsupported material claim in ifDeviates: "g3 wins a pawn" against the recorded 3.g3 line', () => {
    const n = bc4With({
      ifDeviates: [{ move: 'g3', sentences: [S('g3 wins a pawn.', { kind: 'material-after-line', move: 'g3', line: ['g3', 'Bc5', 'Bg2'], delta: 1 })] }],
    })
    expect(errorsOf(n)).toContain('after g3 Bc5 Bg2 the material change is 0, not 1')
  })

  it('a material gain that is taken back later in the recorded line is rejected (Bxf6 Qxf6)', () => {
    const line = ['g3', 'Bc5', 'Bg2', 'Nf6', 'Nf3', 'd6', 'd3', 'a5', 'Bg5', 'h6', 'Bxf6']
    const n = bc4With({ ifDeviates: [{ move: 'g3', sentences: [S('Bxf6 wins a knight.', { kind: 'material-after-line', move: 'g3', line, delta: 3 })] }] })
    expect(errorsOf(n)).toContain('the change of 3 does not hold to the end of the recorded line (0 there)')
  })

  it('a material claim about an alternative outside its own entry is rejected', () => {
    const n = bc4With({ why: [BC4_WHY, { ...G3_TRADE }] })
    expect(errorsOf(n)).toContain("must be checked against g3's own line")
  })

  it('unknown claim kind', () => {
    const n = goodBc4()
    ;(n.why[0].claims as unknown[]).push({ kind: 'forks', piece: 'n', from: 'e5' })
    expect(ok(n).ok).toBe(false)
    expect(errorsOf(n)).toContain('unknown claim kind "forks"')
    const ctx: VerifyContext = { packet: bc4Packet(), section: mainSection(bc4Packet()), ideas }
    expect(verifyClaim({ kind: 'forks' }, ctx)).toBe('unknown claim kind "forks"')
    expect(verifyClaim({ kind: 'Attacks' }, ctx)).toMatch(/unknown claim kind/)
  })
})

// ---- consequences -----------------------------------------------------------------------------

describe('consequences: every ifDeviates / commonMistakes move has its own packet sub-entry', () => {
  it('a move without a packet alternative is rejected', () => {
    const n = bc4With({ ifDeviates: [{ move: 'h4', sentences: [S('h4 is rare here.', { kind: 'frequency-band', move: 'h4', band: 'rare' })] }] })
    expect(errorsOf(n)).toContain('h4 has no packet sub-entry (packet.alternatives)')
    const own = bc4With({ commonMistakes: [{ move: 'Bc4', sentences: [BC4_POPULAR] }] })
    expect(errorsOf(own)).toContain("Bc4 is the note's own move")
  })

  it('tactical claims in an entry are checked on that alternative line, not the main position', () => {
    const f7 = S('The bishop on c4 aims at f7.', { kind: 'attacks', piece: 'b', from: 'c4', target: 'f7' })
    expect(ok(bc4With({ why: [f7] })).ok).toBe(true)
    expect(errorsOf(bc4With({ ifDeviates: [{ move: 'g3', sentences: [f7] }] }))).toContain('no bishop on c4 attacking f7')
  })

  it('the pin is checked at the stated ply of the 3.g3 line, and only there', () => {
    const pin = G3_PIN.claims[0] as Extract<Claim, { kind: 'pins' }>
    const at = (n: number | 'after') => bc4With({ ifDeviates: [{ move: 'g3', sentences: [S(G3_PIN.text, { ...pin, at: n })] }] })
    expect(ok(at(9)).ok).toBe(true)
    expect(ok(at('after')).ok).toBe(false)
    expect(errorsOf(at(40))).toContain('at ply 40 is beyond the recorded line of g3 (16 plies)')
  })

  it('every recorded line of the packet is replayed in full (T-306 review)', () => {
    expect(checkPacketLines(bc4Packet())).toEqual([])
    const bad: Packet = bc4Packet()
    bad.alternatives[0].line = [...bad.alternatives[0].line.slice(0, 5), 'Ke2', ...bad.alternatives[0].line.slice(5)]
    expect(checkPacketLines(bad).join('\n')).toMatch(/alternatives\[0\] \(g3\): move 6 \(Ke2\) .* is illegal/)
    const deep: Packet = bc4Packet()
    deep.eval.after.lines[2].pv[10] = 'Qh5'
    expect(checkPacketLines(deep).join('\n')).toMatch(/eval.after.lines\[2\]: move 11 \(Qh5\)/)
    const n = makeNote(bad, { why: [BC4_WHY] })
    expect(validateNote(n, { ideas }).errors[0]).toMatch(/^packet: alternatives\[0\]/)
  })
})

// ---- idea claims ----------------------------------------------------------------------------

describe('idea(ideaId)', () => {
  it('passes for an idea attached to the position whose parameters cover every name', () => {
    expect(ok(bc4With({ idea: [BC4_IDEA] })).ok).toBe(true)
  })
  it('rejects a square/move outside the idea parameters, even if another claim covers it', () => {
    const outside = bc4With({ idea: [S('Bc4 prepares f4.', { kind: 'idea', ideaId: 'vienna-quiet-bc4-g3' })] })
    expect(errorsOf(outside)).toContain('"f4" is outside the parameters of the sentence\'s idea')
    const covered = bc4With({
      idea: [S('Bc4 is a quiet set-up and aims at f7.', { kind: 'idea', ideaId: 'vienna-quiet-bc4-g3' }, { kind: 'attacks', piece: 'b', from: 'c4', target: 'f7' })],
    })
    expect(errorsOf(covered)).toContain('"f7" is outside the parameters of the sentence\'s idea')
  })
  it('rejects an idea that exists but is not attached here, and an unknown id', () => {
    expect(errorsOf(bc4With({ idea: [S('Black meets this with d5.', { kind: 'idea', ideaId: 'vienna-falkbeer-d5' })] }))).toContain(
      'idea "vienna-falkbeer-d5" is not attached to this position',
    )
    expect(errorsOf(bc4With({ idea: [S('Play Bc4.', { kind: 'idea', ideaId: 'vienna-made-up' })] }))).toContain('unknown idea id "vienna-made-up"')
  })
})

// ---- per-kind verifiers on real positions ------------------------------------------------------

describe('every claim kind has a named verifier', () => {
  it('one verifier per kind of the closed list, each naming its source', () => {
    expect(Object.keys(CLAIM_VERIFIERS).sort()).toEqual([...CLAIM_KINDS].sort())
    for (const k of CLAIM_KINDS) expect(CLAIM_VERIFIERS[k].source).toMatch(/chess\.js|T-305 detector|detector|packet engine data|explorer data|ideas data/)
  })

  const bc4 = bc4Packet()
  const main: VerifyContext = { packet: bc4, section: mainSection(bc4), ideas }

  it('develops / defends / castles on the recorded 3.Bc4 line (Black O-O at ply 16, White O-O-O at ply 19)', () => {
    expect(main.section.line.slice(15, 19)).toEqual(['O-O', 'Be3', 'a5', 'O-O-O'])
    expect(verifyClaim({ kind: 'develops', piece: 'b', square: 'c4', san: 'Bc4' }, main)).toBeNull()
    expect(verifyClaim({ kind: 'develops', piece: 'n', square: 'f3', san: 'Bc4' }, main)).toMatch(/does not develop/)
    expect(verifyClaim({ kind: 'castles', side: 'black', wing: 'kingside', san: 'O-O', at: 16 }, main)).toBeNull()
    expect(verifyClaim({ kind: 'castles', side: 'white', wing: 'queenside', san: 'O-O-O', at: 19 }, main)).toBeNull()
    expect(verifyClaim({ kind: 'castles', side: 'white', wing: 'kingside' }, main)).toMatch(/has not castled/)
    expect(verifyClaim({ kind: 'castles', side: 'black', wing: 'kingside', san: 'O-O-O', at: 16 }, main)).toMatch(/is not kingside castling/)
    // After 3.Bc4 the c6 knight is defended by the b7 and d7 pawns (two defenders, so not only-defender).
    expect(verifyClaim({ kind: 'defends', piece: 'p', from: 'b7', target: 'c6', targetPiece: 'n' }, main)).toBeNull()
    expect(verifyClaim({ kind: 'only-defender', piece: 'p', from: 'b7', target: 'c6' }, main)).toMatch(/not the only defender/)
  })

  it('sharp: the stored 3.Bc4 position is not sharp; sharp is never checked on an alternative line', () => {
    expect(verifyClaim({ kind: 'sharp' }, main)).toMatch(/not sharp/)
    const g3 = alternativeSection(bc4, findAlternative(bc4, 'g3')!)
    expect(verifyClaim({ kind: 'sharp' }, { ...main, section: g3 })).toMatch(/only the note position/)
  })

  it('can-capture is pin-aware: Nxd4 is illegal after 1.e4 e5 2.Nf3 Nc6 3.Bb5 d6 4.d4 although the knight attacks d4', () => {
    const c = new Chess()
    for (const m of ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'd6']) c.move(m)
    const before = c.fen()
    c.move('d4')
    const section: Section = { kind: 'main', move: 'd4', line: ['d4'], fens: [before, c.fen()] }
    const ctx: VerifyContext = { ...main, section }
    expect(verifyClaim({ kind: 'attacks', piece: 'n', from: 'c6', target: 'd4' }, ctx)).toBeNull()
    expect(verifyClaim({ kind: 'can-capture', piece: 'n', from: 'c6', target: 'd4', captured: 'p' }, ctx)).toMatch(/cannot legally take/)
    expect(verifyClaim({ kind: 'can-capture', piece: 'p', from: 'e5', target: 'd4', captured: 'p' }, ctx)).toBeNull()
  })

  it('frequency-band uses the explorer counts of the position (3.Bc4 most popular; 3.g3 common; 3.Bb5 rare)', () => {
    expect(verifyClaim({ kind: 'frequency-band', move: 'g3', band: 'common' }, main)).toBeNull()
    expect(verifyClaim({ kind: 'frequency-band', move: 'g3', band: 'most-popular' }, main)).toMatch(/not "most-popular"/)
    expect(verifyClaim({ kind: 'frequency-band', move: 'Bb5', band: 'common' }, main)).toMatch(/not "common"/)
    expect(verifyClaim({ kind: 'frequency-band', move: 'h4', band: 'rare' }, main)).toMatch(/not in the explorer snapshot/)
  })
})

// ---- eval-band: own-search eval, never MultiPV rank (D45 decision) --------------------------------

describe('eval-band and move comparison use each move\'s OWN fixed-budget search', () => {
  const p = bc4Packet()
  const line = (san: string) => p.eval.before.lines.find((l) => l.san === san)!
  const ctx: VerifyContext = { packet: p, section: mainSection(p), ideas }

  it('the 3.Bc4 packet shows rank and own search disagreeing: g3 rank 2 (+2) but own -1; Nge2 rank 3 (-1) but own +14', () => {
    expect(findAlternative(p, 'g3')!.engineRank).toBe(2)
    expect(findAlternative(p, 'Nge2')!.engineRank).toBe(3)
    expect(line('g3').score).toEqual({ cp: 2 })
    expect(line('Nge2').score).toEqual({ cp: -1 })
    expect(moveEval(p, 'g3')).toEqual({ cp: -1 })
    expect(moveEval(p, 'Nge2')).toEqual({ cp: 14 })
    // The played move (not in the top 3: engineRank null) uses the search after it.
    expect(p.move.engineRank).toBeNull()
    expect(moveEval(p, 'Bc4')).toEqual(p.eval.after.eval)
    expect(moveEval(p, 'h4')).toBeUndefined()
  })

  it('the band follows the own-search eval when it differs from the MultiPV score (synthetic own eval)', () => {
    // Synthetic: only the alternative's own-search number is changed, to a value in another band.
    const q = bc4Packet()
    findAlternative(q, 'Nge2')!.eval = { cp: 50 }
    const qctx: VerifyContext = { ...ctx, packet: q }
    expect(verifyClaim({ kind: 'eval-band', band: 'slightly-better', side: 'white', move: 'Nge2' }, qctx)).toBeNull()
    // The MultiPV score of Nge2 (-1, "equal") is not used.
    expect(verifyClaim({ kind: 'eval-band', band: 'equal', move: 'Nge2' }, qctx)).toMatch(/is not equal/)
  })

  it('band thresholds (D45): equal |cp| < 30; slightly 30..79; clearly 80..199; big >= 200 or mate', () => {
    expect(EVAL_BAND_RULES).toEqual({ equalBelow: 30, slightlyFrom: 30, clearlyFrom: 80, bigFrom: 200 })
    const q = bc4Packet()
    const alt = findAlternative(q, 'Nge2')!
    const qctx: VerifyContext = { ...ctx, packet: q }
    const band = (cp: number | { mate: number }, claim: Omit<Extract<Claim, { kind: 'eval-band' }>, 'kind' | 'move'>) => {
      alt.eval = typeof cp === 'number' ? { cp } : cp
      return verifyClaim({ kind: 'eval-band', move: 'Nge2', ...claim }, qctx)
    }
    expect(band(29, { band: 'equal' })).toBeNull()
    expect(band(30, { band: 'equal' })).not.toBeNull()
    expect(band(30, { band: 'slightly-better', side: 'white' })).toBeNull()
    expect(band(-79, { band: 'slightly-better', side: 'black' })).toBeNull()
    expect(band(80, { band: 'slightly-better', side: 'white' })).not.toBeNull()
    expect(band(199, { band: 'clearly-better', side: 'white' })).toBeNull()
    expect(band(200, { band: 'big-advantage', side: 'white' })).toBeNull()
    expect(band({ mate: -3 }, { band: 'big-advantage', side: 'black' })).toBeNull()
    expect(band({ mate: -3 }, { band: 'big-advantage', side: 'white' })).not.toBeNull()
    expect(band(10, { band: 'equal', side: 'white' })).toMatch(/takes no side/)
  })

  it('real: 3.Bc4 (+1), 3.g3 (-1) and 3.Nge2 (+14) are all "equal"; "clearly better" for White is rejected', () => {
    for (const move of ['Bc4', 'g3', 'Nge2']) expect(verifyClaim({ kind: 'eval-band', band: 'equal', move }, ctx)).toBeNull()
    expect(verifyClaim({ kind: 'eval-band', band: 'clearly-better', side: 'white' }, ctx)).toMatch(/not "clearly-better"/)
  })
})

// ---- binding details ------------------------------------------------------------------------

describe('binding rule details', () => {
  it('passive voice binds the agent as subject: "f7 is attacked by the bishop on c4" passes, "by the knight" fails', () => {
    const claim: Claim = { kind: 'attacks', piece: 'b', from: 'c4', target: 'f7' }
    expect(ok(bc4With({ why: [S('The pawn on f7 is attacked by the bishop on c4.', { ...claim, targetPiece: 'p' })] })).ok).toBe(true)
    const wrong = bc4With({ why: [S('f7 is attacked by the knight on c4.', claim)] })
    expect(errorsOf(wrong)).toMatch(/"attacked" \(subject knight c4, target f7\) does not match/)
  })

  it('a claim the text does not talk about is rejected (no padding with unrelated true claims)', () => {
    const n = bc4With({ why: [S('Bc4 aims at f7.', BC4_WHY.claims[0], { kind: 'controls-square', side: 'white', square: 'd5' })] })
    expect(errorsOf(n)).toContain('controls-square: the text names none of its arguments')
  })

  it('a SAN move counts as named by a piece/square claim only if it was played on the way to that position', () => {
    const n = bc4With({ why: [S('Nf3 aims at f7.', BC4_WHY.claims[0])] })
    expect(errorsOf(n)).toContain('"Nf3" is named in the text but is not an argument')
  })
})

// ---- review of attempt 1: fail-closed binding (each a bad note rejected and a nearby good note passing) ----

describe('fail-closed binding (review of attempt 1)', () => {
  const ATT_F7: Claim = { kind: 'attacks', piece: 'b', from: 'c4', target: 'f7' }
  const ONLY_K: Claim = { kind: 'only-defender', piece: 'k', from: 'e8', target: 'f7' }
  const DEF_K: Claim = { kind: 'defends', piece: 'k', from: 'e8', target: 'f7' }
  const CTRL_D5: Claim = { kind: 'controls-square', side: 'white', square: 'd5', piece: 'b', from: 'c4' }
  const why = (...s: Sentence[]) => bc4With({ why: s })
  const g3 = (...s: Sentence[]) => bc4With({ ifDeviates: [{ move: 'g3', sentences: s }] })
  const main: VerifyContext = { packet: bc4Packet(), section: mainSection(bc4Packet()), ideas }

  it('the true facts these tests lean on hold on the 3.Bc4 board', () => {
    for (const c of [ATT_F7, ONLY_K, DEF_K, CTRL_D5, { kind: 'defends', piece: 'n', from: 'c6', target: 'e5', targetPiece: 'p' } as Claim]) {
      expect(verifyClaim(c, main)).toBeNull()
    }
  })

  it('a coach-voice sentence in the owner\'s style passes', () => {
    expect(ok(why(S('Bc4 aims at f7, which only the king guards, so Black has to be careful.', ATT_F7, ONLY_K)))).toEqual({ ok: true, errors: [] })
  })

  it('finding 1: a negated relational clause is rejected even though its positive claim is true', () => {
    expect(ok(why(S('The bishop on c4 attacks f7.', ATT_F7))).ok).toBe(true)
    for (const t of ['The bishop on c4 does not attack f7.', "Bc4 doesn't aim at f7.", 'Bc4 never aims at f7.']) {
      expect(errorsOf(why(S(t, ATT_F7)))).toMatch(/negation/)
    }
  })

  it('finding 2: pronoun subjects, "f6-square", capital "F6" and compound subjects fail closed', () => {
    expect(errorsOf(why(S('It attacks f7.', ATT_F7)))).toMatch(/pronoun "it"[\s\S]*"attacks" has no named subject/)
    expect(errorsOf(why(S('Bc4 aims at the f6-square.', ATT_F7)))).toContain('"f6" is named in the text but is not an argument')
    expect(ok(why(S('Bc4 aims at the f7-square.', ATT_F7))).ok).toBe(true)
    expect(errorsOf(why(S('Bc4 aims at F6.', ATT_F7)))).toMatch(/unreadable text "6"/)
    // Compound subject: the king is an argument (only-defender) but does not attack f7.
    expect(errorsOf(why(S('The king and the bishop on c4 attack f7.', ATT_F7, ONLY_K)))).toMatch(/"attack" \(subject king, target f7\) does not match/)
    expect(ok(why(S('The bishop on c4 attacks f7, which only the king guards.', ATT_F7, ONLY_K))).ok).toBe(true)
    // Conjunct target: e5 is an argument (the c6 knight defends it) but the c4 bishop does not hit it.
    const DEF_E5: Claim = { kind: 'defends', piece: 'n', from: 'c6', target: 'e5', targetPiece: 'p' }
    expect(errorsOf(why(S('Bc4 aims at f7 and e5.', ATT_F7, DEF_E5)))).toMatch(/"aims" \(subject Bc4, target e5\) does not match/)
  })

  it('finding 3: pinned piece and piece behind cannot be swapped', () => {
    const pin = G3_PIN.claims[0]
    expect(ok(g3(S('Later Bg5 pins the knight on f6 to the queen.', pin))).ok).toBe(true)
    expect(ok(g3(S('Later the knight on f6 is pinned to the queen by Bg5.', pin))).ok).toBe(true)
    expect(errorsOf(g3(S('Later Bg5 pins the queen to the knight on f6.', pin)))).toMatch(/"pins" \(subject Bg5, target queen knight f6\) does not match any pins claim/)
    // A passive pin with no named pinner has no subject.
    expect(errorsOf(g3(S('Later the knight on f6 is pinned to the queen.', pin)))).toMatch(/"pinned" has no named subject/)
  })

  it('finding 4: "only" / "the only defender" needs an only-defender claim', () => {
    expect(errorsOf(why(S('The king is the only defender of f7.', DEF_K)))).toContain('"only" with "defender" needs an only-defender claim')
    expect(errorsOf(why(S('Only the king guards f7.', DEF_K)))).toContain('"only" with "guards" needs an only-defender claim')
    expect(ok(why(S('The king is the only defender of f7.', ONLY_K))).ok).toBe(true)
    expect(ok(why(S('The king guards f7.', DEF_K))).ok).toBe(true)
    expect(errorsOf(why(S('Bc4 is the only bishop move.', { kind: 'develops', piece: 'b', square: 'c4', san: 'Bc4' })))).toMatch(/"only"/)
  })

  it('finding 5: piece-on-square pairs must be a claim piece on that square; wider vocabulary binds or fails', () => {
    // Piece and square both claim arguments, but not as a pair.
    expect(errorsOf(why(S('The bishop on d5 covers c4.', CTRL_D5)))).toContain('the text names a bishop on d5, but no claim of this sentence has that piece there')
    expect(ok(why(S('Your bishop on c4 covers d5.', CTRL_D5))).ok).toBe(true)
    // A target pair needs targetPiece, and the right one.
    expect(errorsOf(why(S('Bc4 aims at the pawn on f7.', ATT_F7)))).toContain('the text names a pawn on f7, but no claim')
    expect(ok(why(S('Bc4 aims at the pawn on f7.', { ...ATT_F7, targetPiece: 'p' } as Claim))).ok).toBe(true)
    expect(errorsOf(why(S('Bc4 aims at the knight on f7.', { ...ATT_F7, targetPiece: 'p' } as Claim, { kind: 'defends', piece: 'n', from: 'c6', target: 'e5', targetPiece: 'p' })))).toContain(
      'the text names a knight on f7',
    )
    // Wrong colour for the qualified piece.
    expect(errorsOf(why(S("Black's bishop on c4 aims at f7.", ATT_F7)))).toContain('the text names a black bishop on c4')
    // New verbs need their own claim kind.
    expect(errorsOf(why(S('Bc4 takes on f7.', ATT_F7)))).toContain('relational word "takes" has no can-capture claim')
    expect(errorsOf(why(S('The bishop on c4 protects f7.', ATT_F7)))).toContain('relational word "protects" has no defends/only-defender claim')
    expect(errorsOf(why(S('Your bishop on c4 also covers d6.', CTRL_D5)))).toContain('"d6" is named in the text but is not an argument')
    expect(errorsOf(why(S('The pawn on f7 hangs.', { ...ATT_F7, targetPiece: 'p' } as Claim)))).toContain('"hangs" has no claim kind')
    // Two things in a clause with no bindable verb.
    expect(errorsOf(why(S('The bishop on c4 is strong against f7.', ATT_F7)))).toMatch(/names 2 things in one clause without a verb/)
  })

  it('finding 6: side words bind to the claim side', () => {
    expect(ok(why(S('White controls d5.', { kind: 'controls-square', side: 'white', square: 'd5' }))).ok).toBe(true)
    expect(ok(why(S('You control d5.', { kind: 'controls-square', side: 'white', square: 'd5' }))).ok).toBe(true)
    expect(errorsOf(why(S('Black controls d5.', { kind: 'controls-square', side: 'white', square: 'd5' })))).toMatch(/"controls" \(subject black, target d5\) does not match/)
    expect(errorsOf(why(S('Your opponent controls d5.', { kind: 'controls-square', side: 'white', square: 'd5' })))).toMatch(/does not match any controls-square claim/)
    expect(errorsOf(why(S('After Bc4 the game stays equal for Black.', { kind: 'eval-band', band: 'equal' })))).toContain('side word "black" (black) is not the side of any claim')
  })

  it('finding 6: "wins" binds the side of the material claim (1.e4 d5 2.exd5, gain held to the end of the section line)', () => {
    // Synthetic section on a real position: the material count is chess.js arithmetic on that line.
    const c = new Chess()
    for (const m of ['e4', 'd5']) c.move(m)
    const before = c.fen()
    c.move('exd5')
    const section: Section = { kind: 'consequence', move: 'exd5', line: ['exd5'], fens: [before, c.fen()] }
    const ctx: VerifyContext = { ...main, section }
    const gain: Claim = { kind: 'material-after-line', move: 'exd5', line: ['exd5'], delta: 1 }
    const run = (text: string, claim: Claim = gain) => validateSentence(S(text, claim), 's', ctx)
    expect(run('exd5 wins a pawn.')).toEqual([])
    expect(run('White wins a pawn with exd5.')).toEqual([])
    expect(run('You win a pawn with exd5.')).toEqual([])
    expect(run("exd5 wins Black's pawn.")).toEqual([])
    expect(run('Black wins a pawn with exd5.').join('\n')).toMatch(/"wins" \(subject black exd5, target pawn\) does not match/)
    expect(run('Your opponent wins a pawn with exd5.').join('\n')).toMatch(/does not match any material-after-line claim/)
    expect(run('exd5 wins a pawn for Black.').join('\n')).toMatch(/"wins" .* does not match/)
    expect(run("exd5 wins White's pawn.").join('\n')).toMatch(/does not match|no claim of this sentence has that piece/)
    expect(run('exd5 wins a knight.').join('\n')).toMatch(/does not match/)
    expect(run('exd5 loses a pawn.').join('\n')).toMatch(/does not match/)
  })

  it('consequences: a move claim in an entry must be the move its line plays there; eval/frequency claims must be about the entry move', () => {
    expect(ok(g3(S('Bg2 develops the bishop.', { kind: 'develops', piece: 'b', square: 'g2', san: 'Bg2', at: 2 }))).ok).toBe(true)
    expect(errorsOf(g3(S('Bc4 develops the bishop.', { kind: 'develops', piece: 'b', square: 'c4', san: 'Bc4' })))).toContain(
      'a move claim must be about the move its recorded line plays there (g3), not Bc4',
    )
    expect(errorsOf(g3(S('After Nge2 the game stays equal.', { kind: 'eval-band', band: 'equal', move: 'Nge2' })))).toContain('in the g3 entry it must be about g3, not Nge2')
    expect(errorsOf(g3(S('Bc4 is the most popular move here.', BC4_POPULAR.claims[0])))).toContain('in the g3 entry it must be about g3, not Bc4')
  })

  it('review of attempt 2: unlisted words that reverse or replace a true claim are rejected (closed vocabulary)', () => {
    const ATT_P: Claim = { ...ATT_F7, targetPiece: 'p' } as Claim
    for (const [t, c, w] of [
      ['Bc4 stops attacking f7.', ATT_F7, 'stops'],
      ['Bc4 ceases to attack f7.', ATT_F7, 'ceases'],
      ['Bc4 doesnt attack f7.', ATT_F7, 'doesnt'],
      ['White gives up the bishop on c4.', ATT_F7, 'gives'],
      ['White eats the pawn on f7.', ATT_P, 'eats'],
      ['Bc4 aims at f7; White is a pawn up.', ATT_P, 'up'],
      ['Bc4 aims at f7, and Black collapses.', ATT_F7, 'collapses'],
      ['Bc4 zorbs f7.', ATT_F7, 'zorbs'],
    ] as const) {
      const n = why(S(t, c))
      expect(ok(n).ok).toBe(false)
      expect(errorsOf(n)).toContain(`word "${w}" is not in the closed vocabulary`)
    }
    // The conjunct "and Black" is not a copied target of "aims".
    expect(errorsOf(why(S('Bc4 aims at f7, and Black collapses.', ATT_F7)))).not.toMatch(/target black/)
    // Claim words need their own claim: "rare" with a most-popular claim, "equal" with no eval-band claim.
    expect(errorsOf(why(S('Bc4 is rare here.', BC4_POPULAR.claims[0])))).toContain('word "rare" is allowed only with a frequency-band claim with band rare')
    expect(errorsOf(why(S('Bc4 aims at f7 and the game stays equal.', ATT_F7)))).toContain('word "equal" is allowed only with an eval-band claim with band equal')
  })

  it('idea sentences: a file, a piece pair or a square outside the idea parameters fails', () => {
    expect(errorsOf(bc4With({ idea: [S('Bc4 is one of your quiet set-ups on the f-file.', { kind: 'idea', ideaId: 'vienna-quiet-bc4-g3' })] }))).toContain(
      '"f-file" is outside the parameters of the sentence\'s idea',
    )
    expect(errorsOf(bc4With({ idea: [S('Bc4 is one of your quiet set-ups, with the bishop on g3.', { kind: 'idea', ideaId: 'vienna-quiet-bc4-g3' })] }))).toContain(
      'the text names a bishop on g3, but no claim',
    )
    expect(errorsOf(bc4With({ idea: [S('Bc4 is one of Black\'s quiet set-ups.', { kind: 'idea', ideaId: 'vienna-quiet-bc4-g3' })] }))).toContain(
      'side word "black" (black) is not the side of any claim',
    )
  })
})
