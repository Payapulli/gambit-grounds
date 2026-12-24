/**
 * Validator for data/ideas/<opening>.json (schema version 1, ./schema.ts).
 * Pure: no network, no file access. Returns every problem found, each
 * prefixed with where it is (e.g. `ideas[2] "kid-f5": sources[0].url: ...`).
 *
 * Rules (the anti-fabrication rules come from the M2 Source rules in
 * docs/milestones/M2-coach-brain.md):
 * - `schemaVersion` is 1; unknown keys are rejected everywhere (typos).
 * - Every idea has at least one source and at least one that supports
 *   `plan`; a non-empty `offPlan` needs a source that supports `offPlan`;
 *   every line note needs a source that supports `lineNote`.
 * - Every source: an allowed https URL (Wikipedia with `oldid=<digits>`;
 *   lichess.org `/opening` or `/study/` pages; chess.com `/article/` or
 *   `/openings/` pages), a non-empty quote of at most 25 words, `accessed` as
 *   a real `YYYY-MM-DD` date, non-empty attribution and licence.
 * - Every idea has at least one positive and one negative example with a
 *   valid FEN; the detector id is in the registry, its params are valid, it
 *   fires on every positive example and on no negative example.
 * - Moves are canonical chess.js SAN. Every positive example allows at least
 *   one on-plan move (so the engine sanity harness has something to check);
 *   every off-plan move is legal in at least one positive example; a move is
 *   not both on-plan and off-plan.
 * - Line notes: `moves` replayed from the start reach `fen`; `nextMove` is
 *   legal in `fen`; each deviation is legal after `nextMove` (none without a
 *   `nextMove`).
 */
import { Chess, validateFen } from 'chess.js'
import { checkDetectorRef, runDetector } from './registry'
import { IDEAS_SCHEMA_VERSION, MAX_QUOTE_WORDS, type DetectorRef, type IdeasFile, type Supports } from './schema'

export type ValidationResult = { ok: true; file: IdeasFile; errors: [] } | { ok: false; errors: string[] }

type Obj = Record<string, unknown>

const SUPPORTS: readonly Supports[] = ['plan', 'offPlan', 'lineNote']
const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/

function isObj(x: unknown): x is Obj {
  return typeof x === 'object' && x !== null && !Array.isArray(x)
}

function nonEmptyString(x: unknown): x is string {
  return typeof x === 'string' && x.trim().length > 0
}

export function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length
}

/** Problems with a source URL under the M2 allowed-pages list; empty when allowed. */
export function checkSourceUrl(raw: unknown): string[] {
  if (typeof raw !== 'string') return ['url must be a string']
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return [`url "${raw}" is not a valid URL`]
  }
  if (u.protocol !== 'https:') return [`url "${raw}" must use https`]
  if (u.username || u.password || u.port) return [`url "${raw}" must not carry credentials or a port`]
  const host = u.hostname.toLowerCase()
  const path = u.pathname
  if (/^([a-z-]+\.)?(m\.)?wikipedia\.org$/.test(host)) {
    const oldid = u.searchParams.get('oldid')
    if (oldid === null || !/^\d+$/.test(oldid)) return [`Wikipedia url "${raw}" has no oldid= revision permalink`]
    return []
  }
  if (host === 'lichess.org' || host === 'www.lichess.org') {
    if (path === '/opening' || path.startsWith('/opening/') || /^\/study\/[A-Za-z0-9]+/.test(path)) return []
    return [`url "${raw}" is outside the allowed list (lichess.org: only /opening and /study/ pages)`]
  }
  if (host === 'chess.com' || host === 'www.chess.com') {
    if (path.startsWith('/article/') || path.startsWith('/openings/')) return []
    return [`url "${raw}" is outside the allowed list (chess.com: only /article/ and /openings/ pages)`]
  }
  return [`url "${raw}" is outside the allowed list (Wikipedia, lichess.org opening/study, chess.com /article/ and /openings/)`]
}

