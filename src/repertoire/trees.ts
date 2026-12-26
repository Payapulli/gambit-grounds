/**
 * Loads the committed line trees (data/repertoire/<id>.tree.json) of every
 * opening in data/repertoire/openings.json. The trees are large, so each is
 * its own lazily loaded chunk: Explorer mode never loads them.
 */
import { REPERTOIRE_OPENINGS } from './openings'
import type { LineTree, RepertoireEngineRecord } from './types'

const TREE_FILES = import.meta.glob<{ default: unknown }>('../../data/repertoire/*.tree.json')
const ENGINE_FILES = import.meta.glob<{ default: unknown }>('../../data/repertoire/*.engine.json')

/**
 * The recorded engine data of one opening (data/repertoire/<id>.engine.json),
 * lazily loaded; null when the opening has none (T-601: the other playable
 * moves after a miss then list explorer moves only).
 */
export async function loadRepertoireEngine(openingId: string): Promise<Pick<RepertoireEngineRecord, 'positions'> | null> {
  const load = ENGINE_FILES[`../../data/repertoire/${openingId}.engine.json`]
  if (!load) return null
  return (await load()).default as RepertoireEngineRecord
}

/** The trees in openings.json order; throws when an opening has no committed tree or the tree belongs to another opening. */
export async function loadRepertoireTrees(): Promise<LineTree[]> {
  return Promise.all(
    REPERTOIRE_OPENINGS.map(async (o) => {
      const load = TREE_FILES[`../../data/repertoire/${o.id}.tree.json`]
      if (!load) throw new Error(`no line tree for opening ${o.id}`)
      const tree = (await load()).default as LineTree
      if (tree.opening.id !== o.id) throw new Error(`tree file of ${o.id} holds ${tree.opening.id}`)
      return tree
    }),
  )
}
