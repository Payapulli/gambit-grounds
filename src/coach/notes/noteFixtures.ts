/**
 * Test helpers (T-307): notes built on the REAL stored Vienna packets
 * (data/coach/packets/vienna.json, recorded engine output). Only tests import
 * this file. The helpers fill in packetHash/contentHash so the notes are
 * schema-valid; every chess fact a fixture claims is checked by the validator
 * against the packet and the board, never assumed.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { contentHash, packetHash } from './hash'
import type { Packet } from './packet'
import type { PacketsFile } from './packetsFile'
import { NOTE_SCHEMA_VERSION, noteContent, type NoteRecord } from './schema'

const stored = JSON.parse(readFileSync(fileURLToPath(new URL('../../../data/coach/packets/vienna.json', import.meta.url)), 'utf8')) as PacketsFile

/** A fresh copy of the stored packet for `move` played after `line` (SAN, space separated). */
export function viennaPacket(line: string, move: string): Packet {
  const p = stored.packets.find((s) => s.packet.move.san === move && s.packet.move.line.join(' ') === line)
  if (!p) throw new Error(`no stored Vienna packet for ${line} ${move}`)
  return structuredClone(p.packet)
}

/** 1.e4 e5 2.Nc3 Nc6 3.Bc4 */
export const bc4Packet = (): Packet => viennaPacket('e4 e5 Nc3 Nc6', 'Bc4')
/** 1.e4 e5 2.Nc3 Nf6 3.f4 */
export const f4Packet = (): Packet => viennaPacket('e4 e5 Nc3 Nf6', 'f4')

/** A schema-valid note for `packet` with the given sections (hashes filled in). */
export function makeNote(packet: Packet, sections: Partial<Pick<NoteRecord, 'why' | 'idea' | 'watchFor' | 'ifDeviates' | 'commonMistakes' | 'sourceIds'>>): NoteRecord {
  // Deep copy: tests may mutate a note without touching shared fixture sentences.
  const parts = structuredClone(sections)
  const n: NoteRecord = {
    schemaVersion: NOTE_SCHEMA_VERSION,
    positionKey: packet.positionKey,
    move: packet.move.san,
    why: parts.why ?? [],
    idea: parts.idea ?? [],
    watchFor: parts.watchFor ?? [],
    ifDeviates: parts.ifDeviates ?? [],
    commonMistakes: parts.commonMistakes ?? [],
    sourceIds: parts.sourceIds ?? [],
    generator: { model: 'test-fixture', date: '2026-12-25' },
    packet,
    packetHash: packetHash(packet),
    contentHash: '',
    status: 'draft',
  }
  n.contentHash = contentHash(noteContent(n))
  return n
}
