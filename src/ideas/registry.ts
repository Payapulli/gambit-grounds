/**
 * Detector registry for the ideas layer (T-209). An idea's `detector`
 * ({ id, params }) names one of these; a detector is plain code that answers
 * "does this board have the fact?" with chess.js. Detectors state board facts
 * only (where the king and rooks stand, which pawns are where); they contain
 * no opening theory. Each one is unit tested on real positions
 * (registry.test.ts).
 *
 * Adding a detector: add an entry to DETECTORS with a `checkParams` that
 * rejects every malformed params object, and unit tests with a position where
 * it fires and one where it does not.
 */
import { Chess } from 'chess.js'
import type { Color, Square } from 'chess.js'
import type { DetectorParams, DetectorRef } from './schema'

export interface Detector {
  id: string
  /** What the detector checks, in plain words (documentation). */
  description: string
  /** Problems with `params`; empty when they are valid. */
  checkParams(params: DetectorParams): string[]
  /** Only called with params that passed `checkParams`. */
  test(board: Chess, params: DetectorParams): boolean
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const
const SQUARE_RE = /^[a-h][1-8]$/

function isPlainObject(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x)
}

function colorOf(side: unknown): Color {
  return side === 'white' ? 'w' : 'b'
}

function checkKeys(params: DetectorParams, allowed: string[]): string[] {
  return Object.keys(params)
    .filter((k) => !allowed.includes(k))
    .map((k) => `unknown param "${k}"`)
}

function checkColor(params: DetectorParams): string[] {
  return params.color === 'white' || params.color === 'black' ? [] : ['param "color" must be "white" or "black"']
}

function checkWing(params: DetectorParams): string[] {
  return params.wing === 'king' || params.wing === 'queen' ? [] : ['param "wing" must be "king" or "queen"']
}

function checkSquares(params: DetectorParams, key: string): string[] {
  const v = params[key]
  if (v === undefined) return []
  if (!Array.isArray(v) || !v.every((s) => typeof s === 'string' && SQUARE_RE.test(s))) {
    return [`param "${key}" must be an array of squares like "e4"`]
  }
  return []
}

function hasPiece(board: Chess, square: string, type: 'k' | 'r' | 'p', color: Color): boolean {
  const p = board.get(square as Square)
  return p !== undefined && p !== null && p.type === type && p.color === color
}

const castled: Detector = {
  id: 'castled',
  description:
    'The king and rook of `color` stand where castling to `wing` puts them (king wing: king g1/g8 and rook f1/f8; queen wing: king c1/c8 and rook d1/d8). A board shape: it cannot tell castling from walking the pieces there.',
  checkParams: (p) => [...checkKeys(p, ['color', 'wing']), ...checkColor(p), ...checkWing(p)],
  test: (board, p) => {
    const c = colorOf(p.color)
    const rank = c === 'w' ? '1' : '8'
    const [k, r] = p.wing === 'king' ? ['g', 'f'] : ['c', 'd']
    return hasPiece(board, k + rank, 'k', c) && hasPiece(board, r + rank, 'r', c)
  },
}

const canCastle: Detector = {
  id: 'can-castle',
  description: 'It is `color` to move and castling to `wing` is a legal move now.',
  checkParams: (p) => [...checkKeys(p, ['color', 'wing']), ...checkColor(p), ...checkWing(p)],
  test: (board, p) => {
    if (board.turn() !== colorOf(p.color)) return false
    const flag = p.wing === 'king' ? 'k' : 'q'
    return board.moves({ verbose: true }).some((m) => m.piece === 'k' && m.flags.includes(flag))
  },
}

const pawnStructure: Detector = {
  id: 'pawn-structure',
  description: 'Every square in `present` holds a pawn of `color`, and no square in `absent` does.',
  checkParams: (p) => {
    const errs = [...checkKeys(p, ['color', 'present', 'absent']), ...checkColor(p), ...checkSquares(p, 'present'), ...checkSquares(p, 'absent')]
    const n = (Array.isArray(p.present) ? p.present.length : 0) + (Array.isArray(p.absent) ? p.absent.length : 0)
    if (n === 0) errs.push('param "present" or "absent" must list at least one square')
    return errs
  },
  test: (board, p) => {
    const c = colorOf(p.color)
    const present = (p.present as string[] | undefined) ?? []
    const absent = (p.absent as string[] | undefined) ?? []
    return present.every((s) => hasPiece(board, s, 'p', c)) && !absent.some((s) => hasPiece(board, s, 'p', c))
  },
}

