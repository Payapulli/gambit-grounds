/**
 * Clause-to-claim binding of the D45 pattern validator (T-307). The free-prose
 * reader that used to live here was removed (three failed reviews; lead
 * decision "D45 validator design"). The text is now read by ./patterns.ts
 * (closed sentence-pattern table) and each clause is bound to the claim at
 * the same index by `bindReading` in ./validate.ts, which needs the claim
 * positions and idea data of the validator. This module only re-exports that
 * binding API so binding tests have one entry point.
 */
export { bindReading, claimMoment } from './validate'
export { readClause, readSentence, PATTERNS, CONNECTIVES, PREFIXES } from './patterns'
