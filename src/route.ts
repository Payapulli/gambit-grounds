/**
 * Screen routing (T-409). The screen lives in the URL hash so a reload keeps
 * it and the query string (`?testBot`, `?testDate`, ...) is untouched:
 * `#/daily` (default), `#/repertoire`, `#/explorer`, `#/settings`.
 * The older `?daily` and `?repertoire` URLs still work when there is no hash.
 */
export type Route = 'daily' | 'repertoire' | 'explorer' | 'settings'

export const ROUTES: readonly { route: Route; label: string }[] = [
  { route: 'daily', label: 'Daily Lines' },
  { route: 'repertoire', label: 'Repertoire' },
  { route: 'explorer', label: 'Explorer' },
  { route: 'settings', label: 'Settings' },
]

export const routeHref = (r: Route): string => `#/${r}`

export function parseRoute(search: string, hash: string): Route {
  const fromHash = ROUTES.find((x) => hash === routeHref(x.route))
  if (fromHash) return fromHash.route
  const q = new URLSearchParams(search)
  if (q.has('daily')) return 'daily'
  if (q.has('repertoire')) return 'repertoire'
  return 'daily'
}
