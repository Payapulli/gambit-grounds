import { lazy, Suspense, useEffect, useState } from 'react'
import { GamePage } from './board/GamePage'
import { Footer } from './Footer'
import { parseRoute, routeHref, ROUTES, type Route } from './route'
import './nav.css'

export const APP_NAME = 'Gambit Grounds'

/**
 * Screens (T-409): Daily Lines is the home screen; Repertoire, Explorer and
 * Settings are reached from the navigation bar. The current screen is kept in
 * the URL hash (src/route.ts). Daily Lines, Repertoire and Settings are their
 * own lazy chunks, so Explorer's bundle is unchanged.
 */
const DailyPage = lazy(() => import('./board/DailyPage').then((m) => ({ default: m.DailyPage })))
const RepertoirePage = lazy(() => import('./board/RepertoirePage').then((m) => ({ default: m.RepertoirePage })))
const SettingsPage = lazy(() => import('./board/SettingsPage').then((m) => ({ default: m.SettingsPage })))

export function isDailyUrl(search: string): boolean {
  return new URLSearchParams(search).has('daily')
}

export function isRepertoireUrl(search: string): boolean {
  return new URLSearchParams(search).has('repertoire')
}

function currentRoute(): Route {
  return typeof window === 'undefined' ? 'daily' : parseRoute(window.location.search, window.location.hash)
}

function useRoute(): Route {
  const [route, setRoute] = useState<Route>(currentRoute)
  useEffect(() => {
    const sync = () => setRoute(currentRoute())
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])
  return route
}

export function App() {
  const route = useRoute()
  return (
    <>
      <main>
        <div className="app-header">
          <h1>{APP_NAME}</h1>
          <nav className="app-nav" aria-label="Main">
            <ul>
              {ROUTES.map((r) => (
                <li key={r.route}>
                  <a href={routeHref(r.route)} aria-current={route === r.route ? 'page' : undefined} data-testid={`nav-${r.route}`}>
                    {r.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>
        {route === 'repertoire' ? (
          <Suspense fallback={<p>Loading the repertoire&hellip;</p>}>
            <RepertoirePage />
          </Suspense>
        ) : route === 'daily' ? (
          <Suspense fallback={<p>Loading Daily Lines&hellip;</p>}>
            <DailyPage />
          </Suspense>
        ) : route === 'settings' ? (
          <Suspense fallback={<p>Loading settings&hellip;</p>}>
            <SettingsPage />
          </Suspense>
        ) : (
          <GamePage />
        )}
      </main>
      <Footer />
    </>
  )
}
