import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { packetHash } from './hash'
import { lintNote, WORD_LIMITS, type LintError } from './lint'
import type { Packet } from './packet'
import type { PacketsFile } from './packetsFile'
import type { NoteRecord } from './schema'

const stored = JSON.parse(readFileSync(fileURLToPath(new URL('../../../data/coach/packets/vienna.json', import.meta.url)), 'utf8')) as PacketsFile

function packetFor(line: string[], move: string): Packet {
  const p = stored.packets.find((s) => s.packet.move.san === move && s.packet.move.line.join(' ') === line.join(' '))
  if (!p) throw new Error(`no stored packet for ${line.join(' ')} ${move}`)
  return p.packet
}

/** Real packet: 1.e4 e5 2.Nc3 Nc6, move 3.Bc4 (White to move). */
const P = packetFor(['e4', 'e5', 'Nc3', 'Nc6'], 'Bc4')

function goodNote(): NoteRecord {
  return {
    schemaVersion: 1,
    positionKey: P.positionKey,
    move: 'Bc4',
    lineIdea: "Your bishop on c4 eyes f7, and your knight on c3 supports e4. The engine's first choice for Black is 3...Nf6, hitting the e4 pawn.",
    why: 'Bc4 develops a piece and aims at f7, which only the king guards.',
    watchFor: 'After 3...Nf6 4.Nf3, Black can play Nxe4.',
    ifDeviates: [{ move: 'f4', text: 'After 3.f4 exf4 4.d4, Black answers with Qh4+ and your king on e1 walks to e2.' }],
    commonMistakes: [{ move: 'Nge2', text: '3.Nge2 blocks your bishop on f1, so it develops more slowly.' }],
    sourceIds: [],
    generator: { model: 'test', date: '2026-12-25' },
    packetHash: packetHash(P),
    contentHash: 'b'.repeat(64),
    status: 'draft',
  }
}

function withText(section: 'lineIdea' | 'why' | 'watchFor', text: string): NoteRecord {
  return { ...goodNote(), [section]: text }
}
function withEntry(list: 'ifDeviates' | 'commonMistakes', move: string, text: string): NoteRecord {
  return { ...goodNote(), [list]: [{ move, text }] }
}
const msgs = (errs: LintError[]) => errs.map((e) => `${e.section}: ${e.message}`)

function expectRejected(errs: LintError[], section: string, re: RegExp): void {
  expect(
    errs.some((e) => e.section === section && re.test(e.message)),
    `expected ${section} ~ ${re}; got ${JSON.stringify(msgs(errs))}`,
  ).toBe(true)
}

describe('fixture packet (1.e4 e5 2.Nc3 Nc6 3.Bc4) matches chess.js', () => {
  it('the FENs in the packet are what chess.js produces', () => {
    const c = new Chess()
    for (const m of ['e4', 'e5', 'Nc3', 'Nc6']) c.move(m)
    expect(P.move.fenBefore).toBe(c.fen())
    c.move('Bc4')
    expect(P.move.fenAfter).toBe(c.fen())
    expect(c.get('c4')).toEqual({ type: 'b', color: 'w' })
    expect(c.turn()).toBe('b')
  })
  it('has sub-entries for g3, Nf3, f4 and Nge2, and explorer moves without one', () => {
    expect(P.alternatives.map((a) => a.san).sort()).toEqual(['Nf3', 'Nge2', 'f4', 'g3'])
    expect(P.alternatives.find((a) => a.san === 'f4')!.line.slice(0, 5)).toEqual(['f4', 'exf4', 'd4', 'Qh4+', 'Ke2'])
    const noSearch = P.explorer.moves.filter((m) => m.san !== 'Bc4' && !P.alternatives.some((a) => a.san === m.san)).map((m) => m.san)
    expect(noSearch).toEqual(expect.arrayContaining(['Bb5', 'd3']))
  })
})

