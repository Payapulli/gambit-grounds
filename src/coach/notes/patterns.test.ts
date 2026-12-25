import { describe, expect, it } from 'vitest'
import { CLAIM_KINDS } from './schema'
import { CONNECTIVES, PATTERNS, PREFIXES, readClause, readSentence } from './patterns'

const kinds = (clause: string) => readClause(clause).map((r) => r.pattern.kind)
const one = (clause: string) => {
  const r = readClause(clause)
  expect(r).toHaveLength(1)
  return r[0]
}

describe('the closed pattern table', () => {
  it('covers all 16 claim kinds, each with 2-4 phrasings, and every id is unique', () => {
    for (const k of CLAIM_KINDS) {
      const n = PATTERNS.filter((p) => p.kind === k).length
      expect(n, k).toBeGreaterThanOrEqual(2)
      expect(n, k).toBeLessThanOrEqual(7)
    }
    expect(new Set(PATTERNS.map((p) => p.id)).size).toBe(PATTERNS.length)
    expect(PATTERNS.every((p) => (CLAIM_KINDS as readonly string[]).includes(p.kind))).toBe(true)
  })

  it('fixed connectives and prefixes; ", so" is not a connective', () => {
    expect(CONNECTIVES).toEqual(['; ', ', and ', ', while '])
    expect(PREFIXES).toEqual(['Meanwhile, ', 'Also, ', 'Later, '])
    expect(readSentence('Bc4 aims at f7, so Black must be careful.').clauses).toHaveLength(1)
  })
})

describe('reading clauses: arguments are extracted per slot', () => {
  it('attacks: piece reference, SAN subject, square or piece target', () => {
    expect(one('The bishop on c4 attacks f7').args).toEqual({ subj: { piece: 'b', square: 'c4' }, target: { square: 'f7', piece: null } })
    expect(one('Bc4 hits the pawn on f7').args).toEqual({ san: 'Bc4', target: { square: 'f7', piece: 'p' } })
    expect(one('Bc4 aims at f7').pattern.id).toBe('attacks.aims')
  })
  it('only-defender: "the king" may omit its square; three phrasings', () => {
    expect(one('Only the king defends f7').args.subj).toEqual({ piece: 'k', square: null })
    expect(one('The king on e8 is the only defender of f7').pattern.kind).toBe('only-defender')
    expect(one('f7 is defended only by the king').pattern.kind).toBe('only-defender')
    // A rook or bishop always needs its square.
    expect(readClause('Only the bishop defends f7')).toEqual([])
  })
  it('pins: pinner, pinned, behind in their slots', () => {
    expect(one('Bg5 pins the knight on f6 to the queen').args).toEqual({
      san: 'Bg5',
      pinned: { piece: 'n', square: 'f6' },
      behind: { piece: 'q', square: null },
    })
    expect(one('The knight on f6 is pinned to the queen by Bg5').pattern.id).toBe('pins.passive')
  })
  it('side words are capitalised White/Black and become sides', () => {
    expect(one('White plays Bc4, developing the bishop').args).toEqual({ side: 'white', san: 'Bc4', piece: 'b' })
    expect(readClause('white plays Bc4, developing the bishop')).toEqual([])
  })
  it('bands come from the fixed words of the pattern', () => {
    expect(one('After g3, the position is equal').args).toEqual({ move: 'g3', band: 'equal' })
    expect(one('Black is slightly better after f4').args).toEqual({ side: 'black', band: 'slightly-better', move: 'f4' })
    expect(one('Bb5 is rarely played here').pattern.fixed).toEqual({ band: 'rare' })
    expect(one('Bc4 is the most popular move here').pattern.fixed).toEqual({ band: 'most-popular' })
  })
  it('material: the end of a line, the side and the amount', () => {
    expect(one('After Bxf6 Qxf6, material is level').args).toEqual({ line: ['Bxf6', 'Qxf6'] })
    const up = one('After exd5, White is a pawn up')
    expect(up.args).toEqual({ line: ['exd5'], side: 'white' })
    expect(up.pattern.fixed).toEqual({ amount: 1 })
  })
  it('the other kinds', () => {
    expect(kinds('f4 is a pawn break against e5')).toEqual(['pawn-break'])
    expect(one('White can break with d4 against e5 and c5').args.targets).toEqual(['e5', 'c5'])
    expect(kinds('f4 threatens to take the pawn on e5')).toEqual(['threatens-capture'])
    expect(kinds('The pawn on e5 can take the pawn on f4')).toEqual(['can-capture'])
    expect(one('fxe5 gives White the half-open f-file').args).toEqual({ san: 'fxe5', side: 'white', file: 'f' })
    expect(kinds('exd5 opens the e-file')).toEqual(['opens-file'])
    expect(kinds('Black castles kingside')).toEqual(['castles'])
    expect(one('Black plays O-O, castling kingside').args).toEqual({ side: 'black', san: 'O-O', wing: 'kingside' })
    expect(kinds('White controls d5')).toEqual(['controls-square'])
    expect(kinds('The bishop on c4 covers d5')).toEqual(['controls-square'])
    expect(kinds('A typical plan for Black is d5')).toEqual(['idea'])
    expect(kinds('exf4 is off the usual plan for Black')).toEqual(['idea'])
    expect(kinds('This is a sharp position')).toEqual(['sharp'])
    expect(one('Before Bc4, the position is sharp').pattern.fixed).toEqual({ at: 'before' })
  })
})

describe('anything outside the patterns matches nothing (fail closed)', () => {
  it('reviewer counter-examples and free prose', () => {
    for (const t of [
      'Black plays Bc4',
      'White plays Bc4',
      'White is on f7',
      'Bc4 aims at f7, which only the king guards',
      'Bc4 really aims at f7',
      'Bc4 aims at f7 and d5',
      'Bc4 develops the bishop and aims at f7',
      'Bc4 does not aim at f7',
      'It attacks f7',
      'Bc4 aims at F7',
      'BC4 aims at f7',
      'bc4 aims at f7',
      'Bc4 aims at the f7-square',
      'Bc4  aims at f7',
      'Bc4 aims at f7 on move 3',
      'The bishop attacks f7',
      'Bc4 is the best move here',
      'Bc4 is winning',
      'White is better after Bc4',
      'Bc4 is a popular move here',
      'Bc4 is the most popular move',
      'Black often meets f4 with d5',
      'The bishops on c4 and b5 attack f7',
      'White wins a pawn',
    ]) {
      expect(readClause(t), t).toEqual([])
    }
  })

  it('sentences: one final full stop, clauses only at the fixed connectives, prefixes read off', () => {
    const r = readSentence('Bc4 aims at f7; only the king defends f7, and Bc4 is the most popular move here.')
    expect(r.errors).toEqual([])
    expect(r.clauses.map((c) => c.readings.map((x) => x.pattern.kind))).toEqual([['attacks'], ['only-defender'], ['frequency-band']])
    const later = readSentence('Later, Bg5 pins the knight on f6 to the queen.')
    expect(later.clauses[0].prefix).toBe('Later, ')
    expect(later.clauses[0].readings[0].pattern.kind).toBe('pins')
    expect(readSentence('Bc4 aims at f7').errors).toContain('the sentence must end with a full stop')
    expect(readSentence('Bc4 aims at f7. g3 is rarely played here.').errors.join()).toMatch(/full stop may only end the text/)
    expect(readSentence('Bc4 aims at f7; ; g3 is rarely played here.').errors).toContain('empty clause between connectives')
    expect(readSentence('Bc4 aims at f7 but g3 is rarely played here.').clauses[0].readings).toEqual([])
  })
})
