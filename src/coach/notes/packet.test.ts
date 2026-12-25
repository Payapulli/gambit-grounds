import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { Chess } from 'chess.js'
import { explorerBook, ExplorerBook } from '../../openings/explorer'
import { canonicalJson } from './hash'
import { buildPacket, buildPurePart, engineFens, engineView, PACKET_ENGINE_BUDGET, type EngineRecord, type PacketInput } from './packet'
import { packetsFile, serialise, type PacketInputsFile, type PacketsFile } from './packetsFile'
import { ALT_MIN_GAMES, MAX_ALTERNATIVES } from './scope'
import { setDeps } from './setDeps'
import { setConfig } from './sets'

/*
 * The pure builder with RECORDED engine output: data/coach/packets/vienna.engine.json
 * was written by `npm run notes:packets` from the real engine (Stockfish 19
 * Lite WASM, TOP_LINES_BUDGET, MultiPV 3). No engine runs here.
 */
const DIR = fileURLToPath(new URL('../../../data/coach/packets/', import.meta.url))
const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const read = <T>(name: string): T => JSON.parse(readFileSync(join(DIR, name), 'utf8')) as T
const inputs = read<PacketInputsFile>('inputs.json').sets.vienna
const record = read<EngineRecord>('vienna.engine.json')
const stored = read<PacketsFile>('vienna.json')
// The Vienna set: its own snapshot and ideas, sub-entries only where a note can use them.
const cfg = setConfig('vienna')
const sd = setDeps(JSON.parse(readFileSync(join(ROOT, cfg.snapshot), 'utf8')), JSON.parse(readFileSync(join(ROOT, cfg.ideas), 'utf8')), cfg.rule)
const deps = sd.deps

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
  const p = buildPacket(BC4, record, deps)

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
    for (const [v, fen] of [[p.eval.before, p.move.fenBefore], [p.eval.after, p.move.fenAfter]] as const) {
      expect(v.lines).toHaveLength(3)
      expect(v.lines).toEqual(record.positions[fen]!.lines)
      expect(v.depth).toBe(record.positions[fen]!.depth)
    }
  })

  it('drops the fields that repeat other fields (T-315): FENs and evals of the views, the before-board piece table, explorer.played, the alternatives\' explorer/fenAfter/depth', () => {
    expect(Object.keys(p.eval.before).sort()).toEqual(['depth', 'lines', 'terminal'])
    expect('fen' in p.board.before || 'fen' in p.board.after).toBe(false)
    expect('pieces' in p.board.before).toBe(false)
    expect(p.board.after.pieces.length).toBeGreaterThan(0)
    expect('played' in p.explorer).toBe(false)
    expect(p.explorer.moves.every((m) => !('uci' in m))).toBe(true)
    for (const a of p.alternatives) expect(Object.keys(a).sort()).toEqual(['engineRank', 'eval', 'line', 'san', 'terminal', 'uci'])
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
    expect(p.explorer.moves.find((m) => m.san === 'Bc4')).toMatchObject({ san: 'Bc4', games: bc4.games, percent: bc4.percent })
    expect(p.explorer.moves.map((m) => m.san).sort()).toEqual(t.moves.map((m) => m.san).sort())
  })

  it('alternatives (cap rule, T-315): at most MAX_ALTERNATIVES; the first cap-1 other explorer moves with >= ALT_MIN_GAMES games (most games first), plus the engine\'s best other move; each with its own eval and principal line', () => {
    const others = p.explorer.moves.filter((m) => m.san !== 'Bc4' && m.games >= ALT_MIN_GAMES)
    const minor = p.explorer.moves.filter((m) => m.san !== 'Bc4' && m.games < ALT_MIN_GAMES)
    // This position has both kinds (g3, Nf3, f4 vs Bb5, Nge2, d3, a3 under 20 games).
    expect(others.length).toBeGreaterThan(0)
    expect(minor.length).toBeGreaterThan(0)
    expect(p.alternatives.length).toBeGreaterThan(0)
    expect(p.alternatives.length).toBeLessThanOrEqual(MAX_ALTERNATIVES)
    const explorerPart = p.alternatives.filter((a) => others.some((m) => m.san === a.san))
    expect(explorerPart.map((a) => a.san)).toEqual(others.slice(0, explorerPart.length).map((m) => m.san))
    expect(p.alternatives.slice(0, explorerPart.length)).toEqual(explorerPart)
    expect(explorerPart.length).toBeGreaterThanOrEqual(Math.min(others.length, MAX_ALTERNATIVES - 1))
    // Engine-only picks come last, are engine top moves, and never an explorer move above the minimum.
    for (const a of p.alternatives.slice(explorerPart.length)) {
      expect(a.engineRank).not.toBeNull()
      expect(others.some((m) => m.san === a.san)).toBe(false)
    }
    // The engine's best move other than the played one is among the alternatives.
    const bestOther = p.eval.before.lines.find((l) => l.uci !== p.move.uci)!
    expect(p.alternatives.some((a) => a.uci === bestOther.uci)).toBe(true)
    for (const a of p.alternatives) {
      const fenAfter = new Chess(p.move.fenBefore).move(a.san).after
      expect(a.uci).not.toBe(p.move.uci)
      expect(a.eval).toEqual(record.positions[fenAfter]!.lines[0].score)
      expect(a.line[0]).toBe(a.san)
      expect(a.line.slice(1)).toEqual(record.positions[fenAfter]!.lines[0].pv)
    }
  })

  it('a position that is not in deps.alternativesAt has no alternatives and needs no per-alternative search', () => {
    const none = { ...deps, alternativesAt: new Set<string>() }
    expect(buildPacket(BC4, record, none).alternatives).toEqual([])
    expect(engineFens(BC4, record, none)).toEqual([p.move.fenBefore, p.move.fenAfter].sort())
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
    expect(JSON.stringify(rest)).not.toContain('"quote"')
  })
})