function pawnsOnFile(board: Chess, file: string, c: Color): number {
  let n = 0
  for (let rank = 1; rank <= 8; rank++) if (hasPiece(board, `${file}${rank}`, 'p', c)) n++
  return n
}

const halfOpenFile: Detector = {
  id: 'half-open-file',
  description: '`color` has no pawn on `file` and the opponent has at least one.',
  checkParams: (p) => {
    const errs = [...checkKeys(p, ['color', 'file']), ...checkColor(p)]
    if (typeof p.file !== 'string' || !(FILES as readonly string[]).includes(p.file)) errs.push('param "file" must be a file letter "a".."h"')
    return errs
  },
  test: (board, p) => {
    const c = colorOf(p.color)
    const them: Color = c === 'w' ? 'b' : 'w'
    const file = p.file as string
    return pawnsOnFile(board, file, c) === 0 && pawnsOnFile(board, file, them) > 0
  },
}

const sideToMove: Detector = {
  id: 'side-to-move',
  description: 'It is `color` to move.',
  checkParams: (p) => [...checkKeys(p, ['color']), ...checkColor(p)],
  test: (board, p) => board.turn() === colorOf(p.color),
}

const PIECE_TYPES = ['p', 'n', 'b', 'r', 'q', 'k'] as const

const pieceOn: Detector = {
  id: 'piece-on',
  description: 'Every square in `squares` (non-empty) holds a piece of type `piece` (p, n, b, r, q, k) of `color`.',
  checkParams: (p) => {
    const errs = [...checkKeys(p, ['color', 'piece', 'squares']), ...checkColor(p), ...checkSquares(p, 'squares')]
    if (typeof p.piece !== 'string' || !(PIECE_TYPES as readonly string[]).includes(p.piece)) errs.push('param "piece" must be one of p, n, b, r, q, k')
    if (!Array.isArray(p.squares) || p.squares.length === 0) errs.push('param "squares" must list at least one square')
    return errs
  },
  test: (board, p) => {
    const c = colorOf(p.color)
    return (p.squares as string[]).every((s) => {
      const piece = board.get(s as Square)
      return piece !== undefined && piece !== null && piece.type === p.piece && piece.color === c
    })
  },
}

const allOf: Detector = {
  id: 'all-of',
  description: 'Every detector in `detectors` (a non-empty list of { id, params }) fires.',
  checkParams: (p) => {
    const errs = checkKeys(p, ['detectors'])
    if (!Array.isArray(p.detectors) || p.detectors.length === 0) return [...errs, 'param "detectors" must be a non-empty array']
    p.detectors.forEach((d, i) => {
      for (const e of checkDetectorRef(d)) errs.push(`detectors[${i}]: ${e}`)
    })
    return errs
  },
  test: (board, p) => (p.detectors as DetectorRef[]).every((d) => DETECTORS[d.id].test(board, d.params)),
}

export const DETECTORS: Readonly<Record<string, Detector>> = Object.freeze(
  Object.fromEntries([castled, canCastle, pawnStructure, halfOpenFile, sideToMove, pieceOn, allOf].map((d) => [d.id, d])),
)

export function isKnownDetector(id: unknown): boolean {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(DETECTORS, id)
}

/** Problems with a detector reference; empty when it can be run. */
export function checkDetectorRef(ref: unknown): string[] {
  if (!isPlainObject(ref)) return ['detector must be an object { id, params }']
  if (!isKnownDetector(ref.id)) return [`unknown detector id "${String(ref.id)}"`]
  if (!isPlainObject(ref.params)) return ['detector params must be an object']
  return DETECTORS[ref.id as string].checkParams(ref.params)
}

/** Run a detector on a FEN. Throws if the reference is invalid. */
export function runDetector(ref: DetectorRef, fen: string): boolean {
  const errs = checkDetectorRef(ref)
  if (errs.length > 0) throw new Error(`invalid detector: ${errs.join('; ')}`)
  return DETECTORS[ref.id].test(new Chess(fen), ref.params)
}
