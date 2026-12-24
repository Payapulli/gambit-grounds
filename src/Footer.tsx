import './footer.css'

/** This repository (the source offered under GPL-3.0); matches `git remote get-url origin`. */
export const SOURCE_URL = 'https://github.com/Payapulli/gambit-grounds'
/** Stockfish's own licence text (GPL-3.0), from the official Stockfish repository. */
export const STOCKFISH_LICENCE_URL = 'https://github.com/official-stockfish/Stockfish/blob/master/Copying.txt'

export function Footer() {
  return (
    <footer className="site-footer" data-testid="site-footer">
      <p>
        Gambit Grounds is free software, licensed under the GNU General Public License version 3 (GPL-3.0). It comes
        with no warranty.
      </p>
      <p>
        <a href={SOURCE_URL} data-testid="footer-source-link">
          Source code
        </a>
        {' | '}
        <a href={STOCKFISH_LICENCE_URL} data-testid="footer-stockfish-licence-link">
          Stockfish licence (GPL-3.0)
        </a>
        {' | Chess engine: Stockfish.'}
      </p>
    </footer>
  )
}
