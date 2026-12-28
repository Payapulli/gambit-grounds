import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Game } from '../chess/game'
import { ExplorerBook, explorerBook, lookupTheory, pliesInExplorer } from './explorer'
import type { ExplorerSnapshot } from './explorer'

function fenAfter(moves: string[]): string {
  const g = new Game()
  for (const m of moves) expect(g.move(m), `move ${m}`).not.toBeNull()
  return g.fen()
}

// A tiny hand-made snapshot: 1.e4 e5 2.Nc3 start, 100 games, 60 Nf6 / 30 Nc6 / 10 Bc5.
const fixture: ExplorerSnapshot = {
  source: 'https://explorer.lichess.ovh/masters',
  fetched: '2026-01-01',
  start: ['e2e4', 'e7e5', 'b1c3'],
  min_games: 1,
  min_share: 0,
  max_ply: 4,
  nodes: [
    {
      play: ['e2e4', 'e7e5', 'b1c3'],
      total: 100,
      opening: 'Vienna Game',
      moves: [
        { uci: 'b8c6', san: 'Nc6', white: 10, draws: 10, black: 10 },
        { uci: 'g8f6', san: 'Nf6', white: 30, draws: 20, black: 10 },
        { uci: 'f8c5', san: 'Bc5', white: 4, draws: 3, black: 3 },
      ],
    },
  ],
}

describe('ExplorerBook (fixture)', () => {
  const book = new ExplorerBook([fixture])

  it('returns theory moves with counts and percentage share, most played first', () => {
    const t = book.lookup(fenAfter(['e4', 'e5', 'Nc3']))
    expect(t.inTree).toBe(true)
    expect(t.total).toBe(100)
    expect(t.moves.map((m) => m.san)).toEqual(['Nf6', 'Nc6', 'Bc5'])
    expect(t.moves.map((m) => m.games)).toEqual([60, 30, 10])
    expect(t.moves.map((m) => m.percent)).toEqual([60, 30, 10])
  })

  it('reports positions outside the tree as not in tree, never throwing', () => {
    expect(book.lookup(fenAfter(['d4'])).inTree).toBe(false)
    expect(book.lookup('garbage').moves).toEqual([])
    expect(book.lookup(undefined as unknown as string).inTree).toBe(false)
  })

  it('ignores move counters (transpositions match)', () => {
    const fen = fenAfter(['e4', 'e5', 'Nc3']).split(' ').slice(0, 4).join(' ') + ' 5 9'
    expect(book.lookup(fen).inTree).toBe(true)
  })

  it('counts the snapshot prefix plies as in book', () => {
    expect(pliesInExplorer(book, ['e4', 'e5', 'Nc3', 'Nf6'])).toBe(4)
    expect(pliesInExplorer(book, ['e4', 'e5', 'Nc3', 'Qh4'])).toBe(3)
    expect(pliesInExplorer(book, ['e4', 'c5'])).toBe(1)
    expect(pliesInExplorer(book, ['d4'])).toBe(0)
  })

  it('throws on an illegal snapshot line', () => {
    const bad = { ...fixture, nodes: [{ ...fixture.nodes[0], play: ['e2e5'] }] }
    expect(() => new ExplorerBook([bad])).toThrow()
  })
})

describe('bundled snapshots', () => {
  it('index both trees and give the Vienna and King\'s Indian roots', () => {
    expect(explorerBook.size).toBeGreaterThan(100)
    const vienna = lookupTheory(fenAfter(['e4', 'e5', 'Nc3']))
    expect(vienna.inTree).toBe(true)
    expect(vienna.moves[0].san).toBe('Nf6')
    const kid = lookupTheory(fenAfter(['d4', 'Nf6', 'c4', 'g6']))
    expect(kid.inTree).toBe(true)
    expect(kid.moves[0].san).toBe('Nc3')
    expect(kid.moves[0].percent).toBeGreaterThan(50)
  })

  it('record source, database, filters, fetch date', () => {
    for (const s of explorerBook.snapshots) {
      expect(s.source).toBe('https://explorer.lichess.ovh/masters')
      expect(s.fetched).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(s.min_games).toBeGreaterThan(0)
      expect(s.min_share).toBeGreaterThan(0)
      expect(s.max_ply).toBeGreaterThanOrEqual(16)
    }
  })

  it('have a SOURCE.json with database, licence note, fetch date and per-tree filters matching the data', () => {
    const src = JSON.parse(readFileSync(join(process.cwd(), 'data/raw/explorer/SOURCE.json'), 'utf8'))
    expect(src.database).toBe('masters')
    expect(src.licence).toMatch(/CC0/)
    expect(src.fetched).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    const [vienna, kid] = explorerBook.snapshots
    expect(src.trees['masters-vienna.json']).toMatchObject({ min_games: vienna.min_games, min_share: vienna.min_share, max_ply: vienna.max_ply })
    expect(src.trees['masters-kid.json']).toMatchObject({ min_games: kid.min_games, min_share: kid.min_share, max_ply: kid.max_ply })
    // T-705: the deeper snapshots behind the Vienna and Caro-Kann line trees.
    for (const f of ['masters-vienna-deep.json', 'masters-caro-kann-deep.json']) {
      const snap = JSON.parse(readFileSync(join(process.cwd(), 'data/raw/explorer', f), 'utf8'))
      expect(snap.source).toBe('https://explorer.lichess.ovh/masters')
      expect(src.trees[f]).toMatchObject({ min_games: snap.min_games, min_share: snap.min_share, max_ply: snap.max_ply, positions: snap.nodes.length, fetched: snap.fetched })
      expect(src.trees[f].source).toMatch(/Lichess masters explorer/)
    }
  })

  it('stay under 2 MB per tree', () => {
    for (const f of ['masters-vienna.json', 'masters-kid.json', 'masters-vienna-deep.json', 'masters-caro-kann-deep.json']) {
      expect(statSync(join(process.cwd(), 'data/raw/explorer', f)).size).toBeLessThan(2 * 1024 * 1024)
    }
  })
})

describe('no runtime network access for explorer data', () => {
  it('no app source file references the explorer host or fetches it', () => {
    const files: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(p)
      }
    }
    walk(join(process.cwd(), 'src'))
    expect(files.length).toBeGreaterThan(5)
    for (const f of files) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/explorer\.lichess\.ovh\/|lichess\.org\/api/)
    }
  })
})
