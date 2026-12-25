import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { explorerBook, ExplorerBook } from '../../openings/explorer'
import { canonicalJson } from './hash'
import { buildPacket, buildPurePart, engineFens, engineView, PACKET_ENGINE_BUDGET, type EngineRecord, type PacketInput } from './packet'
import { packetsFile, type PacketInputsFile, type PacketsFile } from './packetsFile'
import { ALT_MIN_GAMES } from './scope'

/*
 * The pure builder with RECORDED engine output: data/coach/packets/vienna.engine.json
 * was written by `npm run notes:packets` from the real engine (Stockfish 19
 * Lite WASM, TOP_LINES_BUDGET, MultiPV 3). No engine runs here.
 */
const DIR = fileURLToPath(new URL('../../../data/coach/packets/', import.meta.url))
const read = <T>(name: string): T => JSON.parse(readFileSync(join(DIR, name), 'utf8')) as T
const inputs = read<PacketInputsFile>('inputs.json').sets.vienna
const record = read<EngineRecord>('vienna.engine.json')
const stored = read<PacketsFile>('vienna.json')

const BC4: PacketInput = inputs.find((i) => i.move === 'Bc4' && i.line.join(' ') === 'e4 e5 Nc3 Nc6')!

describe('packet inputs', () => {
  it('has the 55 Vienna pilot pairs (T-310 scope), including the three T-306 pairs (1.e4 e5 2.Nc3 Nc6 with 3.Bc4)', () => {
    expect(inputs).toHaveLength(55)
    expect(BC4).toBeDefined()
    const has = (line: string, move: string) => inputs.some((i) => i.line.join(' ') === line && i.move === move)
    expect(has('e4 e5 Nc3', 'Nf6')).toBe(true)
    expect(has('e4 e5 Nc3 Nf6', 'f4')).toBe(true)
  })
})

