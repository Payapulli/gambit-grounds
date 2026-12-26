/**
 * Screen routing (T-409). The screen lives in the URL hash so a reload keeps
 * it and the query string (`?testBot`, `?testDate`, ...) is untouched:
 * `#/daily` (default), `#/repertoire`, `#/explorer`, `#/settings`.
 * The older `?daily` and `?repertoire` URLs still work when there is no hash.
 */
export type Route = 'daily' | 'repertoire' | 'gaps' | 'explorer' | 'settings'

export const ROUTES: readonly { route: Route; label: string }[] = [
  { route: 'daily', label: 'Daily Lines' },
  { route: 'repertoire', label: 'Repertoire' },
  { route: 'gaps', label: 'Games and gaps' },
  { route: 'explorer', label: 'Explorer' },
  { route: 'settings', label: 'Settings' },
]

export const routeHref = (r: Route): string => `#/${r}`

export function parseRoute(search: string, hash: string): Route {
  const path = hash.split('?')[0] // `#/explorer?line=...` is still the Explorer
  const fromHash = ROUTES.find((x) => path === routeHref(x.route))
  if (fromHash) return fromHash.route
  const q = new URLSearchParams(search)
  if (q.has('daily')) return 'daily'
  if (q.has('repertoire')) return 'repertoire'
  if (q.has('gaps')) return 'gaps'
  return 'daily'
}

/** Explorer link (T-506) for a line of SAN moves and the user's colour; `+` and `#` in SAN are encoded. */
export function explorerLineHref(moves: readonly string[], side: 'white' | 'black'): string {
  return `${routeHref('explorer')}?line=${encodeURIComponent(moves.join(','))}&side=${side}`
}

/**
 * Explorer deep link (T-506): `#/explorer?line=e4,e5,Nc3,Nf6&side=white`.
 *  - `line`: comma-separated SAN moves played from the start position (White's
 *    first move first). Castling is `O-O` / `O-O-O`. At most MAX_LINE_PLIES.
 *  - `side`: `white` or `black`, the user's colour. If missing, the user plays
 *    the side to move after the line, so the next move is theirs.
 * The Explorer opens with the line played, the move list filled and the board
 * at the last move. Bot replies keep the user's saved setting; if the line
 * leaves the bot's turn and replies are on, the bot replies as usual.
 * Legality is checked by the chess rules code (GameSession.loadLine), not here:
 * this parser only checks the shape. A bad `line` or `side`, or an illegal
 * move, falls back to the start position with a short notice.
 */
export const MAX_LINE_PLIES = 200

export type ExplorerLink =
  | { kind: 'none' } // plain `#/explorer`: leave the Explorer as it is
  | { kind: 'line'; sans: string[]; side: 'w' | 'b' | null }
  | { kind: 'invalid' }

const SAN_SHAPE = /^[A-Za-z][A-Za-z0-9=+#x-]{1,9}$/

export function parseExplorerLink(hash: string): ExplorerLink {
  const q = hash.indexOf('?')
  if (q < 0 || hash.slice(0, q) !== routeHref('explorer')) return { kind: 'none' }
  const params = new URLSearchParams(hash.slice(q + 1))
  if (!params.has('line') && !params.has('side')) return { kind: 'none' }
  const raw = params.get('line')
  if (raw === null || raw.trim() === '') return { kind: 'invalid' }
  const sans = raw.split(',').map((t) => t.trim())
  if (sans.length > MAX_LINE_PLIES || !sans.every((t) => SAN_SHAPE.test(t))) return { kind: 'invalid' }
  const s = params.get('side')
  if (s !== null && s !== 'white' && s !== 'black') return { kind: 'invalid' }
  return { kind: 'line', sans, side: s === null ? null : s === 'white' ? 'w' : 'b' }
}
