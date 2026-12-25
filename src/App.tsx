import { lazy, Suspense } from 'react'
import { GamePage } from './board/GamePage'
import { Footer } from './Footer'

export const APP_NAME = 'Gambit Grounds'

/**
 * Daily Lines (T-406) is opened with `/?daily`; it loads as its own chunk, so
 * Explorer mode (every other URL) is unchanged. Home and navigation: T-409.
 */
const DailyPage = lazy(() => import('./board/DailyPage').then((m) => ({ default: m.DailyPage })))

export function isDailyUrl(search: string): boolean {
  return new URLSearchParams(search).has('daily')
}

/** The Repertoire screen (T-408) is opened with `/?repertoire`; its own chunk too. */
const RepertoirePage = lazy(() => import('./board/RepertoirePage').then((m) => ({ default: m.RepertoirePage })))

export function isRepertoireUrl(search: string): boolean {
  return new URLSearchParams(search).has('repertoire')
}

export function App() {
  const daily = typeof window !== 'undefined' && isDailyUrl(window.location.search)
  const repertoire = typeof window !== 'undefined' && !daily && isRepertoireUrl(window.location.search)
  return (
    <>
      <main>
        <h1>{APP_NAME}</h1>
        {repertoire ? (
          <Suspense fallback={<p>Loading the repertoire&hellip;</p>}>
            <RepertoirePage />
          </Suspense>
        ) : daily ? (
          <Suspense fallback={<p>Loading Daily Lines&hellip;</p>}>
            <DailyPage />
          </Suspense>
        ) : (
          <GamePage />
        )}
      </main>
      <Footer />
    </>
  )
}
