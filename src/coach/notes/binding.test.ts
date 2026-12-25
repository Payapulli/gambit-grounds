import { describe, expect, it } from 'vitest'
import { ALLOWED_WORDS, entitiesOf, entityLabel, lexicalErrors, licensedWords, relationalKinds, relationalUses, tokenize, verbKinds } from './binding'

const labels = (text: string) => entitiesOf(text).map(entityLabel)

describe('tokens: SAN moves, squares, files and piece names come out first', () => {
  it('piece moves, pawn moves, captures, castling, move numbers, files and pieces', () => {
    expect(labels('After 3.Bc4 and 3...Nf6, exd5 or O-O-O; the f-file, two knights and the Queen.')).toEqual([
      'Bc4', 'Nf6', 'exd5', 'O-O-O', 'f-file', 'knight', 'queen',
    ])
    expect(labels('Qh5+ hits f7 and e5.')).toEqual(['Qh5', 'f7', 'e5'])
    expect(entitiesOf('e4')).toEqual([{ type: 'square', square: 'e4' }])
    expect(entitiesOf('Be2')).toEqual([{ type: 'move', san: 'Be2' }])
  })
  it('words that only look like moves are not tokens', () => {
    expect(labels('Bishops behave; Be careful, a bad idea.')).toEqual(['bishop'])
  })
})

describe('relational words and their subject / target', () => {
  it('all inflections of the listed words are relational; others are not', () => {
    for (const w of ['attacks', 'attacking', 'guards', 'guarded', 'defends', 'pins', 'pinned', 'targets', 'wins', 'won', 'threatens', 'hits', 'eyes', 'eyeing']) {
      expect(relationalKinds(w)).not.toBeNull()
    }
    expect(relationalKinds('develops')).toBeNull()
    // Review of attempt 1: "covers" is now relational (controls-square); it was a fail-open gap.
    expect(relationalKinds('covers')).toEqual(['controls-square'])
  })

  it('active: subject before the verb, target after it', () => {
    const { uses } = relationalUses('The bishop on c4 attacks the pawn on f7.')
    expect(uses).toHaveLength(1)
    expect(uses[0].subject.map(entityLabel)).toEqual(['bishop', 'c4'])
    expect(uses[0].target.map(entityLabel)).toEqual(['pawn', 'f7'])
  })

  it('passive with "by": the agent is the subject', () => {
    const { uses } = relationalUses('The pawn on f7 is attacked by the bishop on c4.')
    expect(uses[0].passive).toBe(true)
    expect(uses[0].subject.map(entityLabel)).toEqual(['bishop', 'c4'])
    expect(uses[0].target.map(entityLabel)).toEqual(['pawn', 'f7'])
    const pinned = relationalUses('The knight on f6 is pinned.').uses[0]
    expect(pinned.subject).toEqual([])
    expect(pinned.target.map(entityLabel)).toEqual(['knight', 'f6'])
  })

  it('relative clause: "which only the king guards" takes the antecedent as target', () => {
    const { uses } = relationalUses('Bc4 aims at f7, which only the king guards.')
    expect(uses.map((u) => u.word)).toEqual(['aims', 'guards'])
    expect(uses[1].subject.map(entityLabel)).toEqual(['king'])
    expect(uses[1].target.map(entityLabel)).toEqual(['f7'])
  })

  it('relative clause: "which attacks f7" takes the antecedent as subject', () => {
    const { uses } = relationalUses('You play Bc4, which attacks f7.')
    expect(uses[0].subject.map(entityLabel)).toEqual(['Bc4'])
    expect(uses[0].target.map(entityLabel)).toEqual(['f7'])
  })

  it('"and" carries the subject of the previous clause', () => {
    const { uses } = relationalUses('Nf3 develops the knight and hits e5.')
    expect(uses[0].subject.map(entityLabel)).toEqual(['Nf3', 'knight'])
    expect(uses[0].target.map(entityLabel)).toEqual(['e5'])
  })

  it('two relational words in one clause are rejected as ambiguous', () => {
    expect(relationalUses('The bishop attacks f7 defends e5.').errors[0]).toMatch(/more than one relational word/)
  })
})

// ---- review of attempt 1: the reader fails closed ------------------------------------------

