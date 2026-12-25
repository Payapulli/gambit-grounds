import { readFileSync } from 'node:fs'
import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import { Engine, type EngineWorker } from './engine'
import { parseBestMove, parseInfo, parseOptionDecl, parseSpinOption, sideToMove, toWhitePov } from './uci'

/*
 * Tests against RECORDED output of the real engine (stockfish@19.0.2,
 * bin/stockfish-19-lite-single.js in a browser Web Worker). The fixtures in
 * ./fixtures/*.txt were captured by e2e/record-uci.spec.ts (`npm run
 * record:uci`); each file has its provenance in its '#' header lines.
 */
interface Transcript {
  commands: string[]
  output: string[]
}

function load(name: string): Transcript {
  const text = readFileSync(new URL(`./fixtures/${name}.txt`, import.meta.url), 'utf8')
  const commands: string[] = []
  const output: string[] = []
  for (const line of text.split('\n')) {
    if (line === '' || line.startsWith('#')) continue
    if (line.startsWith('> ')) commands.push(line.slice(2))
    else output.push(line)
  }
  return { commands, output }
}

function fenOf(t: Transcript): string {
  const cmd = t.commands.find((c) => c.startsWith('position fen '))
  if (!cmd) throw new Error('fixture has no position command')
  return cmd.slice('position fen '.length)
}

function lastScoredInfo(t: Transcript) {
  const infos = t.output.map(parseInfo).filter((i) => i?.score !== undefined)
  return infos[infos.length - 1]!
}

function bestMoveOf(t: Transcript) {
  return parseBestMove(t.output[t.output.length - 1])
}

/** Fake worker that replays a recorded handshake and recorded search output. */
class ReplayWorker implements EngineWorker {
  private handler: ((line: string) => void) | null = null
  constructor(
    private readonly handshake: string[],
    private readonly search: string[],
  ) {}
  send(command: string): void {
    // Reply asynchronously, as a real worker does.
    const reply = (lines: string[]) => queueMicrotask(() => lines.forEach((l) => this.handler?.(l)))
    if (command === 'uci') reply(this.handshake)
    else if (command === 'isready') reply(['readyok'])
    else if (command.startsWith('go ')) reply(this.search)
  }
  onLine(handler: (line: string) => void): void {
    this.handler = handler
  }
  terminate(): void {}
}

const HANDSHAKE = load('uci-handshake')

function replayEngine(search: Transcript): Engine {
  return new Engine(() => new ReplayWorker(HANDSHAKE.output, search.output))
}

describe('recorded uci handshake (stockfish 19.0.2 lite single)', () => {
  it('advertises UCI_LimitStrength (check) and UCI_Elo (spin 1320..3190)', () => {
    const elo = HANDSHAKE.output.find((l) => l.startsWith('option name UCI_Elo '))
    expect(elo).toBe('option name UCI_Elo type spin default 1320 min 1320 max 3190')
    expect(parseSpinOption(elo!)).toEqual({ name: 'UCI_Elo', type: 'spin', default: 1320, min: 1320, max: 3190 })
    const limit = HANDSHAKE.output.find((l) => l.startsWith('option name UCI_LimitStrength '))
    expect(parseOptionDecl(limit!)).toEqual({ name: 'UCI_LimitStrength', type: 'check' })
  })

  it('parses spin options whose names contain spaces', () => {
    const skill = HANDSHAKE.output.find((l) => l.startsWith('option name Skill Level '))
    expect(parseSpinOption(skill!)).toEqual({ name: 'Skill Level', type: 'spin', default: 20, min: 0, max: 20 })
  })

  it('the Engine reads its ELO range from the recorded handshake', async () => {
    const engine = replayEngine(load('startpos-cp'))
    await engine.whenReady()
    expect(engine.eloRange()).toEqual({ min: 1320, max: 3190 })
  })

  it('the Engine reads its name from the recorded `id name` line (T-302)', async () => {
    const engine = replayEngine(load('startpos-cp'))
    expect(engine.engineName()).toBeNull()
    await engine.whenReady()
    expect(engine.engineName()).toBe('Stockfish 19 Lite WASM')
  })
})

