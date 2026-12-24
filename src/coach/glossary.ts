/**
 * Glossary (T-208): jargon terms with a sourced definition (data/glossary.json,
 * every entry carries a Wikipedia permalink and a verbatim quote; see the M2
 * Source rules). `splitByTerms` finds the terms in an explanation sentence so
 * the UI can show a definition tooltip. No text is invented here.
 */
import glossaryData from '../../data/glossary.json'

export interface GlossaryEntry {
  term: string
  definition: string
  source: {
    url: string
    quote: string
    accessed: string
    attribution: string
    licence: string
    supports: string
  }
}

export const GLOSSARY: readonly GlossaryEntry[] = glossaryData.terms

export type TextPart = { text: string; entry?: undefined } | { text: string; entry: GlossaryEntry }

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Longest terms first so "pawn break" wins over any shorter term inside it. */
const TERM_RE = new RegExp(
  `\\b(${[...GLOSSARY]
    .sort((a, b) => b.term.length - a.term.length)
    .map((e) => escapeRe(e.term))
    .join('|')})\\b`,
  'gi',
)

/** Split text into plain parts and glossary-term parts (case-insensitive, whole words). */
export function splitByTerms(text: string): TextPart[] {
  const parts: TextPart[] = []
  let last = 0
  for (const m of text.matchAll(TERM_RE)) {
    const at = m.index ?? 0
    if (at > last) parts.push({ text: text.slice(last, at) })
    parts.push({ text: m[0], entry: GLOSSARY.find((e) => e.term === m[0].toLowerCase())! })
    last = at + m[0].length
  }
  if (last < text.length) parts.push({ text: text.slice(last) })
  return parts
}