describe('fail closed: unreadable structure is an error, never a pass', () => {
  it('finding 1: negation is an error (no negated claim exists)', () => {
    for (const t of ['The knight does not attack f7.', "Bc4 doesn't hit f7.", 'Bc4 never aims at f7.', 'No piece guards f7.', 'f7 is attacked without a defender.']) {
      expect(lexicalErrors(t).join('\n')).toMatch(/negation/)
      expect(relationalUses(t).errors.join('\n')).toMatch(/negation/)
    }
    expect(lexicalErrors('The bishop on c4 attacks f7.')).toEqual([])
  })

  it('finding 2: pronouns, "f6-square", capital "F6" and compound subjects', () => {
    const it1 = relationalUses('It attacks f7.')
    expect(it1.errors.join('\n')).toMatch(/pronoun "it"/)
    expect(it1.uses[0].subject).toEqual([])
    expect(relationalUses('This hits f7.').errors.join('\n')).toMatch(/pronoun "this"/)
    // "f6-square" is the square f6 (it used to vanish).
    expect(labels('Bc4 aims at the f6-square.')).toEqual(['Bc4', 'f6'])
    expect(relationalUses('Bc4 aims at the f6-square.').uses[0].target.map(entityLabel)).toEqual(['f6'])
    // Capital / malformed squares and moves are unreadable.
    for (const t of ['Bc4 aims at F6.', 'BC4 aims at f7.', 'bc4 aims at f7.', 'Bc4 aims at f6x.', 'Bc4 aims at f7 on move 3.']) {
      expect(lexicalErrors(t).join('\n')).toMatch(/unreadable text/)
    }
    expect(lexicalErrors('Bc4 aims at the f-pawn.').join('\n')).toMatch(/unreadable text "f-pawn"/)
    // Compound subject: each conjunct gets its own use.
    const comp = relationalUses('The king and the bishop on c4 attack f7.')
    expect(comp.uses.map((u) => u.subject.map(entityLabel))).toEqual([['king'], ['bishop', 'c4']])
    expect(comp.uses.every((u) => u.target.map(entityLabel).join() === 'f7')).toBe(true)
    // Conjunct target: "hits f7 and e5" binds e5 to its own hits.
    const conj = relationalUses('Bc4 aims at f7 and e5.')
    expect(conj.uses.map((u) => u.target.map(entityLabel))).toEqual([['f7'], ['e5']])
    expect(conj.verbless).toEqual([])
    // Plural pieces and quantifiers in a relational clause.
    expect(relationalUses('Both bishops attack f7.').errors.join('\n')).toMatch(/"both"[\s\S]*plural "bishops"/)
  })

  it('finding 3: a pin binds pinner, PINNED (before "to") and BEHIND (after it) in order', () => {
    const a = relationalUses('Bg5 pins the knight on f6 to the queen.').uses[0]
    expect(a.subject.map(entityLabel)).toEqual(['Bg5'])
    expect(a.pinned.map(entityLabel)).toEqual(['knight', 'f6'])
    expect(a.behind.map(entityLabel)).toEqual(['queen'])
    const swapped = relationalUses('Bg5 pins the queen to the knight on f6.').uses[0]
    expect(swapped.pinned.map(entityLabel)).toEqual(['queen'])
    expect(swapped.behind.map(entityLabel)).toEqual(['knight', 'f6'])
    const passive = relationalUses('The knight on f6 is pinned against the queen by Bg5.').uses[0]
    expect(passive.subject.map(entityLabel)).toEqual(['Bg5'])
    expect(passive.pinned.map(entityLabel)).toEqual(['knight', 'f6'])
    expect(passive.behind.map(entityLabel)).toEqual(['queen'])
  })

  it('finding 4: "only" marks a defend word as only-defender; elsewhere it is an error', () => {
    expect(relationalUses('Bc4 aims at f7, which only the king guards.').uses[1].only).toBe(true)
    const noun = relationalUses('The king is the only defender of f7.')
    expect(noun.uses[0].only).toBe(true)
    expect(noun.uses[0].kinds).toEqual(['defends', 'only-defender'])
    expect(noun.uses[0].subject.map(entityLabel)).toEqual(['king'])
    expect(noun.uses[0].target.map(entityLabel)).toEqual(['f7'])
    expect(relationalUses('The king guards f7.').uses[0].only).toBe(false)
    expect(relationalUses('Bc4 is the only good move.').errors.join('\n')).toMatch(/"only"/)
    expect(relationalUses('Only Bc4 aims at f7.').errors.join('\n')).toMatch(/"only"/)
  })

  it('finding 5: piece-on-square pairs and the wider vocabulary', () => {
    const pieces = tokenize('The knight on c3, the e5 pawn, your bishop and Black\'s e5 pawn.').flatMap((i) =>
      i.kind === 'entity' && i.entity.type === 'piece' ? [i.entity] : [],
    )
    expect(pieces).toEqual([
      { type: 'piece', piece: 'n', square: 'c3' },
      { type: 'piece', piece: 'p', square: 'e5' },
      { type: 'piece', piece: 'b', side: 'you' },
      { type: 'piece', piece: 'p', square: 'e5', side: 'black' },
    ])
    for (const [w, k] of [
      ['takes', 'can-capture'], ['captures', 'can-capture'], ['protects', 'defends'], ['covers', 'controls-square'],
      ['controls', 'controls-square'], ['guards', 'defends'], ['targets', 'attacks'], ['hits', 'attacks'], ['eyes', 'attacks'],
      ['threatens', 'threatens-capture'], ['wins', 'material-after-line'], ['loses', 'material-after-line'], ['opens', 'opens-file'], ['breaks', 'pawn-break'],
    ] as const) {
      expect(relationalKinds(w)).toContain(k)
    }
    expect(verbKinds('develops')).toEqual(['develops'])
    expect(verbKinds('castles')).toEqual(['castles'])
    // Tactical words without a claim kind fail closed.
    for (const t of ['The pawn on f7 hangs.', 'The pawn on f7 is hanging.', 'Nd5 forks the king and the rook.', 'Bxf6 trades the bishop.', 'Bc4 puts pressure on f7.', 'Bc4 x-rays f7.', 'Bc4 sacrifices on f7.']) {
      expect(lexicalErrors(t).join('\n')).toMatch(/has no claim kind/)
    }
    // "threatens to take": one verb, not two.
    const thr = relationalUses('f4 threatens to take the pawn on e5.')
    expect(thr.errors).toEqual([])
    expect(thr.uses.map((u) => u.word)).toEqual(['threatens'])
    // "with" after an active verb is the instrument: it joins the subject.
    const take = relationalUses('Black can take on f4 with the e5 pawn.').uses[0]
    expect(take.subject.map(entityLabel)).toEqual(['black', 'e5', 'pawn'])
    expect(take.target.map(entityLabel)).toEqual(['f4'])
  })

  it('finding 6: side words are read as sides (bare) or as qualifiers of a piece', () => {
    const r = relationalUses('White wins a pawn.')
    expect(r.uses[0].subject).toEqual([{ type: 'side', side: 'white' }])
    expect(r.uses[0].polarity).toBe('gain')
    expect(r.sides).toEqual([{ type: 'side', side: 'white' }])
    expect(relationalUses('Your opponent loses a pawn.').uses[0].subject.map(entityLabel)).toEqual(['you', 'opponent'])
    expect(relationalUses('Your bishop on c4 covers d5.').sides).toEqual([])
  })
})

