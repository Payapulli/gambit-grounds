import { describe, expect, it } from 'vitest'
import {
  parseBestMove,
  parseInfo,
  parseOptionDecl,
  parseSpinOption,
  sideToMove,
  toWhitePov,
} from './uci'

/*
 * FIXTURE PROVENANCE: these lines are HAND-WRITTEN in the UCI protocol format
 * (engine -> GUI `info`, `bestmove`, `option` messages). They were NOT
 * captured from the pinned Stockfish build, because the builder agent for
 * T-104 could not read node_modules/stockfish or run the engine. The numbers
 * in them are test data, not evaluations of any position. Replace or extend
 * with lines captured from stockfish@19.0.2 once the engine can be run (the
 * e2e engine test is the place to capture them).
 */
const INFO_CP =
  'info depth 12 seldepth 16 multipv 1 score cp 31 nodes 81234 nps 1015425 hashfull 12 tbhits 0 time 80 pv e2e4 e7e5 g1f3 b8c6'
const INFO_NEG_CP = 'info depth 3 seldepth 3 multipv 1 score cp -15 nodes 300 nps 30000 time 10 pv d2d4'
const INFO_MATE = 'info depth 9 seldepth 4 multipv 1 score mate 2 nodes 5000 nps 500000 time 10 pv d1h5 g8f6 h5f7'
const INFO_NEG_MATE = 'info depth 9 seldepth 4 multipv 1 score mate -3 nodes 5000 nps 500000 time 10 pv a2a3'
const INFO_LOWER = 'info depth 20 seldepth 28 multipv 1 score cp 45 lowerbound nodes 999 nps 1 time 1 pv e2e4'
const INFO_UPPER = 'info depth 20 seldepth 28 multipv 1 score cp 12 upperbound nodes 999 nps 1 time 1 pv d2d4'
const INFO_MATE_ZERO = 'info depth 0 score mate 0'
const INFO_CURRMOVE = 'info depth 5 currmove e2e4 currmovenumber 1'
const INFO_STRING = 'info string NNUE evaluation using nn-xxxx.nnue enabled'
const INFO_WDL = 'info depth 10 seldepth 12 multipv 2 score cp 20 wdl 100 850 50 nodes 10 nps 10 time 1 pv g1f3'
const BEST = 'bestmove e2e4 ponder e7e5'
const BEST_NO_PONDER = 'bestmove e7e8q'
const BEST_NONE = 'bestmove (none)'
const OPT_SPIN = 'option name Hash type spin default 16 min 1 max 33554432'
const OPT_SPACED = 'option name Some Long Name type spin default 5 min -10 max 10'
const OPT_CHECK = 'option name UCI_LimitStrength type check default false'

describe('parseInfo', () => {
  it('parses cp score, depth, multipv and pv', () => {
    expect(parseInfo(INFO_CP)).toEqual({
      depth: 12,
      seldepth: 16,
      multipv: 1,
      score: { cp: 31 },
      bound: 'exact',
      nodes: 81234,
      nps: 1015425,
      time: 80,
      pv: ['e2e4', 'e7e5', 'g1f3', 'b8c6'],
    })
  })

  it('parses negative cp', () => {
    expect(parseInfo(INFO_NEG_CP)?.score).toEqual({ cp: -15 })
  })

  it('parses positive and negative mate', () => {
    expect(parseInfo(INFO_MATE)?.score).toEqual({ mate: 2 })
    expect(parseInfo(INFO_NEG_MATE)?.score).toEqual({ mate: -3 })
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
    expect(parseBestMove(BEST)).toEqual({ bestmove: 'e2e4', ponder: 'e7e5' })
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
    expect(parseSpinOption(OPT_SPACED)).toEqual({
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
    expect(parseOptionDecl(OPT_SPACED)).toEqual({ name: 'Some Long Name', type: 'spin' })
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

  it('never produces -0', () => {
    const cp = toWhitePov({ cp: 0 }, 'b')
    expect('cp' in cp && Object.is(cp.cp, 0)).toBe(true)
    const m = toWhitePov({ mate: 0 }, 'b')
    expect('mate' in m && Object.is(m.mate, 0)).toBe(true)
  })
})
