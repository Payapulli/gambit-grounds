import { describe, expect, it } from 'vitest'
import { entitiesOf, entityLabel, relationalKinds, relationalUses } from './binding'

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
    expect(relationalKinds('covers')).toBeNull()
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