describe('real position: 1.e4 e5 2.Nc3 Nc6 3.Bc4', () => {
  const p = buildPacket(BC4, record)

  it('reports pressure on f7: attacked by the c4 bishop, only defender the black king', () => {
    const f7 = p.board.after.pressure.f7
    expect(f7.attackers).toEqual(['c4'])
    expect(f7.defenders).toEqual(['e8'])
    expect(f7.onlyDefender).toBe('e8')
    const at = (sq: string) => p.board.after.pieces.find((x) => x.square === sq)
    expect(at('c4')).toMatchObject({ piece: 'b', color: 'white' })
    expect(at('e8')).toMatchObject({ piece: 'k', color: 'black' })
    expect(at('f7')).toMatchObject({ piece: 'p', color: 'black', attackers: ['c4'], defenders: ['e8'] })
    // Before the move nothing of White's attacks f7.
    expect(p.board.before.pressure.f7.attackers).toEqual([])
  })

  it('has the move, side, FENs, ECO name, engine name and budget', () => {
    expect(p.move).toMatchObject({ san: 'Bc4', uci: 'f1c4', side: 'white', line: ['e4', 'e5', 'Nc3', 'Nc6'] })
    expect(p.move.fenAfter.startsWith('r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/2N5/PPPP1PPP/R1BQK1NR b KQkq')).toBe(true)
    expect(p.positionKey).toBe(BC4.positionKey)
    expect(p.opening.before?.eco).toMatch(/^C\d\d$/)
    expect(p.engine).toEqual({ name: record.engine.name, package: 'stockfish@19.0.2', budget: PACKET_ENGINE_BUDGET })
    expect(PACKET_ENGINE_BUDGET).toEqual({ depth: 16, nodes: 1_500_000, multiPv: 3, clearHash: true, go: 'go depth 16 nodes 1500000' })
  })

  it('has evals and top 3 lines before and after, taken from the record', () => {
    for (const v of [p.eval.before, p.eval.after]) {
      expect(v.lines).toHaveLength(3)
      expect(v.eval).toEqual(v.lines[0].score)
      expect(v.lines).toEqual(record.positions[v.fen]!.lines)
    }
  })

  it('has the existing move facts (develops the bishop) and the T-305 sharp result', () => {
    expect(p.moveFacts).toContainEqual({ kind: 'develops', piece: 'b', square: 'c4' })
    expect(typeof p.sharp.after.sharp).toBe('boolean')
  })

  it('explorer counts for the move and every alternative come from the snapshot', () => {
    const t = explorerBook.lookup(p.move.fenBefore)
    expect(p.explorer.inTree).toBe(true)
    expect(p.explorer.total).toBe(t.total)
    const bc4 = t.moves.find((m) => m.san === 'Bc4')!
    expect(p.explorer.played).toMatchObject({ san: 'Bc4', games: bc4.games, percent: bc4.percent })
    expect(p.explorer.moves.map((m) => m.san).sort()).toEqual(t.moves.map((m) => m.san).sort())
  })

  it('alternatives = the other explorer moves with >= ALT_MIN_GAMES games (most games first), then engine top moves; each with its own eval and principal line', () => {
    const others = p.explorer.moves.filter((m) => m.san !== 'Bc4' && m.games >= ALT_MIN_GAMES)
    const minor = p.explorer.moves.filter((m) => m.san !== 'Bc4' && m.games < ALT_MIN_GAMES)
    // This position has both kinds (g3, Nf3, f4 vs Bb5, Nge2, d3, a3 under 20 games).
    expect(others.length).toBeGreaterThan(0)
    expect(minor.length).toBeGreaterThan(0)
    expect(p.alternatives.slice(0, others.length).map((a) => a.san)).toEqual(others.map((m) => m.san))
    // The rest are engine top moves; a listed move under the minimum appears only as an engine move, with its explorer entry.
    for (const a of p.alternatives.slice(others.length)) {
      expect(a.engineRank).not.toBeNull()
      expect(a.explorer).toEqual(minor.find((m) => m.san === a.san) ?? null)
    }
    for (const m of minor) {
      const a = p.alternatives.find((x) => x.san === m.san)
      if (a) expect(a.engineRank).not.toBeNull()
    }
    for (const a of p.alternatives) {
      expect(a.uci).not.toBe(p.move.uci)
      expect(a.eval).toEqual(record.positions[a.fenAfter]!.lines[0].score)
      expect(a.line[0]).toBe(a.san)
      expect(a.line.slice(1)).toEqual(record.positions[a.fenAfter]!.lines[0].pv)
    }
    // The engine's top moves are always among the alternatives.
    for (const l of p.eval.before.lines) if (l.uci !== p.move.uci) expect(p.alternatives.some((a) => a.uci === l.uci && a.engineRank !== null)).toBe(true)
  })

  it('attached ideas: quotes only under `internal`, each owned by an attached idea or line note', () => {
    const owners = new Set([
      ...p.ideas.before.map((i) => i.id),
      ...p.ideas.after.map((i) => i.id),
      ...[p.ideas.lineNoteBefore, p.ideas.lineNoteAfter].filter((n) => n !== null).map((n) => n!.id),
    ])
    for (const s of p.internal.sources) expect(owners.has(s.ownerId)).toBe(true)
    const rest: Record<string, unknown> = { ...p }
    delete rest.internal
    const outside = JSON.stringify(rest)
    expect(outside).not.toContain('"quote"')
    // The quote TEXTS themselves never appear outside `internal` (T-306 review).
    expect(p.internal.sources.length).toBeGreaterThan(0)
    for (const s of p.internal.sources) {
      expect(s.quote.trim().length).toBeGreaterThan(0)
      expect(outside).not.toContain(JSON.stringify(s.quote).slice(1, -1))
      expect(outside.toLowerCase()).not.toContain(s.quote.toLowerCase())
    }
  })
  it('no stored packet carries a source quote text outside `internal`', () => {
    for (const sp of stored.packets) {
      const rest: Record<string, unknown> = { ...sp.packet }
      delete rest.internal
      const outside = JSON.stringify(rest).toLowerCase()
      for (const s of sp.packet.internal.sources) expect(outside).not.toContain(JSON.stringify(s.quote).slice(1, -1).toLowerCase())
    }
  }, 30_000) // whole-data test (55 packets), as DATA_TEST_TIMEOUT_MS below
})

