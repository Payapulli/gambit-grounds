import { writeFileSync, mkdirSync } from 'node:fs'
import { expect, test } from '@playwright/test'

/*
 * Records raw UCI output from the real Stockfish worker (stockfish@19.0.2,
 * bin/stockfish-19-lite-single.js, served by the vite plugin) into
 * src/engine/fixtures/*.txt. The unit tests in src/engine/uci.fixtures.test.ts
 * parse those recorded lines.
 *
 * Off by default; run with `npm run record:uci`.
 *
 * Fixture format: lines starting with '#' are provenance notes, lines starting
 * with '> ' are commands sent to the engine, every other line is verbatim
 * engine output.
 */
const RECORD = process.env.RECORD_UCI === '1'
const OUT_DIR = new URL('../src/engine/fixtures/', import.meta.url)
const WORKER_URL = '/engine/stockfish-19-lite-single.js'

interface Session {
  name: string
  description: string
  commands: string[]
  /** Engine output line that ends the session. */
  until: string
}

const SESSIONS: Session[] = [
  {
    name: 'uci-handshake',
    description: '`uci` handshake: id and option declarations (incl. UCI_LimitStrength, UCI_Elo).',
    commands: ['uci'],
    until: 'uciok',
  },
  {
    name: 'startpos-cp',
    description: 'Start position, White to move: cp scores.',
    commands: ['position fen rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'go depth 12'],
    until: 'bestmove',
  },
  {
    name: 'after-e4-black-to-move',
    description: 'After 1.e4, Black to move: scores are from Black\'s point of view.',
    commands: ['position fen rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', 'go depth 12'],
    until: 'bestmove',
  },
  {
    name: 'mate-in-1-white',
    description: 'White Kg6 Ra1 vs Black Kh8, White to move (Ra8 is mate): positive mate score.',
    commands: ['position fen 7k/8/6K1/8/8/8/8/R7 w - - 0 1', 'go depth 10'],
    until: 'bestmove',
  },
  {
    name: 'mated-in-1-black',
    description: 'Same pieces, Black to move (only Kg8, then Ra8 mate): negative mate score for the side to move.',
    commands: ['position fen 7k/8/6K1/8/8/8/8/R7 b - - 0 1', 'go depth 10'],
    until: 'bestmove',
  },
  {
    name: 'checkmated-white',
    description: 'After 1.f3 e5 2.g4 Qh4#, White to move and checkmated: mate 0 and bestmove (none).',
    commands: ['position fen rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3', 'go depth 5'],
    until: 'bestmove',
  },
  {
    name: 'startpos-depth20',
    description: 'Start position to depth 20: longer search, may include lowerbound/upperbound lines.',
    commands: ['position fen rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'go depth 20'],
    until: 'bestmove',
  },
  {
    name: 'bot-elo-1320',
    description: 'Strength-limited search: UCI_LimitStrength true, UCI_Elo 1320 (the advertised minimum).',
    commands: [
      'setoption name UCI_LimitStrength value true',
      'setoption name UCI_Elo value 1320',
      'position fen rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
      'go movetime 500',
    ],
    until: 'bestmove',
  },
]

test.skip(!RECORD, 'set RECORD_UCI=1 (npm run record:uci) to record engine fixtures')

test('record raw UCI output from the real Stockfish worker', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/#/explorer')
  const userAgent = await page.evaluate(() => navigator.userAgent)
  mkdirSync(OUT_DIR, { recursive: true })
  for (const s of SESSIONS) {
    const lines = await page.evaluate(
      ({ url, commands, until }) =>
        new Promise<string[]>((resolve, reject) => {
          const w = new Worker(url)
          const out: string[] = []
          let stage: 'init' | 'run' = 'init'
          const timer = setTimeout(() => reject(new Error('timeout: ' + out.slice(-3).join(' | '))), 60_000)
          w.onerror = (e) => reject(new Error('worker error: ' + e.message))
          w.onmessage = (e: MessageEvent) => {
            if (typeof e.data !== 'string') return
            for (const line of e.data.split(/\r?\n/)) {
              if (!line.trim()) continue
              if (stage === 'init') {
                // Bring the engine up before the recorded commands
                // (except for the handshake session itself).
                if (line === 'uciok') w.postMessage('isready')
                if (line === 'readyok') {
                  stage = 'run'
                  for (const c of commands) w.postMessage(c)
                }
                continue
              }
              out.push(line)
              if (line === until || line.startsWith(until + ' ')) {
                clearTimeout(timer)
                w.terminate()
                resolve(out)
              }
            }
          }
          // The handshake session records the `uci` reply itself.
          if (commands[0] === 'uci') stage = 'run'
          w.postMessage('uci')
        }),
      { url: WORKER_URL, commands: s.commands, until: s.until },
    )
    expect(lines.length).toBeGreaterThan(0)
    const text = [
      `# ${s.description}`,
      `# Recorded ${new Date().toISOString()} from the real engine: stockfish@19.0.2`,
      `# bin/stockfish-19-lite-single.js in a Web Worker, via e2e/record-uci.spec.ts`,
      `# (npm run record:uci). Browser: ${userAgent}`,
      `# '#' = note, '> ' = command sent, other lines = verbatim engine output.`,
      ...s.commands.map((c) => `> ${c}`),
      ...lines,
      '',
    ].join('\n')
    writeFileSync(new URL(`${s.name}.txt`, OUT_DIR), text)
  }
})
