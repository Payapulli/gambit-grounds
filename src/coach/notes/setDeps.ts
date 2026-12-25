/**
 * Packet dependencies of one set (T-315): the set's own explorer snapshot, its
 * own ideas and line notes, and its scope rule. Takes the data as arguments
 * (parsed JSON), so it runs in vitest (data read with fs), in the notes:packets
 * page (data passed in by the Playwright spec) and in unit tests with a small
 * fixture alike. Build time only.
 */
import { ExplorerBook, type ExplorerSnapshot } from '../../openings/explorer'
import type { IdeasFile } from '../../ideas/schema'
import { validateIdeasFile } from '../../ideas/validate'
import type { PacketDeps } from './packet'
import { computeScope, scopeInputs, subEntryPositionKeys, type Scope, type ScopeInput, type Snapshot } from './scope'
import type { SetRule } from './sets'

export interface SetDeps {
  deps: PacketDeps
  scope: Scope
  /** The packet inputs of the set (one per position and note move). */
  inputs: ScopeInput[]
}

/**
 * `snapshot` is the parsed data/raw/explorer/masters-<x>.json, `ideasData` the
 * parsed data/ideas/<x>.json (validated here; an invalid file throws).
 */
export function setDeps(snapshot: unknown, ideasData: unknown, rule: SetRule): SetDeps {
  const r = validateIdeasFile(ideasData)
  if (!r.ok) throw new Error(`ideas file is invalid: ${r.errors.join('; ')}`)
  const file = r.file as IdeasFile
  const scope = computeScope(snapshot as Snapshot, rule)
  return {
    deps: {
      explorer: new ExplorerBook([snapshot as ExplorerSnapshot]),
      ideas: file.ideas,
      lineNotes: file.lineNotes,
      rule: { altMinGames: rule.altMinGames, maxAlternatives: rule.maxAlternatives },
      alternativesAt: new Set(subEntryPositionKeys(scope)),
    },
    scope,
    inputs: scopeInputs(scope),
  }
}