describe('recorded search output', () => {
  it('every recorded line parses without error; info string lines are ignored', () => {
    for (const name of ['startpos-cp', 'after-e4-black-to-move', 'mate-in-1-white', 'mated-in-1-black', 'checkmated-white', 'startpos-depth20', 'bot-elo-1320']) {
      const t = load(name)
      for (const line of t.output) {
        if (line.startsWith('info string')) expect(parseInfo(line)).toBeNull()
        else if (line.startsWith('info ')) expect(parseInfo(line)).not.toBeNull()
        else expect(parseBestMove(line)).not.toBeNull()
      }
    }
  })

  it('cp score, depth and pv (start position, White to move)', () => {
    const t = load('startpos-cp')
    const info = lastScoredInfo(t)
    expect(info).toMatchObject({ depth: 12, multipv: 1, score: { cp: 31 }, bound: 'exact' })
    expect(info.pv.slice(0, 3)).toEqual(['e2e4', 'c7c5', 'b1c3'])
    expect(bestMoveOf(t)).toEqual({ bestmove: 'e2e4', ponder: 'c7c5' })
    expect(toWhitePov(info.score!, sideToMove(fenOf(t)))).toEqual({ cp: 31 })
  })

  it('side-to-move normalisation (after 1.e4, Black to move)', () => {
    const t = load('after-e4-black-to-move')
    const info = lastScoredInfo(t)
    expect(sideToMove(fenOf(t))).toBe('b')
    expect(info.score).toEqual({ cp: -34 })
    expect(toWhitePov(info.score!, 'b')).toEqual({ cp: 34 })
    expect(bestMoveOf(t)).toEqual({ bestmove: 'e7e5', ponder: 'g1f3' })
  })

  it('positive mate score (White mates in 1)', () => {
    const t = load('mate-in-1-white')
    const info = lastScoredInfo(t)
    expect(info).toMatchObject({ depth: 10, score: { mate: 1 }, pv: ['a1a8'] })
    expect(toWhitePov(info.score!, sideToMove(fenOf(t)))).toEqual({ mate: 1 })
    expect(bestMoveOf(t)).toEqual({ bestmove: 'a1a8' })
    const chess = new Chess(fenOf(t))
    chess.move({ from: 'a1', to: 'a8' })
    expect(chess.isCheckmate()).toBe(true)
  })

  it('negative mate score: side to move (Black) gets mated in 1', () => {
    const t = load('mated-in-1-black')
    const info = lastScoredInfo(t)
    expect(info).toMatchObject({ depth: 10, score: { mate: -1 }, pv: ['h8g8', 'a1a8'] })
    // Black to move and getting mated = White mates in 1.
    expect(toWhitePov(info.score!, sideToMove(fenOf(t)))).toEqual({ mate: 1 })
    expect(bestMoveOf(t)).toEqual({ bestmove: 'h8g8', ponder: 'a1a8' })
    // The early depth-1 line is a cp score before the mate was found.
    expect(parseInfo(t.output[1])?.score).toEqual({ cp: -510 })
  })

  it('mate 0 and bestmove (none) in a checkmated position', () => {
    const t = load('checkmated-white')
    expect(new Chess(fenOf(t)).isCheckmate()).toBe(true)
    expect(parseInfo(t.output[1])).toEqual({ depth: 0, score: { mate: 0 }, bound: 'exact', pv: [] })
    expect(bestMoveOf(t)).toEqual({ bestmove: null })
  })
})

describe('Engine.analyse on replayed recordings', () => {
  it('start position: cp from White, SAN best move and pv, depth', async () => {
    const t = load('startpos-cp')
    const a = await replayEngine(t).analyse(fenOf(t), { depth: 12 })
    expect(a.score).toEqual({ cp: 31 })
    expect(a.bestMove).toEqual({ uci: 'e2e4', san: 'e4' })
    expect(a.pv.slice(0, 4)).toEqual(['e4', 'c5', 'Nc3', 'Nc6'])
    expect(a.depth).toBe(12)
  })

  it('Black to move: score negated to White view', async () => {
    const t = load('after-e4-black-to-move')
    const a = await replayEngine(t).analyse(fenOf(t), { depth: 12 })
    expect(a.score).toEqual({ cp: 34 })
    expect(a.bestMove).toEqual({ uci: 'e7e5', san: 'e5' })
    expect(a.pv.slice(0, 2)).toEqual(['e5', 'Nf3'])
  })

  it('Black to move and mated in 1: White mates in 1', async () => {
    const t = load('mated-in-1-black')
    const a = await replayEngine(t).analyse(fenOf(t), { depth: 10 })
    expect(a).toEqual({ fen: fenOf(t), score: { mate: 1 }, bestMove: { uci: 'h8g8', san: 'Kg8' }, pv: ['Kg8', 'Ra8#'], depth: 10 })
  })

  it('White mates in 1', async () => {
    const t = load('mate-in-1-white')
    const a = await replayEngine(t).analyse(fenOf(t), { depth: 10 })
    expect(a).toMatchObject({ score: { mate: 1 }, bestMove: { uci: 'a1a8', san: 'Ra8#' }, pv: ['Ra8#'] })
  })

  it('checkmated position: mate 0 and no best move', async () => {
    const t = load('checkmated-white')
    const a = await replayEngine(t).analyse(fenOf(t), { depth: 5 })
    expect(a).toMatchObject({ score: { mate: 0 }, bestMove: null, pv: [], depth: 0 })
  })

  it('botMove at the advertised minimum ELO returns the recorded move', async () => {
    const t = load('bot-elo-1320')
    const m = await replayEngine(t).botMove(fenOf(t), 1320, { movetimeMs: 500 })
    expect(m).toEqual({ fen: fenOf(t), uci: 'e7e5', san: 'e5' })
  })
})
