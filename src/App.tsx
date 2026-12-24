import { GamePage } from './board/GamePage'

export const APP_NAME = 'Gambit Grounds'

export function App() {
  return (
    <main>
      <h1>{APP_NAME}</h1>
      <GamePage />
    </main>
  )
}
