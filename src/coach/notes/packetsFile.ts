/**
 * Stored packet files (T-306): data/coach/packets/<set>.json holds the packets
 * of one input set, data/coach/packets/<set>.engine.json the recorded engine
 * output they were built from. Node only (uses ./hash.ts). Used by the
 * notes:packets generator (e2e/notes-packets.spec.ts) and its unit tests.
 *
 * Files are written as canonical JSON (sorted keys), pretty-printed, so a
 * regenerated file is byte-identical when nothing changed.
 */
import { canonicalJson, packetHash } from './hash'
import type { EngineRecord, Packet } from './packet'

export const PACKETS_FILE_VERSION = 1

export interface StoredPacket {
  positionKey: string
  move: string
  packetHash: string
  packet: Packet
}

export interface PacketsFile {
  schemaVersion: typeof PACKETS_FILE_VERSION
  set: string
  packets: StoredPacket[]
}

/** The input list file: named sets of (positionKey, line, move). */
export interface PacketInputsFile {
  sets: Record<string, Array<{ positionKey: string; line: string[]; move: string }>>
}

export function packetsFile(set: string, packets: readonly Packet[]): PacketsFile {
  return {
    schemaVersion: PACKETS_FILE_VERSION,
    set,
    packets: packets.map((p) => ({ positionKey: p.positionKey, move: p.move.san, packetHash: packetHash(p), packet: p })),
  }
}

/** A value whose one-line JSON fits in this many characters (with its indent) is written on one line. */
export const INLINE_MAX = 240

function layout(v: unknown, indent: string): string {
  const flat = JSON.stringify(v)
  if (typeof v !== 'object' || v === null || indent.length + flat.length <= INLINE_MAX) return flat
  const inner = `${indent}  `
  if (Array.isArray(v)) return `[\n${v.map((x) => `${inner}${layout(x, inner)}`).join(',\n')}\n${indent}]`
  const o = v as Record<string, unknown>
  return `{\n${Object.keys(o)
    .map((k) => `${inner}${JSON.stringify(k)}: ${layout(o[k], inner)}`)
    .join(',\n')}\n${indent}}`
}

/**
 * Canonical (sorted-key) JSON with a final newline. Objects and arrays whose
 * one-line form is short (INLINE_MAX) stay on one line, longer ones are
 * indented by two spaces. Only the layout differs from plain pretty-printing:
 * the data, the hash and the comparisons (canonicalJson) are the same.
 */
export function serialise(value: unknown): string {
  return `${layout(JSON.parse(canonicalJson(value)), '')}\n`
}

/** JSON paths where `a` and `b` differ (at most `limit`). */
export function diffPaths(a: unknown, b: unknown, limit = 20, path = '$', out: string[] = []): string[] {
  if (out.length >= limit) return out
  const isObj = (x: unknown) => typeof x === 'object' && x !== null
  if (!isObj(a) || !isObj(b) || Array.isArray(a) !== Array.isArray(b)) {
    if (canonicalJson(a ?? null) !== canonicalJson(b ?? null) || (a === undefined) !== (b === undefined)) out.push(path)
    return out
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) out.push(`${path} (length ${a.length} vs ${b.length})`)
    for (let i = 0; i < Math.min(a.length, b.length); i++) diffPaths(a[i], b[i], limit, `${path}[${i}]`, out)
    return out
  }
  const ao = a as Record<string, unknown>
  const bo = b as Record<string, unknown>
  for (const k of [...new Set([...Object.keys(ao), ...Object.keys(bo)])].sort()) {
    diffPaths(ao[k], bo[k], limit, `${path}.${k}`, out)
  }
  return out
}

const pairKey = (p: { positionKey: string; move: string }) => `${p.positionKey} | ${p.move}`

/**
 * Differences between a stored and a regenerated packets file, one message
 * per problem; empty when they are identical. A stored hash that does not
 * match its stored packet is also reported.
 */
export function comparePacketsFiles(stored: PacketsFile, fresh: PacketsFile): string[] {
  const out: string[] = []
  const storedBy = new Map(stored.packets.map((p) => [pairKey(p), p]))
  const freshBy = new Map(fresh.packets.map((p) => [pairKey(p), p]))
  for (const p of stored.packets) {
    if (packetHash(p.packet) !== p.packetHash) out.push(`${pairKey(p)}: stored packetHash does not match the stored packet`)
  }
  for (const [k, f] of freshBy) {
    const s = storedBy.get(k)
    if (!s) {
      out.push(`${k}: no stored packet`)
      continue
    }
    if (s.packetHash !== f.packetHash || canonicalJson(s.packet) !== canonicalJson(f.packet)) {
      out.push(`${k}: packet differs at ${diffPaths(s.packet, f.packet).join(', ')}`)
    }
  }
  for (const k of storedBy.keys()) if (!freshBy.has(k)) out.push(`${k}: stored packet is no longer in the inputs`)
  if (canonicalJson({ ...stored, packets: [] }) !== canonicalJson({ ...fresh, packets: [] })) out.push('file header differs')
  if (stored.packets.map(pairKey).join('\n') !== fresh.packets.map(pairKey).join('\n') && out.length === 0) out.push('packet order differs')
  return out
}

/** Differences between a stored and a regenerated engine record (paths). */
export function compareEngineRecords(stored: EngineRecord, fresh: EngineRecord): string[] {
  if (canonicalJson(stored) === canonicalJson(fresh)) return []
  return diffPaths(stored, fresh).map((p) => `engine record differs at ${p}`)
}