describe('good notes pass', () => {
  it('the coach-voice note passes with no errors', () => {
    expect(msgs(lintNote(goodNote(), P))).toEqual([])
  })

  const goodTexts: Array<[string, 'lineIdea' | 'why' | 'watchFor', string]> = [
    ['SQUARE PIECE with colour', 'why', "White's c4 bishop eyes f7."],
    ['the white bishop on c4', 'why', 'The white bishop on c4 eyes f7.'],
    ["opponent's piece", 'why', "Your opponent's knight on c6 guards e5."],
    ['plural pieces with a list', 'why', 'Your knights on c3 and g1 are both still useful.'],
    ['a piece only on the board before the move', 'why', 'The bishop on f1 comes out to c4.'],
    ['possessive move attribution', 'lineIdea', "Black's 3...Nf6 is the engine's first choice."],
    ['you = the side of the note move', 'why', 'You play Bc4 to develop.'],
    ['White plays a bare pawn move (a move by the verb rule)', 'why', 'White plays f4 in other games.'],
    ['bare pawn token alone is a square', 'watchFor', 'Keep an eye on f4 and d5.'],
    ['pawn break is not a piece mention', 'watchFor', 'Watch for the d4 pawn break later.'],
    ['castling from the engine line', 'watchFor', 'White plays O-O-O in one engine line.'],
    ['move number with a space', 'watchFor', 'After 3... Nf6 4. Nf3, watch e4.'],
    ['ellipsis without number', 'watchFor', 'Expect ...Nf6 next.'],
    // Engine line after 3.Bc4: ...Nf6 Nf3 Nxe4 Nxe4 d5 Bd3 dxe4 Bxe4 Bd6 d4 exd4 Bxc6+.
    ['check suffix stated correctly', 'watchFor', 'White can play Bxc6+ in one engine line.'],
  ]
  for (const [name, section, text] of goodTexts) {
    it(name, () => {
      expect(msgs(lintNote(withText(section, text), P))).toEqual([])
    })
  }

  it('a sourceId attached to the packet passes', () => {
    expect(P.internal.sources.map((s) => s.ownerId)).toContain('vienna-quiet-bc4-g3')
    expect(msgs(lintNote({ ...goodNote(), sourceIds: ['vienna-quiet-bc4-g3'] }, P))).toEqual([])
  })

  it('bare pawn tokens: a square unless after a move number, an attached ellipsis or a play verb', () => {
    // h6 is not a move anywhere in the main lines: as a square it passes, as a move it is rejected.
    expect(msgs(lintNote(withText('watchFor', 'Black may push towards h6 later.'), P))).toEqual([])
    expectRejected(lintNote(withText('watchFor', 'Black plays h6.'), P), 'watchFor', /"h6" is not a legal move/)
    expectRejected(lintNote(withText('watchFor', 'Then 3...h6 comes.'), P), 'watchFor', /"h6" is not a legal move/)
    expectRejected(lintNote(withText('watchFor', 'Expect ...h6 soon.'), P), 'watchFor', /"h6" is not a legal move/)
    expectRejected(lintNote(withText('watchFor', 'Black answers with h6.'), P), 'watchFor', /"h6" is not a legal move/)
  })

  it('an entry may name pieces along its own stored line', () => {
    // After 3.f4 exf4 4.d4 Qh4+ 5.Ke2 the white king stands on e2.
    expect(msgs(lintNote(withEntry('ifDeviates', 'f4', 'In the 3.f4 line your king on e2 is exposed after 5.Ke2.'), P))).toEqual([])
  })
})

