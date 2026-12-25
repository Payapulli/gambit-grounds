import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  parseBestMove,
  parseIdName,
  parseInfo,
  parseOptionDecl,
  parseSpinOption,
  sideToMove,
  toWhitePov,
} from './uci'

/*
 * FIXTURE PROVENANCE
 * RECORDED: copied verbatim from real stockfish@19.0.2 output in
 * ./fixtures/*.txt (recorded by e2e/record-uci.spec.ts; file named per line).
 * See also uci.fixtures.test.ts, which loads those files directly.
 * SYNTHETIC: protocol-format edge cases that did not occur in the recordings
 * (bound lines, currmove, wdl, a bestmove without ponder, negative option
 * bounds). Their numbers are test data only, not evaluations of any position.
 */
// RECORDED (startpos-cp.txt)
const INFO_CP =
  'info depth 12 seldepth 14 multipv 1 score cp 31 nodes 12743 nps 796437 hashfull 4 time 16 pv e2e4 c7c5 b1c3 b8c6 g1f3 e7e6 d2d4 c5d4 f3d4 g8f6 c1g5'
// RECORDED (after-e4-black-to-move.txt)
const INFO_NEG_CP =
  'info depth 12 seldepth 17 multipv 1 score cp -34 nodes 23297 nps 896038 hashfull 10 time 26 pv e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 g8f6 d4c6 b7c6 e4e5 d8e7 d1d4 f6d5'
// RECORDED (mate-in-1-white.txt, the depth 10 line, copied verbatim)
const INFO_MATE = 'info depth 10 seldepth 2 multipv 1 score mate 1 nodes 201 nps 67000 hashfull 0 time 3 pv a1a8'
// RECORDED (mated-in-1-black.txt)
const INFO_NEG_MATE = 'info depth 10 seldepth 3 multipv 1 score mate -1 nodes 21 nps 10500 hashfull 0 time 2 pv h8g8 a1a8'
// RECORDED (checkmated-white.txt)
const INFO_MATE_ZERO = 'info depth 0 score mate 0'
// RECORDED (every search fixture)
const INFO_STRING =
  'info string Network replica 1: Local memory. Shared memory not supported by the OS. Local allocation fallback.'
// RECORDED (startpos-cp.txt, checkmated-white.txt)
const BEST = 'bestmove e2e4 ponder c7c5'
const BEST_NONE = 'bestmove (none)'
// RECORDED (uci-handshake.txt)
const OPT_SPIN = 'option name Hash type spin default 16 min 1 max 33554432'
const OPT_SPACED = 'option name Skill Level type spin default 20 min 0 max 20'
const OPT_CHECK = 'option name UCI_LimitStrength type check default false'
// SYNTHETIC
const INFO_LOWER = 'info depth 20 seldepth 28 multipv 1 score cp 45 lowerbound nodes 999 nps 1 time 1 pv e2e4'
const INFO_UPPER = 'info depth 20 seldepth 28 multipv 1 score cp 12 upperbound nodes 999 nps 1 time 1 pv d2d4'
const INFO_CURRMOVE = 'info depth 5 currmove e2e4 currmovenumber 1'
const INFO_WDL = 'info depth 10 seldepth 12 multipv 2 score cp 20 wdl 100 850 50 nodes 10 nps 10 time 1 pv g1f3'
const BEST_NO_PONDER = 'bestmove e7e8q'
const OPT_NEG_BOUNDS = 'option name Some Long Name type spin default 5 min -10 max 10'

describe('fixture provenance', () => {
  // Every line labelled RECORDED above must appear verbatim in its fixture.
  const fixture = (name: string) =>
    readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8').split(/\r?\n/)
  const recorded: [string, string][] = [
    ['startpos-cp.txt', INFO_CP],
    ['after-e4-black-to-move.txt', INFO_NEG_CP],
    ['mate-in-1-white.txt', INFO_MATE],
    ['mated-in-1-black.txt', INFO_NEG_MATE],
    ['checkmated-white.txt', INFO_MATE_ZERO],
    ['startpos-cp.txt', INFO_STRING],
    ['startpos-cp.txt', BEST],
    ['checkmated-white.txt', BEST_NONE],
    ['uci-handshake.txt', OPT_SPIN],
    ['uci-handshake.txt', OPT_SPACED],
    ['uci-handshake.txt', OPT_CHECK],
  ]
  it.each(recorded)('%s contains the RECORDED line verbatim: %s', (file, line) => {
    expect(fixture(file)).toContain(line)
  })
})