describe('engine-only alternatives', () => {
  it('with no explorer data, the one alternative is the engine\'s best top move other than the played one', () => {
    const empty = new ExplorerBook([])
    const p = buildPacket(BC4, record, { explorer: empty })
    expect(p.explorer).toMatchObject({ inTree: false, total: 0, moves: [] })
    const best = p.eval.before.lines.find((l) => l.uci !== p.move.uci)!
    expect(p.alternatives.map((a) => [a.uci, a.engineRank])).toEqual([[best.uci, p.eval.before.lines.indexOf(best) + 1]])
  })
})

// The whole-data tests below rebuild all 55 pilot packets; slower CI runners
// can exceed vitest's 5 s default, so they get an explicit budget.
const DATA_TEST_TIMEOUT_MS = 30_000

describe('engineFens', () => {
  it('without engine data: only before and after (the alternatives depend on the engine\'s best move); with the position before recorded: also after each alternative', () => {
    const pure = buildPurePart(BC4, deps)
    expect(engineFens(BC4, { positions: {} }, deps)).toEqual([pure.move.fenBefore, pure.move.fenAfter].sort())
    const withBefore = engineFens(BC4, { positions: { [pure.move.fenBefore]: record.positions[pure.move.fenBefore] } }, deps)
    const alts = buildPacket(BC4, record, deps).alternatives
    expect(withBefore).toEqual([...new Set([pure.move.fenBefore, pure.move.fenAfter, ...alts.map((a) => new Chess(pure.move.fenBefore).move(a.san).after)])].sort())
  })
  it('every FEN needed by every stored input is in the recorded engine output, and the record holds nothing else', () => {
    const needed = new Set<string>()
    for (const i of inputs) for (const f of engineFens(i, record, deps)) needed.add(f)
    for (const f of needed) expect(Object.prototype.hasOwnProperty.call(record.positions, f)).toBe(true)
    expect([...needed].sort()).toEqual(Object.keys(record.positions).sort())
  }, DATA_TEST_TIMEOUT_MS)
  it('sub-entries only where a note can use them: at most the cap everywhere, none outside commonMistakes / ifDeviates positions', () => {
    const keys = deps.alternativesAt!
    for (const s of stored.packets) {
      expect(s.packet.alternatives.length).toBeLessThanOrEqual(MAX_ALTERNATIVES)
      if (!keys.has(s.positionKey)) expect(s.packet.alternatives).toEqual([])
    }
    expect(stored.packets.some((s) => !keys.has(s.positionKey))).toBe(true)
    expect(stored.packets.some((s) => s.packet.alternatives.length > 0)).toBe(true)
  })
})

describe('determinism and the stored packets', () => {
  it('the pure part is deterministic and contains no dates', () => {
    for (const i of inputs) {
      const a = canonicalJson(buildPurePart(i, deps))
      expect(canonicalJson(buildPurePart(i, deps))).toBe(a)
      expect(canonicalJson(buildPacket(i, record, deps))).not.toMatch(/\d{4}-\d{2}-\d{2}/)
    }
  }, DATA_TEST_TIMEOUT_MS)
  it('rebuilding from the inputs and the recorded engine output reproduces data/coach/packets/vienna.json exactly', () => {
    const fresh = packetsFile('vienna', inputs.map((i) => buildPacket(i, record, deps)))
    expect(canonicalJson(fresh)).toBe(canonicalJson(stored))
  }, DATA_TEST_TIMEOUT_MS)
  it('the stored files are in the generator\'s layout (serialise), and the inputs are the set\'s scope', () => {
    expect(readFileSync(join(DIR, 'vienna.json'), 'utf8')).toBe(serialise(stored))
    expect(readFileSync(join(DIR, 'vienna.engine.json'), 'utf8')).toBe(serialise(record))
    expect(inputs).toEqual(sd.inputs)
  })
  it('vienna.json stays slim (T-315): under 0.8 MB', () => {
    expect(Buffer.byteLength(readFileSync(join(DIR, 'vienna.json'), 'utf8'))).toBeLessThan(800_000)
  })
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
