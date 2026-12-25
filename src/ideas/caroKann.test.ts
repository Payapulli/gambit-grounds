import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import caroKannData from '../../data/ideas/caro-kann.json'
import kidData from '../../data/ideas/kings-indian.json'
import viennaData from '../../data/ideas/vienna.json'
import { matchingIdeas } from '../coach/plan'
import { loadRepertoireTrees } from '../repertoire/trees'
import { loadIdeas } from './load'
import { runDetector } from './registry'
import type { Idea } from './schema'

/*
 * T-410: the Caro-Kann idea detectors are specific to Caro-Kann structures.
 * They must not fire in any example position of the Vienna or King's Indian
 * ideas, nor anywhere along French, Scandinavian, 1.e4 e5 or 1.d4 lines; and
 * the Vienna and KID detectors must not fire in Caro-Kann positions.
 *
 * The lines below are TEST INPUTS (legal SAN, replayed with chess.js; every
 * position along each line is checked). Most follow the lines named in the
 * pinned Wikipedia snapshots in data/raw/sources (French Defence,
 * Scandinavian Defense, Vienna Game, Caro-Kann Defence); they are not shown
 * to the user.
 */
const CARO = caroKannData.ideas as unknown as Idea[]
const OTHERS = [...(viennaData.ideas as unknown as Idea[]), ...(kidData.ideas as unknown as Idea[])]

/** Every position along a SAN line, after each ply (the initial position excluded). */
function positionsAlong(line: string): string[] {
  const c = new Chess()
  return line.split(' ').map((san) => {
    c.move(san)
    return c.fen()
  })
}

const NOT_CARO_LINES: Record<string, string> = {
  'French, Classical': 'e4 e6 d4 d5 Nc3 Nf6 Bg5 Be7 e5 Nfd7 Bxe7 Qxe7 f4 O-O Nf3 c5 Bd3',
  'French, Winawer': 'e4 e6 d4 d5 Nc3 Bb4 e5 c5 a3 Bxc3+ bxc3 Ne7',
  'French, Advance': 'e4 e6 d4 d5 e5 c5 c3 Nc6 f4 Qb6 Nf3 Nh6',
  'French, Rubinstein': 'e4 e6 d4 d5 Nc3 dxe4 Nxe4 Nd7 Nf3 Ngf6',
  'French, Burn': 'e4 e6 d4 d5 Nc3 Nf6 Bg5 dxe4 Nxe4 Be7 Bxf6 Bxf6 Nf3 Nd7',
  'French, Tarrasch': 'e4 e6 d4 d5 Nd2 Nf6 e5 Nfd7 Bd3 c5 c3 Nc6',
  'French, Exchange then 4.Bd3': 'e4 e6 d4 d5 exd5 exd5 Bd3 Nc6 c3 Bd6',
  'French, Exchange then 4.c4': 'e4 e6 d4 d5 exd5 exd5 c4 Nf6 Nc3 Be7 Nf3 O-O',
  'Scandinavian, 3...Qa5 main line': 'e4 d5 exd5 Qxd5 Nc3 Qa5 d4 c6 Nf3 Nf6 Bc4 Bf5 Bd2 e6 Qe2',
  'Scandinavian, 4.g3': 'e4 d5 exd5 Qxd5 Nc3 Qa5 g3 Nf6 Bg2 c6 Nf3',
  'Scandinavian, 3...Qd6': 'e4 d5 exd5 Qxd5 Nc3 Qd6 d4 Nf6 Nf3 c6 g3 Bg4',
  'Scandinavian, 2...Nf6 3.d4 Nxd5': 'e4 d5 exd5 Nf6 d4 Nxd5 Nf3 g6 c4 Nb6',
  'Vienna, 2...Nf6 3.f4 d5': 'e4 e5 Nc3 Nf6 f4 d5 fxe5 Nxe4 Nf3 Be7 Qe2 Nxc3 dxc3 c5',
  'Vienna, 2...Nc6 3.f4': 'e4 e5 Nc3 Nc6 f4 exf4 Nf3 g5',
  '1.e4 e5 2.Nf3 Nc6 3.Bb5 a6': 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7',
  '1.e4 c5 2.c3 (c-pawn on c5, not c6)': 'e4 c5 c3 d5 exd5 Qxd5 d4 Nf6',
  "King's Indian, Classical": 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6 d5 Ne7',
  "King's Indian, Sämisch": 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 f3 O-O Be3 c6',
  '1.d4 d5 2.c4 c6 3.cxd5 cxd5 (no e-pawn traded)': 'd4 d5 c4 c6 cxd5 cxd5 Nc3 Nf6 Nf3 e6 Bf4 Nc6',
  '1.d4 d5 2.c4 e6 (pawn on c7)': 'd4 d5 c4 e6 Nc3 Nf6 Nf3 Be7 Bf4 O-O e3 c5',
}