describe('parseInfo', () => {
  it('parses cp score, depth, multipv and pv', () => {
    expect(parseInfo(INFO_CP)).toEqual({
      depth: 12,
      seldepth: 14,
      multipv: 1,
      score: { cp: 31 },
      bound: 'exact',
      nodes: 12743,
      nps: 796437,
      time: 16,
      pv: ['e2e4', 'c7c5', 'b1c3', 'b8c6', 'g1f3', 'e7e6', 'd2d4', 'c5d4', 'f3d4', 'g8f6', 'c1g5'],
    })
  })

  it('parses negative cp', () => {
    expect(parseInfo(INFO_NEG_CP)?.score).toEqual({ cp: -34 })
  })

  it('parses positive and negative mate', () => {
    expect(parseInfo(INFO_MATE)).toMatchObject({ score: { mate: 1 }, pv: ['a1a8'] })
    expect(parseInfo(INFO_NEG_MATE)).toMatchObject({ score: { mate: -1 }, pv: ['h8g8', 'a1a8'] })
  })

  it('parses mate 0 with no pv', () => {
    expect(parseInfo(INFO_MATE_ZERO)).toEqual({ depth: 0, score: { mate: 0 }, bound: 'exact', pv: [] })
    expect(parseInfo('info depth 0 score mate -0')?.score).toEqual({ mate: 0 })
  })

  it('marks lowerbound and upperbound lines', () => {
    expect(parseInfo(INFO_LOWER)).toMatchObject({ score: { cp: 45 }, bound: 'lower', pv: ['e2e4'] })
    expect(parseInfo(INFO_UPPER)).toMatchObject({ score: { cp: 12 }, bound: 'upper', pv: ['d2d4'] })
  })

  it('skips unknown fields such as wdl and keeps multipv', () => {
    expect(parseInfo(INFO_WDL)).toMatchObject({ multipv: 2, score: { cp: 20 }, pv: ['g1f3'] })
  })

  it('ignores lines without score or pv, info string and non-info lines', () => {
    expect(parseInfo(INFO_CURRMOVE)).toBeNull()
    expect(parseInfo(INFO_STRING)).toBeNull()
    expect(parseInfo(BEST)).toBeNull()
    expect(parseInfo('')).toBeNull()
  })
})

describe('parseBestMove', () => {
  it('parses bestmove with and without ponder', () => {
    expect(parseBestMove(BEST)).toEqual({ bestmove: 'e2e4', ponder: 'c7c5' })
    expect(parseBestMove(BEST_NO_PONDER)).toEqual({ bestmove: 'e7e8q' })
  })

  it('maps bestmove (none) to null', () => {
    expect(parseBestMove(BEST_NONE)).toEqual({ bestmove: null })
  })

  it('ignores other lines', () => {
    expect(parseBestMove(INFO_CP)).toBeNull()
    expect(parseBestMove('bestmove')).toBeNull()
  })
})

describe('parseSpinOption', () => {
  it('parses spin options, including names with spaces and negative bounds', () => {
    expect(parseSpinOption(OPT_SPIN)).toEqual({ name: 'Hash', type: 'spin', default: 16, min: 1, max: 33554432 })
    expect(parseSpinOption(OPT_SPACED)).toEqual({ name: 'Skill Level', type: 'spin', default: 20, min: 0, max: 20 })
    expect(parseSpinOption(OPT_NEG_BOUNDS)).toEqual({
      name: 'Some Long Name',
      type: 'spin',
      default: 5,
      min: -10,
      max: 10,
    })
  })

  it('ignores non-spin options and other lines', () => {
    expect(parseSpinOption(OPT_CHECK)).toBeNull()
    expect(parseSpinOption(INFO_CP)).toBeNull()
  })
})

describe('parseOptionDecl', () => {
  it('reads name and type of any option', () => {
    expect(parseOptionDecl(OPT_CHECK)).toEqual({ name: 'UCI_LimitStrength', type: 'check' })
    expect(parseOptionDecl(OPT_SPACED)).toEqual({ name: 'Skill Level', type: 'spin' })
    expect(parseOptionDecl(INFO_CP)).toBeNull()
    expect(parseOptionDecl('option name type spin')).toBeNull()
  })
})

describe('side-to-move normalisation', () => {
  const WHITE_TO_MOVE = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
  const BLACK_TO_MOVE = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'

  it('reads the side to move from a FEN', () => {
    expect(sideToMove(WHITE_TO_MOVE)).toBe('w')
    expect(sideToMove(BLACK_TO_MOVE)).toBe('b')
    expect(() => sideToMove('8/8/8/8/8/8/8/8 x - - 0 1')).toThrow()
  })

  it('keeps scores unchanged with White to move', () => {
    expect(toWhitePov({ cp: 31 }, 'w')).toEqual({ cp: 31 })
    expect(toWhitePov({ mate: -3 }, 'w')).toEqual({ mate: -3 })
  })

  it('negates scores with Black to move', () => {
    expect(toWhitePov({ cp: 31 }, 'b')).toEqual({ cp: -31 })
    expect(toWhitePov({ cp: -15 }, 'b')).toEqual({ cp: 15 })
    expect(toWhitePov({ mate: 2 }, 'b')).toEqual({ mate: -2 })
    expect(toWhitePov({ mate: -3 }, 'b')).toEqual({ mate: 3 })
  })

  it('parseIdName reads the engine name from an `id name` line (T-302)', () => {
    // RECORDED (uci-handshake.txt)
    expect(parseIdName('id name Stockfish 19 Lite WASM')).toBe('Stockfish 19 Lite WASM')
    expect(parseIdName('id author the Stockfish developers (see AUTHORS file)')).toBeNull()
    expect(parseIdName('id name')).toBeNull()
    expect(parseIdName('uciok')).toBeNull()
  })

  it('never produces -0', () => {
    const cp = toWhitePov({ cp: 0 }, 'b')
    expect('cp' in cp && Object.is(cp.cp, 0)).toBe(true)
    const m = toWhitePov({ mate: 0 }, 'b')
    expect('mate' in m && Object.is(m.mate, 0)).toBe(true)
  })
})