// ---- review of attempt 2: closed vocabulary ------------------------------------------------

describe('closed vocabulary: every word is allowlisted or licensed by a claim', () => {
  it('an arbitrary unknown word is rejected, naming the word', () => {
    expect(lexicalErrors('Bc4 zorbs f7.')).toEqual([expect.stringMatching(/word "zorbs" is not in the closed vocabulary/)])
  })

  it('unlisted modifiers that reverse a bindable verb are rejected', () => {
    for (const [t, w] of [
      ['Bc4 stops attacking f7.', 'stops'],
      ['Bc4 ceases to attack f7.', 'ceases'],
      ['Bc4 doesnt attack f7.', 'doesnt'],
      ['White gives up the bishop on c4.', 'gives'],
      ['White eats the pawn on f7.', 'eats'],
      ['Bc4 aims at f7; White is a pawn up.', 'up'],
      ['Bc4 aims at f7, and Black collapses.', 'collapses'],
    ] as const) {
      expect(relationalUses(t).errors.join('\n')).toContain(`word "${w}" is not in the closed vocabulary`)
    }
  })

  it('a bare side word is never the target of a conjunct copy', () => {
    const r = relationalUses('Bc4 aims at f7, and Black.')
    expect(r.uses.map((u) => u.target.map(entityLabel))).toEqual([['f7']])
  })

  it('a verbless clause cannot predicate a piece of a side ("White is a pawn")', () => {
    expect(relationalUses('White is a pawn.').errors.join('\n')).toMatch(/without a bindable verb names a side and a piece/)
  })

  it('claim words are allowed only with the claim that licenses them', () => {
    expect(lexicalErrors('Bb5 is rare here.').join('\n')).toContain('word "rare" is allowed only with a frequency-band claim with band rare')
    expect(lexicalErrors('Bb5 is rare here.', licensedWords([{ kind: 'frequency-band', move: 'Bb5', band: 'rare' }]))).toEqual([])
    expect(licensedWords([{ kind: 'frequency-band', move: 'Bb5', band: 'common' }]).has('rare')).toBe(false)
    expect(licensedWords([{ kind: 'eval-band', band: 'slightly-better', side: 'white' }]).has('equal')).toBe(false)
  })

  it('the allowlist holds no evaluation, frequency, plan or material word', () => {
    // ("winning" is a form of the bindable verb "win": allowed, but it must bind to a material-after-line gain.)
    for (const w of ['equal', 'better', 'rare', 'popular', 'often', 'plan', 'material', 'up', 'extra', 'strong', 'weak', 'good', 'bad', 'level', 'advantage']) {
      expect(ALLOWED_WORDS.has(w)).toBe(false)
    }
  })
})