/** Caro-Kann lines named in data/raw/sources/Caro_Kann_Defence.txt (oldid=1392580961). */
const CARO_LINES: Record<string, string> = {
  Classical: 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7 h5 Bh7 Bd3 Bxd3 Qxd3',
  Steinitz: 'e4 c6 d4 d5 Nd2 dxe4 Nxe4 Nd7',
  Advance: 'e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5 Be3',
  'Advance, Van der Wiel': 'e4 c6 d4 d5 e5 Bf5 Nc3 e6 g4',
  'Arkell-Khenkin': 'e4 c6 d4 d5 e5 c5 Nf3 cxd4',
  Exchange: 'e4 c6 d4 d5 exd5 cxd5 Bd3 Nc6 c3 Nf6 Bf4 Bg4 Qb3',
  'Panov-Botvinnik': 'e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3 e6 Nf3 Be7',
  Gurgenidze: 'e4 c6 d4 d5 Nc3 g6 Nf3 Bg7 h3',
  'Two Knights': 'e4 c6 Nc3 d5 Nf3 Bg4 h3 Bxf3 Qxf3 e6',
}

/**
 * T-420: Modern Defence move orders with ...g6 and ...c6 (and ...d6) are not
 * the Caro-Kann: Black has not prepared 2...d5 from the Caro-Kann move order.
 * TEST INPUTS only (legal SAN); no Caro-Kann detector may fire anywhere along
 * them. Lines avoid an early ...d5, which reaches Caro-Kann positions (the
 * Gurgenidze, 1.e4 c6 2.d4 d5 3.Nc3 g6) by transposition.
 */
const MODERN_C6_LINES: Record<string, string> = {
  'Modern, 1.e4 g6 2.d4 Bg7 3.Nc3 c6': 'e4 g6 d4 Bg7 Nc3 c6 Nf3 d6 Be2 Nf6',
  'Modern, 1.e4 g6 2.d4 c6': 'e4 g6 d4 c6 Nc3 Bg7 Nf3 d6',
  'Modern, 1.e4 g6 2.d4 c6 3.Nf3': 'e4 g6 d4 c6 Nf3 Bg7 Bd3 d6',
  'Modern, 1.e4 g6 2.Nc3 c6 3.d4': 'e4 g6 Nc3 c6 d4 Bg7 f4 d6',
  // Checked from 2...g6 on: the position after 1.e4 c6 2.d4 is the Caro-Kann (ck-black-d5 positive example).
  'Modern, 1.e4 c6 2.d4 g6 3.Nc3 (from 2...g6)': 'e4 c6 d4 g6 Nc3 Bg7 Be3 d6',
  'Modern, 1.e4 g6 2.d4 d6 3.Nc3 c6': 'e4 g6 d4 d6 Nc3 c6 f4 Bg7 Nf3',
  'Modern, 1.e4 d6 2.d4 g6 3.Nc3 c6': 'e4 d6 d4 g6 Nc3 c6 Be3 Bg7',
}