function checkKeys(o: Obj, allowed: string[], where: string, out: string[]): void {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) out.push(`${where}: unknown key "${k}"`)
}

function isRealDate(s: unknown): boolean {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

function checkSource(s: unknown, where: string, out: string[]): void {
  if (!isObj(s)) {
    out.push(`${where}: must be an object`)
    return
  }
  checkKeys(s, ['url', 'quote', 'accessed', 'attribution', 'licence', 'supports'], where, out)
  for (const e of checkSourceUrl(s.url)) out.push(`${where}.url: ${e}`)
  if (!nonEmptyString(s.quote)) out.push(`${where}.quote: must be a non-empty verbatim quote`)
  else if (countWords(s.quote) > MAX_QUOTE_WORDS) out.push(`${where}.quote: ${countWords(s.quote)} words, more than ${MAX_QUOTE_WORDS}`)
  if (!isRealDate(s.accessed)) out.push(`${where}.accessed: must be a date YYYY-MM-DD`)
  if (!nonEmptyString(s.attribution)) out.push(`${where}.attribution: must be a non-empty string`)
  if (!nonEmptyString(s.licence)) out.push(`${where}.licence: must be a non-empty string`)
  if (!SUPPORTS.includes(s.supports as Supports)) out.push(`${where}.supports: must be one of ${SUPPORTS.join(', ')}`)
}

function checkSources(sources: unknown, where: string, need: Supports, out: string[]): void {
  if (!Array.isArray(sources) || sources.length === 0) {
    out.push(`${where}.sources: at least one source is required`)
    return
  }
  sources.forEach((s, i) => checkSource(s, `${where}.sources[${i}]`, out))
  if (!sources.some((s) => isObj(s) && s.supports === need)) out.push(`${where}.sources: no source supports "${need}"`)
}

function fenOk(fen: unknown): fen is string {
  return typeof fen === 'string' && validateFen(fen).ok
}

/** The canonical SAN of `san` in `fen`, or null when it is not a legal move. */
function legalSan(fen: string, san: string): string | null {
  try {
    return new Chess(fen).move(san).san
  } catch {
    return null
  }
}

function checkMoveList(list: unknown, where: string, out: string[]): string[] {
  if (!Array.isArray(list)) {
    out.push(`${where}: must be an array`)
    return []
  }
  const sans: string[] = []
  list.forEach((m, i) => {
    const w = `${where}[${i}]`
    if (!isObj(m)) {
      out.push(`${w}: must be an object { san, note? }`)
      return
    }
    checkKeys(m, ['san', 'note'], w, out)
    if (!nonEmptyString(m.san)) out.push(`${w}.san: must be a SAN move`)
    else sans.push(m.san)
    if (m.note !== undefined && !nonEmptyString(m.note)) out.push(`${w}.note: must be a non-empty string when present`)
  })
  return sans
}

function checkExamples(list: unknown, where: string, out: string[]): string[] {
  if (!Array.isArray(list) || list.length === 0) {
    out.push(`${where}: at least one example position is required`)
    return []
  }
  const fens: string[] = []
  list.forEach((e, i) => {
    const w = `${where}[${i}]`
    if (!isObj(e)) {
      out.push(`${w}: must be an object { fen, origin }`)
      return
    }
    checkKeys(e, ['fen', 'origin'], w, out)
    if (!fenOk(e.fen)) out.push(`${w}.fen: not a valid FEN`)
    else fens.push(e.fen)
    if (!nonEmptyString(e.origin)) out.push(`${w}.origin: must say where the position comes from`)
  })
  return fens
}

function checkIdea(idea: unknown, where: string, out: string[]): void {
  if (!isObj(idea)) {
    out.push(`${where}: must be an object`)
    return
  }
  const w = nonEmptyString(idea.id) ? `${where} "${idea.id}"` : where
  checkKeys(idea, ['id', 'opening', 'variation', 'side', 'detector', 'plan', 'onPlan', 'offPlan', 'sources', 'examples'], w, out)
  if (typeof idea.id !== 'string' || !ID_RE.test(idea.id)) out.push(`${w}.id: must be kebab-case`)
  if (!nonEmptyString(idea.opening)) out.push(`${w}.opening: must be a non-empty string`)
  if (idea.variation !== null && !nonEmptyString(idea.variation)) out.push(`${w}.variation: must be a non-empty string or null`)
  if (idea.side !== 'white' && idea.side !== 'black') out.push(`${w}.side: must be "white" or "black"`)
  if (!nonEmptyString(idea.plan)) out.push(`${w}.plan: must be a non-empty string`)

  checkSources(idea.sources, w, 'plan', out)

  const onPlan = checkMoveList(idea.onPlan, `${w}.onPlan`, out)
  const offPlan = checkMoveList(idea.offPlan, `${w}.offPlan`, out)
  if (Array.isArray(idea.onPlan) && idea.onPlan.length === 0) out.push(`${w}.onPlan: at least one on-plan move is required`)
  if (offPlan.length > 0 && !(Array.isArray(idea.sources) && idea.sources.some((s) => isObj(s) && s.supports === 'offPlan'))) {
    out.push(`${w}.offPlan: an off-plan list needs a source that supports "offPlan"`)
  }
  for (const san of onPlan) if (offPlan.includes(san)) out.push(`${w}: "${san}" is both on-plan and off-plan`)

  const detectorErrs = checkDetectorRef(idea.detector)
  for (const e of detectorErrs) out.push(`${w}.detector: ${e}`)

  let positive: string[] = []
  let negative: string[] = []
  if (!isObj(idea.examples)) out.push(`${w}.examples: must be an object { positive, negative }`)
  else {
    checkKeys(idea.examples, ['positive', 'negative'], `${w}.examples`, out)
    positive = checkExamples(idea.examples.positive, `${w}.examples.positive`, out)
    negative = checkExamples(idea.examples.negative, `${w}.examples.negative`, out)
  }

  if (detectorErrs.length === 0) {
    const ref = idea.detector as DetectorRef
    positive.forEach((fen, i) => {
      if (!runDetector(ref, fen)) out.push(`${w}.examples.positive[${i}]: detector "${ref.id}" does not fire`)
    })
    negative.forEach((fen, i) => {
      if (runDetector(ref, fen)) out.push(`${w}.examples.negative[${i}]: detector "${ref.id}" fires`)
    })
  }

  positive.forEach((fen, i) => {
    const legal = onPlan.filter((san) => legalSan(fen, san) === san)
    if (onPlan.length > 0 && legal.length === 0) out.push(`${w}.examples.positive[${i}]: no on-plan move is legal (canonical SAN) here`)
  })
  for (const san of offPlan) {
    if (positive.length > 0 && !positive.some((fen) => legalSan(fen, san) === san)) {
      out.push(`${w}.offPlan: "${san}" is not a legal canonical SAN move in any positive example`)
    }
  }
  for (const san of onPlan) {
    if (positive.length > 0 && !positive.some((fen) => legalSan(fen, san) === san)) {
      out.push(`${w}.onPlan: "${san}" is not a legal canonical SAN move in any positive example`)
    }
  }
}

/** Board part of a FEN as chess.js writes it (clocks dropped). */
function positionKey(fen: string): string {
  return new Chess(fen).fen().split(' ').slice(0, 4).join(' ')
}

function checkLineNote(note: unknown, where: string, out: string[]): void {
  if (!isObj(note)) {
    out.push(`${where}: must be an object`)
    return
  }
  const w = nonEmptyString(note.id) ? `${where} "${note.id}"` : where
  checkKeys(note, ['id', 'opening', 'variation', 'moves', 'fen', 'nextMove', 'note', 'deviations', 'sources'], w, out)
  if (typeof note.id !== 'string' || !ID_RE.test(note.id)) out.push(`${w}.id: must be kebab-case`)
  if (!nonEmptyString(note.opening)) out.push(`${w}.opening: must be a non-empty string`)
  if (note.variation !== null && !nonEmptyString(note.variation)) out.push(`${w}.variation: must be a non-empty string or null`)
  if (!nonEmptyString(note.note)) out.push(`${w}.note: must be a non-empty string`)
  checkSources(note.sources, w, 'lineNote', out)

  const fen = fenOk(note.fen) ? note.fen : null
  if (fen === null) out.push(`${w}.fen: not a valid FEN`)
  if (!Array.isArray(note.moves) || !note.moves.every((m) => typeof m === 'string')) out.push(`${w}.moves: must be an array of SAN moves`)
  else if (fen !== null) {
    const g = new Chess()
    let ok = true
    for (const m of note.moves as string[]) {
      try {
        g.move(m)
      } catch {
        out.push(`${w}.moves: "${m}" is not legal after ${g.history().join(' ') || 'the start'}`)
        ok = false
        break
      }
    }
    if (ok && positionKey(g.fen()) !== positionKey(fen)) out.push(`${w}: moves do not reach fen`)
  }

  let after: string | null = null
  if (note.nextMove !== null) {
    if (!nonEmptyString(note.nextMove)) out.push(`${w}.nextMove: must be a SAN move or null`)
    else if (fen !== null) {
      if (legalSan(fen, note.nextMove) !== note.nextMove) out.push(`${w}.nextMove: "${note.nextMove}" is not a legal canonical SAN move in fen`)
      else {
        const g = new Chess(fen)
        g.move(note.nextMove)
        after = g.fen()
      }
    }
  }
  if (!Array.isArray(note.deviations)) {
    out.push(`${w}.deviations: must be an array`)
    return
  }
  if (note.nextMove === null && note.deviations.length > 0) out.push(`${w}.deviations: need a nextMove to deviate from`)
  note.deviations.forEach((d, i) => {
    const dw = `${w}.deviations[${i}]`
    if (!isObj(d)) {
      out.push(`${dw}: must be an object { san, note }`)
      return
    }
    checkKeys(d, ['san', 'note'], dw, out)
    if (!nonEmptyString(d.note)) out.push(`${dw}.note: must be a non-empty string`)
    if (!nonEmptyString(d.san)) out.push(`${dw}.san: must be a SAN move`)
    else if (after !== null && legalSan(after, d.san) !== d.san) out.push(`${dw}.san: "${d.san}" is not a legal canonical SAN reply to nextMove`)
  })
}

export function validateIdeasFile(data: unknown): ValidationResult {
  const out: string[] = []
  if (!isObj(data)) return { ok: false, errors: ['file must be a JSON object'] }
  checkKeys(data, ['schemaVersion', 'opening', 'ideas', 'lineNotes'], 'file', out)
  if (data.schemaVersion !== IDEAS_SCHEMA_VERSION) out.push(`schemaVersion: must be ${IDEAS_SCHEMA_VERSION}`)
  if (!nonEmptyString(data.opening)) out.push('opening: must be a non-empty string')
  if (!Array.isArray(data.ideas)) out.push('ideas: must be an array')
  else {
    data.ideas.forEach((idea, i) => checkIdea(idea, `ideas[${i}]`, out))
    const ids = data.ideas.map((x) => (isObj(x) ? x.id : undefined)).filter((x) => typeof x === 'string')
    for (const id of new Set(ids)) if (ids.filter((x) => x === id).length > 1) out.push(`ideas: duplicate id "${id}"`)
  }
  if (!Array.isArray(data.lineNotes)) out.push('lineNotes: must be an array')
  else {
    data.lineNotes.forEach((n, i) => checkLineNote(n, `lineNotes[${i}]`, out))
    const ids = data.lineNotes.map((x) => (isObj(x) ? x.id : undefined)).filter((x) => typeof x === 'string')
    for (const id of new Set(ids)) if (ids.filter((x) => x === id).length > 1) out.push(`lineNotes: duplicate id "${id}"`)
  }
  return out.length === 0 ? { ok: true, file: data as unknown as IdeasFile, errors: [] } : { ok: false, errors: out }
}