describe('bad notes are rejected', () => {
  it('nonexistent squares', () => {
    expectRejected(lintNote(withText('why', 'Bc4 aims at i9.'), P), 'why', /square that does not exist \(i9\)/)
    expectRejected(lintNote(withText('why', 'The pawn on e0 is weak.'), P), 'why', /does not exist \(e0\)/)
    expectRejected(lintNote(withText('watchFor', 'Watch h10.'), P), 'watchFor', /does not exist \(h10\)/)
    expectRejected(lintNote(withText('why', 'Then Bi9 follows.'), P), 'why', /does not exist \(i9\)/)
  })

  it('wrong piece on a square ("the knight on c4" when it is a bishop)', () => {
    expectRejected(lintNote(withText('why', 'The knight on c4 eyes f7.'), P), 'why', /no knight on c4/)
    expectRejected(lintNote(withText('why', 'Your c4 knight eyes f7.'), P), 'why', /no knight on c4/)
    expectRejected(lintNote(withText('why', 'Your knights on c3 and f3 are active.'), P), 'why', /no knight on f3/)
    expectRejected(lintNote(withText('watchFor', 'The d4 pawn matters.'), P), 'watchFor', /no pawn on d4/)
  })

  it('wrong colour on a square', () => {
    expectRejected(lintNote(withText('why', "Black's bishop on c4 eyes f7."), P), 'why', /bishop on c4 is White's, not Black's/)
    expectRejected(lintNote(withText('why', 'Your knight on c6 is strong.'), P), 'why', /knight on c6 is Black's, not White's/)
    expectRejected(lintNote(withText('why', 'The black c4 bishop eyes f7.'), P), 'why', /is White's, not Black's/)
  })

  it('a side named as if it were a piece on a square ("White is on f7")', () => {
    expectRejected(lintNote(withText('why', 'White is on f7.'), P), 'why', /names a side, not a piece/)
    expectRejected(lintNote(withText('why', 'Black on e5 holds.'), P), 'why', /names a side, not a piece/)
  })

  it('illegal or unknown SAN', () => {
    expectRejected(lintNote(withText('why', 'Bc4 prepares Qxf7.'), P), 'why', /"Qxf7" is not a legal move/)
    expectRejected(lintNote(withText('why', 'Then Ke3 follows.'), P), 'why', /"Ke3" is not a legal move/)
    expectRejected(lintNote(withText('why', 'Later e8=Q wins.'), P), 'why', /"e8=Q" is not a legal move/)
    // Ne2 is ambiguous here; chess.js writes Nge2.
    expectRejected(lintNote(withEntry('commonMistakes', 'Nge2', 'Ne2 blocks your bishop on f1.'), P), 'commonMistakes[0]', /"Ne2" is not a legal move/)
    // A move of the f4 line is not available in the main sections.
    expectRejected(lintNote(withText('watchFor', 'Black answers with Qh4+.'), P), 'watchFor', /"Qh4\+" is not a legal move/)
  })

  it('"Black plays Bc4" when White is to move, and other wrong sides', () => {
    expectRejected(lintNote(withText('why', 'Black plays Bc4.'), P), 'why', /Bc4 is White's move there, not Black's/)
    expectRejected(lintNote(withText('why', 'You play Nf6 next.'), P), 'why', /Nf6 is Black's move there, not White's/)
    expectRejected(lintNote(withText('why', 'Your opponent plays Bc4.'), P), 'why', /Bc4 is White's move there, not Black's/)
    expectRejected(lintNote(withText('why', 'Black can then play f4.'), P), 'why', /f4 is White's move there, not Black's/)
    expectRejected(lintNote(withText('why', "White's Nf6 is natural."), P), 'why', /Nf6 is Black's move there, not White's/)
    expectRejected(lintNote(withText('watchFor', 'Black plays O-O-O in one engine line.'), P), 'watchFor', /O-O-O is White's move there, not Black's/)
    for (const t of ['Black wants to play Bc4.', 'Black is ready to play Bc4.', 'Black has to play Bc4.', 'Black would like to play Bc4.']) {
      expectRejected(lintNote(withText('why', t), P), 'why', /Bc4 is White's move there, not Black's/)
    }
    // The nearest subject before the verb counts.
    expect(msgs(lintNote(withText('why', 'Black wants White to play Bc4.'), P))).toEqual([])
    expectRejected(lintNote(withText('why', 'White wants Black to play Bc4.'), P), 'why', /not Black's/)
    expectRejected(lintNote(withEntry('ifDeviates', 'f4', 'After 3.f4 exf4 4.d4, White answers with Qh4+.'), P), 'ifDeviates[0]', /Qh4 is Black's move there, not White's/)
  })

  it('wrong move numbers, ellipses and check marks', () => {
    expectRejected(lintNote(withText('why', '4.Bc4 develops.'), P), 'why', /"4\.Bc4": wrong move number or side \(the packet has 3\.Bc4\)/)
    expectRejected(lintNote(withText('why', '3...Bc4 develops.'), P), 'why', /wrong move number or side/)
    expectRejected(lintNote(withText('why', 'Then ...Bc4 develops.'), P), 'why', /Bc4 is White's move, not Black's/)
    expectRejected(lintNote(withText('why', '3...f4 is possible.'), P), 'why', /"3\.\.\.f4": wrong move number or side/)
    expectRejected(lintNote(withText('why', 'Bc4+ develops.'), P), 'why', /Bc4 does not give check/)
    // 4.d4 is a move of the f4 line, not of the main lines.
    expectRejected(lintNote(withText('watchFor', 'Then 4.d4 comes.'), P), 'watchFor', /4\.d4/)
  })

  it('over-length sections', () => {
    const why36 = Array.from({ length: 36 }, (_, i) => (i === 0 ? 'Bc4' : 'develops')).join(' ')
    expectRejected(lintNote(withText('why', why36), P), 'why', /36 words, the limit is 35/)
    const ok35 = Array.from({ length: 35 }, () => 'calm').join(' ')
    expect(msgs(lintNote(withText('why', ok35), P))).toEqual([])
    expectRejected(lintNote(withText('lineIdea', Array(41).fill('plan').join(' ')), P), 'lineIdea', /41 words, the limit is 40/)
    expectRejected(lintNote(withText('watchFor', Array(26).fill('watch').join(' ')), P), 'watchFor', /26 words, the limit is 25/)
    expectRejected(lintNote(withEntry('ifDeviates', 'f4', Array(WORD_LIMITS.entry + 1).fill('sharp').join(' ')), P), 'ifDeviates[0]', /31 words, the limit is 30/)
  })

  it('unknown field (schema runs first)', () => {
    const errs = lintNote({ ...goodNote(), claims: [] }, P)
    expectRejected(errs, 'schema', /unknown field "claims"/)
    expectRejected(lintNote({ ...goodNote(), ifDeviates: [{ move: 'f4', text: 'x', eval: 50 }] }, P), 'schema', /unknown field "eval"/)
  })

  it('entries for moves without their own sub-entry', () => {
    expectRejected(lintNote(withEntry('ifDeviates', 'Bb5', 'Bb5 is rare.'), P), 'ifDeviates[0]', /Bb5 not allowed: the explorer lists it \(\d+ games\) but it has no own search/)
    expectRejected(lintNote(withEntry('commonMistakes', 'd3', 'Quiet.'), P), 'commonMistakes[0]', /d3 not allowed: the explorer lists it/)
    expectRejected(lintNote(withEntry('commonMistakes', 'Qh5', 'Early queen.'), P), 'commonMistakes[0]', /Qh5 not allowed: it is not an alternative/)
    expectRejected(lintNote(withEntry('ifDeviates', 'Bc4', 'Same move.'), P), 'ifDeviates[0]', /Bc4 not allowed: it is the note's own move/)
  })

  it('stray digits', () => {
    expectRejected(lintNote(withText('why', 'The eval is +0.5 here.'), P), 'why', /stray/)
    expectRejected(lintNote(withText('why', 'Played in 45% of games.'), P), 'why', /stray number "45"/)
    expectRejected(lintNote(withText('why', 'Known since 1858.'), P), 'why', /stray number "1858\."/)
    expectRejected(lintNote(withText('why', 'Known since 1858 at least.'), P), 'why', /stray number "1858"/)
    expectRejected(lintNote(withText('why', 'It takes 2 moves.'), P), 'why', /stray number "2"/)
    expectRejected(lintNote(withText('why', 'Over 700 games.'), P), 'why', /stray number "700"/)
    expectRejected(lintNote(withText('why', 'The 2nd move.'), P), 'why', /stray digits/)
    expectRejected(lintNote(withText('why', 'Bc4 is the move in game 3.'), P), 'why', /stray number "3\."/)
  })

  it('note/packet mismatch and unattached source ids', () => {
    expectRejected(lintNote({ ...goodNote(), move: 'g3' }, P), 'note', /move g3 is not the packet's move Bc4/)
    expectRejected(lintNote({ ...goodNote(), positionKey: packetFor(['e4', 'e5', 'Nc3'], 'Nf6').positionKey }, P), 'note', /positionKey/)
    expectRejected(lintNote({ ...goodNote(), sourceIds: ['no-such-idea'] }, P), 'note', /sourceId "no-such-idea" is not an idea or line note attached/)
  })

  it('review B1: copulas and adverbs between the piece and on/at do not hide a wrong piece', () => {
    expectRejected(lintNote(withText('why', 'Your knight is on c4.'), P), 'why', /no knight on c4/)
    expectRejected(lintNote(withText('lineIdea', 'Your knight is on c4.'), P), 'lineIdea', /no knight on c4/)
    expectRejected(lintNote(withText('why', 'The knight is on c4.'), P), 'why', /no knight on c4/)
    expectRejected(lintNote(withText('why', "Black's queen sits on h4."), P), 'why', /no queen on h4/)
    expectRejected(lintNote(withText('why', 'The knight now on c4 eyes f7.'), P), 'why', /no knight on c4/)
    expectRejected(lintNote(withText('why', 'Your knights stand on c3 and f3.'), P), 'why', /no knight on f3/)
    expectRejected(lintNote(withText('why', 'Your knight is still not on c4.'), P), 'why', /no knight on c4/)
    expectRejected(lintNote(withText('why', "Black's bishop is now on c4."), P), 'why', /bishop on c4 is White's, not Black's/)
    expectRejected(lintNote(withText('why', 'White is now on f7.'), P), 'why', /names a side, not a piece/)
    expect(msgs(lintNote(withText('why', 'Your bishop is on c4.'), P))).toEqual([])
    expect(msgs(lintNote(withText('why', 'Your bishop is now firmly on c4.'), P))).toEqual([])
    expect(msgs(lintNote(withText('why', 'Your knights stand on c3 and g1.'), P))).toEqual([])
    expect(msgs(lintNote(withText('why', "Black's queen still sits on d8."), P))).toEqual([])
  })

  it('review 1: bare pawn moves after a reply verb or a possessive are moves', () => {
    expectRejected(lintNote(withText('watchFor', 'Black answers h6.'), P), 'watchFor', /"h6" is not a legal move/)
    expectRejected(lintNote(withText('watchFor', "Black's h6 is slow."), P), 'watchFor', /"h6" is not a legal move/)
    // 1...e5 is Black's move in the line that led here.
    expect(msgs(lintNote(withText('watchFor', "Black's e5 holds the centre."), P))).toEqual([])
    // f4 is only White's move here (explorer move at the position before).
    expectRejected(lintNote(withText('watchFor', "Black's f4 is rare."), P), 'watchFor', /f4 is White's move there, not Black's/)
    // Followed by a piece or square noun it stays a square mention.
    expect(msgs(lintNote(withText('watchFor', "Your e4 pawn and Black's d5 square matter."), P))).toEqual([])
  })

  it("review 2: a side carries over an 'and' list of moves", () => {
    expectRejected(lintNote(withText('watchFor', 'Black plays Nf6 and Bc4.'), P), 'watchFor', /Bc4 is White's move there, not Black's/)
    expectRejected(lintNote(withText('watchFor', 'Black plays Nf6, and Bc4 later.'), P), 'watchFor', /Bc4 is White's move there, not Black's/)
    expectRejected(lintNote(withText('watchFor', 'Black plays Nf6 and h6.'), P), 'watchFor', /"h6" is not a legal move/)
    expect(msgs(lintNote(withText('watchFor', 'Black plays Nf6 and Nxe4.'), P))).toEqual([])
    // A move that starts a new clause ("Bc4 hits f7") is not part of the list.
    expect(msgs(lintNote(withText('watchFor', 'Black plays Nf6 and Bc4 hits f7.'), P))).toEqual([])
  })

  it('review 3: every square of a square list before a piece word is checked', () => {
    expectRejected(lintNote(withText('watchFor', 'The d4 and e5 pawns matter.'), P), 'watchFor', /no pawn on d4/)
    expectRejected(lintNote(withText('watchFor', "White's d4, e4 pawns matter."), P), 'watchFor', /no pawn on d4/)
    expect(msgs(lintNote(withText('watchFor', 'The e4 and e5 pawns lock the centre.'), P))).toEqual([])
    expectRejected(lintNote(withText('watchFor', 'Your e4 and e5 pawns lock the centre.'), P), 'watchFor', /pawn on e5 is Black's, not White's/)
  })

  it('review 4: non-ASCII digits, number signs and figurines are rejected', () => {
    expectRejected(lintNote(withText('why', 'Bc4 is move ３.'), P), 'why', /non-ASCII digits/)
    expectRejected(lintNote(withText('why', 'Black scores ½ here.'), P), 'why', /non-ASCII digits/)
    expectRejected(lintNote(withText('why', 'The eval is ²⁄₃.'), P), 'why', /non-ASCII digits/)
    expectRejected(lintNote(withText('why', '♗c4 eyes f7.'), P), 'why', /figurine/)
    expectRejected(lintNote(withEntry('ifDeviates', 'f4', 'After ♙f4 things open.'), P), 'ifDeviates[0]', /figurine/)
  })

  it('the same piece mention passes in an entry along its line but fails in a main section', () => {
    expectRejected(lintNote(withText('why', 'Your king on e2 is exposed.'), P), 'why', /no king on e2/)
  })
})

describe('T-308 (T-307 review carry-over): has/have/had/that/which between the piece and on/at', () => {
  it('a wrong piece behind has/that/which is rejected', () => {
    expectRejected(lintNote(withText('why', 'Your knight has landed on c4.'), P), 'why', /no knight on c4/)
    expectRejected(lintNote(withText('why', 'The knight that is on c4 eyes f7.'), P), 'why', /no knight on c4/)
    expectRejected(lintNote(withText('why', 'The knight which is now on c4 eyes f7.'), P), 'why', /no knight on c4/)
    expectRejected(lintNote(withText('why', 'Your knights have landed on c3 and f3.'), P), 'why', /no knight on f3/)
    expectRejected(lintNote(withText('why', "Black's bishop that sits on c4 eyes f7."), P), 'why', /bishop on c4 is White's, not Black's/)
    expectRejected(lintNote(withText('why', 'White has landed on f7.'), P), 'why', /names a side, not a piece/)
  })
  it('the right piece behind has/that/which passes', () => {
    expect(msgs(lintNote(withText('why', 'Your bishop has landed on c4.'), P))).toEqual([])
    expect(msgs(lintNote(withText('why', 'The bishop that is on c4 eyes f7.'), P))).toEqual([])
    expect(msgs(lintNote(withText('why', 'The bishop which is on c4 eyes f7.'), P))).toEqual([])
    expect(msgs(lintNote(withText('why', 'Your king had stayed on e1.'), P))).toEqual([])
  })
})

describe('a Black-to-move packet (1.e4 e5 2.Nc3, move Nc6)', () => {
  const B = packetFor(['e4', 'e5', 'Nc3'], 'Nc6')
  const note = (why: string): NoteRecord => ({
    ...goodNote(),
    positionKey: B.positionKey,
    move: 'Nc6',
    lineIdea: 'Your knight on c6 guards e5.',
    why,
    watchFor: 'Watch the c3 knight.',
    ifDeviates: [],
    commonMistakes: [],
    packetHash: packetHash(B),
  })
  it('"you" is Black here', () => {
    expect(new Chess(B.move.fenBefore).turn()).toBe('b')
    expect(msgs(lintNote(note('You play 2...Nc6 to guard e5.'), B))).toEqual([])
    expectRejected(lintNote(note('You play Nc3.'), B), 'why', /Nc3 is White's move there, not Black's/)
    expectRejected(lintNote(note('Your bishop on c4 is active.'), B), 'why', /no bishop on c4/)
  })
})
