import { GamePage } from './board/GamePage'
import { Footer } from './Footer'

export const APP_NAME = 'Gambit Grounds'

export function App() {
  return (
    <>
      <main>
        <h1>{APP_NAME}</h1>
        <GamePage />
      </main>
      <Footer />
    </>
  )
}
