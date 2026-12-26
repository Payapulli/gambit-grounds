import { CURRENT_SCHEMA_VERSION } from './types'

/** One step of the ordered migration list: document of version `from` -> `to`. */
export interface Migration {
  from: number
  to: number
  migrate: (doc: Record<string, unknown>) => Record<string, unknown>
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * v0 (pre-release shape): attempts used {opening, item, move, expected, result, ts},
 * the streak was a bare number, and there were no ratings or sessions.
 * v1: the documented ProgressDocument.
 */
function v0ToV1(doc: Record<string, unknown>): Record<string, unknown> {
  const oldAttempts = Array.isArray(doc.attempts) ? doc.attempts : []
  const attempts = oldAttempts.map((a) => {
    const o = isObject(a) ? a : {}
    return {
      openingId: o.opening,
      itemKey: o.item,
      movePlayed: o.move,
      expected: o.expected,
      result: o.result,
      timestamp: o.ts,
    }
  })
  const n = typeof doc.streak === 'number' ? doc.streak : 0
  return {
    schemaVersion: 1,
    attempts,
    items: isObject(doc.items) ? doc.items : {},
    ratings: { overall: { rating: 1000, attempted: 0 }, openings: {} },
    session: null,
    streak: { current: n, longest: n, lastCompletedDate: null },
  }
}

/**
 * v1 -> v2 (T-405): the daily session changed shape (per-opening planned paths
 * with a target length, per-opening attempt counters). A v1 session holds
 * neither the planned moves nor the target lengths, so it cannot be converted
 * faithfully: it is dropped (`session: null`) and today's session is planned
 * again at the next open. Everything else is unchanged.
 */
function v1ToV2(doc: Record<string, unknown>): Record<string, unknown> {
  return { ...doc, session: null }
}

/** v2 -> v3 (T-501): adds the empty importedGames section; every other field is untouched. */
function v2ToV3(doc: Record<string, unknown>): Record<string, unknown> {
  return { ...doc, importedGames: { username: '', lastImport: '', games: [] } }
}

/** Ordered by `from`; each step must lead to the next one's `from`. */
export const MIGRATIONS: readonly Migration[] = [
  { from: 0, to: 1, migrate: v0ToV1 },
  { from: 1, to: 2, migrate: v1ToV2 },
  { from: 2, to: 3, migrate: v2ToV3 },
]

export type MigrationResult = { ok: true; doc: Record<string, unknown> } | { ok: false; error: string }

/**
 * Runs every migration needed to bring a document to `target`. `subject`
 * names the document in error messages: 'stored progress' (the default, data
 * loaded from the browser) or 'the imported file' (exportImport.ts), so an
 * import error never talks about stored data.
 */
export function migrateDocument(
  raw: unknown,
  migrations: readonly Migration[] = MIGRATIONS,
  target: number = CURRENT_SCHEMA_VERSION,
  subject: string = 'stored progress',
): MigrationResult {
  if (!isObject(raw)) return { ok: false, error: `${subject} is not an object` }
  let doc = raw
  const declared = doc.schemaVersion
  if (typeof declared !== 'number' || !Number.isInteger(declared)) {
    return { ok: false, error: `${subject} has no valid schemaVersion` }
  }
  let version: number = declared
  if (version > target) {
    return { ok: false, error: `${subject} is from a newer version of the app (schema ${version}, this app reads up to ${target})` }
  }
  while (version < target) {
    const step = migrations.find((m) => m.from === version)
    if (!step) return { ok: false, error: `no migration from version ${version}` }
    doc = { ...step.migrate(doc), schemaVersion: step.to }
    version = step.to
  }
  return { ok: true, doc }
}