describe('engine-only alternatives (rule part 2)', () => {
  it('with no explorer data, the alternatives are the engine top moves other than the played one, in rank order', () => {
    const empty = new ExplorerBook([])
    const p = buildPacket(BC4, record, { explorer: empty })
    expect(p.explorer).toMatchObject({ inTree: false, total: 0, moves: [], played: null })
    const expected = p.eval.before.lines.filter((l) => l.uci !== p.move.uci)
    expect(p.alternatives.map((a) => [a.uci, a.engineRank, a.explorer])).toEqual(
      expected.map((l) => [l.uci, p.eval.before.lines.indexOf(l) + 1, null]),
    )
  })
})

// The whole-data tests below rebuild all 55 pilot packets; slower CI runners
// can exceed vitest's 5 s default, so they get an explicit budget.
const DATA_TEST_TIMEOUT_MS = 30_000

describe('engineFens', () => {
  it('without engine data: before, after and after each explorer alternative (sorted, unique)', () => {
    const pure = buildPurePart(BC4)
    const fens = engineFens(BC4, { positions: {} })
    expect(fens).toEqual([...new Set([pure.move.fenBefore, pure.move.fenAfter, ...pure.explorerAlternatives.map((a) => a.fenAfter)])].sort())
  })
  it('every FEN needed by every stored input is in the recorded engine output', () => {
    for (const i of inputs) for (const f of engineFens(i, record)) expect(Object.prototype.hasOwnProperty.call(record.positions, f)).toBe(true)
  }, DATA_TEST_TIMEOUT_MS)
})

describe('determinism and the stored packets', () => {
  it('the pure part is deterministic and contains no dates', () => {
    for (const i of inputs) {
      const a = canonicalJson(buildPurePart(i))
      expect(canonicalJson(buildPurePart(i))).toBe(a)
      expect(canonicalJson(buildPacket(i, record))).not.toMatch(/\d{4}-\d{2}-\d{2}/)
    }
  }, DATA_TEST_TIMEOUT_MS)
  it('rebuilding from the inputs and the recorded engine output reproduces data/coach/packets/vienna.json exactly', () => {
    const fresh = packetsFile('vienna', inputs.map((i) => buildPacket(i, record)))
    expect(canonicalJson(fresh)).toBe(canonicalJson(stored))
  }, DATA_TEST_TIMEOUT_MS)
})

describe('errors instead of guesses', () => {
  it('a FEN missing from the record throws', () => {
    const fenAfter = buildPurePart(BC4).move.fenAfter
    const positions = { ...record.positions }
    delete positions[fenAfter]
    expect(() => buildPacket(BC4, { ...record, positions })).toThrow(/no recorded engine output/)
  })
  it('a record made with another budget throws', () => {
    expect(() => buildPacket(BC4, { ...record, budget: { ...record.budget, depth: 18 } })).toThrow(/budget/)
  })
  it('a line that does not reach positionKey throws; an illegal move throws', () => {
    expect(() => buildPurePart({ ...BC4, line: ['e4', 'e5', 'Nc3'] })).toThrow(/positionKey/)
    expect(() => buildPurePart({ ...BC4, move: 'Bc5' })).toThrow(/not legal/)
  })
  it('incomplete engine lines throw', () => {
    const fen = buildPurePart(BC4).move.fenBefore
    const r = record.positions[fen]!
    expect(() => engineView(fen, { ...record, positions: { [fen]: { ...r, lines: r.lines.slice(0, 2) } } })).toThrow(/expected 3/)
    expect(() => engineView(fen, { ...record, positions: { [fen]: null } })).toThrow(/no complete/)
  })
  it('a position without legal moves needs no engine lines (checkmate)', () => {
    const mate = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3'
    expect(engineView(mate, { ...record, positions: { [mate]: null } })).toEqual({ fen: mate, depth: null, eval: null, terminal: 'checkmate', lines: [] })
  })
})