function firing(ideas: Idea[], fen: string): string[] {
  return ideas.filter((i) => runDetector(i.detector, fen)).map((i) => i.id)
}

describe('Caro-Kann ideas stay specific (T-410)', () => {
  it('has a small set of ideas (5-8), all for the Caro-Kann', () => {
    expect(CARO.length).toBeGreaterThanOrEqual(5)
    expect(CARO.length).toBeLessThanOrEqual(8)
    for (const i of CARO) expect(i.opening).toBe('Caro–Kann Defence')
  })

  it('no Caro-Kann detector fires in any Vienna or KID example position (positive or negative)', () => {
    const fens = OTHERS.flatMap((i) => [...i.examples.positive, ...i.examples.negative].map((e) => e.fen))
    expect(fens.length).toBeGreaterThan(20)
    for (const fen of fens) expect(firing(CARO, fen), fen).toEqual([])
  })

  for (const [name, line] of Object.entries(NOT_CARO_LINES)) {
    it(`no Caro-Kann detector fires anywhere along: ${name}`, () => {
      for (const fen of positionsAlong(line)) expect(firing(CARO, fen), `${line}: ${fen}`).toEqual([])
    })
  }

  for (const [name, line] of Object.entries(MODERN_C6_LINES)) {
    it(`no Caro-Kann detector fires anywhere along (T-420): ${name}`, () => {
      const skip = name.endsWith('(from 2...g6)') ? 3 : 0
      for (const fen of positionsAlong(line).slice(skip)) expect(firing(CARO, fen), `${line}: ${fen}`).toEqual([])
    })
  }

  it('ck-black-d5 still fires after 1.e4 c6 2.d4 and 1.e4 c6 2.Nc3 (T-420)', () => {
    const d5 = CARO.filter((i) => i.id === 'ck-black-d5')
    expect(d5).toHaveLength(1)
    for (const line of ['e4 c6 d4', 'e4 c6 Nc3', 'e4 c6 Nf3', 'e4 c6 d3']) {
      const fens = positionsAlong(line)
      expect(firing(d5, fens[fens.length - 1]), line).toEqual(['ck-black-d5'])
    }
  })

  it('no idea calls a move off-plan where the line tree accepts it (T-420: Panov 6...Nc6)', async () => {
    const trees = await loadRepertoireTrees()
    expect(trees.length).toBe(3)
    const ideas = loadIdeas()
    let checked = 0
    for (const tree of trees) {
      for (const node of Object.values(tree.nodes)) {
        const accepted = node.candidates.filter((c) => c.accepted).map((c) => c.san.replace(/[+#]+$/, ''))
        if (accepted.length === 0) continue
        for (const idea of matchingIdeas(node.fen, ideas)) {
          checked++
          for (const m of idea.offPlan) {
            expect(accepted, `${tree.opening.id} ${node.line.join(' ')}: ${idea.id} calls accepted ${m.san} off-plan`).not.toContain(m.san.replace(/[+#]+$/, ''))
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(0)
  })

  it('no Vienna or KID detector fires in any Caro-Kann example position or along the Caro-Kann lines', () => {
    const fens = [
      ...CARO.flatMap((i) => [...i.examples.positive, ...i.examples.negative].map((e) => e.fen)),
      ...Object.values(CARO_LINES).flatMap(positionsAlong),
    ]
    for (const fen of fens) expect(firing(OTHERS, fen), fen).toEqual([])
  })

  it('every Caro-Kann idea fires somewhere along the Caro-Kann lines (the positive cases are reachable in play)', () => {
    const fired = new Set(Object.values(CARO_LINES).flatMap(positionsAlong).flatMap((fen) => firing(CARO, fen)))
    expect([...fired].sort()).toEqual(CARO.map((i) => i.id).sort())
  })
})
