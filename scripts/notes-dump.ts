/**
 * scripts/notes-dump: `npm run notes:dump -- <set> [from] [to]` (T-425).
 * Prints a compact, read-only summary of the fact packets in
 * data/coach/packets/<set>.json (one block per packet, numbered from 1 in file
 * order, positions numbered P1.. in first-appearance order) so a note writer or
 * reviewer can read the engine evals, explorer shares, alternatives, move facts
 * and attached ideas without opening the 700 kB file. Evals are shown from the
 * note side's view (positive = good for the side that plays the note move) next
 * to the D46 band word. Writes nothing.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Chess } from 'chess.js'

type Cp = { cp?: number; mate?: number }
const set = process.argv[2]
if (!set || !/^[a-z0-9-]+$/.test(set)) {
  console.error('usage: npm run notes:dump -- <set> [from] [to]')
  process.exit(2)
}
const from = Number(process.argv[3] ?? 1)
const to = Number(process.argv[4] ?? 1e9)
const path = fileURLToPath(new URL(`../data/coach/packets/${set}.json`, import.meta.url))
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const file = JSON.parse(readFileSync(path, 'utf8')) as { packets: Array<{ move: string; positionKey: string; packet: any }> }

const band = (v: number | undefined): string => {
  if (v === undefined) return '?'
  const a = Math.abs(v)
  const who = v > 0 ? 'you' : 'opp'
  if (a < 30) return 'equal'
  if (a < 80) return `slightly better for ${who}`
  if (a < 200) return `clearly better for ${who}`
  return `big advantage for ${who}`
}
const fmt = (e: Cp | undefined, sign: number): string => {
  if (!e) return '?'
  if (e.mate !== undefined) return `mate ${e.mate * sign}`
  const v = (e.cp ?? 0) * sign
  return `${v} (${band(v)})`
}
const posIndex = new Map<string, number>()
file.packets.forEach((p) => {
  if (!posIndex.has(p.positionKey)) posIndex.set(p.positionKey, posIndex.size + 1)
})

const numbered = (startFen: string, moves: string[]): string => {
  const c = new Chess(startFen)
  const out: string[] = []
  for (const m of moves) {
    const n = c.moveNumber()
    if (c.turn() === 'w') out.push(`${n}.${m}`)
    else out.push(out.length === 0 ? `${n}...${m}` : m)
    try {
      c.move(m)
    } catch {
      out.push('(illegal)')
      break
    }
  }
  return out.join(' ')
}

file.packets.forEach((entry, i) => {
  const k = i + 1
  if (k < from || k > to) return
  const p = entry.packet
  const side = p.move.side === 'white' ? 1 : -1
  const total = p.explorer.total as number
  const ex = (san: string) => (p.explorer.moves as Array<{ san: string; games: number }>).find((m) => m.san === san)
  const share = (san: string) => {
    const m = ex(san)
    return m ? `${m.games}g ${((100 * m.games) / total).toFixed(1)}%` : 'not in explorer'
  }
  const most = (p.explorer.moves as Array<{ san: string; games: number }>).reduce((a, b) => (b.games > a.games ? b : a))
  console.log(`\n=== #${k} P${posIndex.get(entry.positionKey)} ${numbered('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', p.move.line)} | total ${total}`)
  console.log(`MOVE ${p.move.san} (${p.move.side}) rank ${p.move.engineRank} | ${share(p.move.san)}${most.san === p.move.san ? ' MOST POPULAR' : ''} | packetHash ${entry.packetHash ?? ''}`)
  console.log(`fenBefore ${p.move.fenBefore}`)
  console.log(`fenAfter  ${p.move.fenAfter}`)
  console.log(`opening after: ${p.opening.after?.eco} ${p.opening.after?.name}`)
  console.log('ENGINE BEFORE (rank: move eval):')
  ;(p.eval.before.lines as Array<{ san: string; score: Cp; pv: string[] }>).forEach((l, r) =>
    console.log(`  ${r + 1}: ${l.san} ${fmt(l.score, side)} | ${numbered(p.move.fenBefore, l.pv.slice(0, 8))}`),
  )
  console.log('ENGINE AFTER (opponent replies):')
  ;(p.eval.after.lines as Array<{ san: string; score: Cp; pv: string[] }>).forEach((l) =>
    console.log(`  ${l.san} ${fmt(l.score, side)} | ${numbered(p.move.fenAfter, l.pv.slice(0, 8))}`),
  )
  console.log('ALTERNATIVES:')
  ;(p.alternatives as Array<{ san: string; eval: Cp; engineRank: number | null; line: string[] }>).forEach((a) =>
    console.log(`  ${a.san} rank ${a.engineRank} ${fmt(a.eval, side)} ${share(a.san)} | ${numbered(p.move.fenBefore, a.line.slice(0, 8))}`),
  )
  console.log(`moveFacts: ${JSON.stringify(p.moveFacts)}`)
  console.log(`moveCaptureThreats: ${JSON.stringify(p.moveCaptureThreats)}`)
  const a = p.board.after
  console.log(`after: pins ${JSON.stringify(a.pins)} files ${JSON.stringify(a.files)} hanging ${JSON.stringify(a.hanging)}`)
  console.log(`after pawnBreaks: ${JSON.stringify(a.pawnBreaks)}`)
  const ideaIds = [...(p.ideas.before ?? []), ...(p.ideas.after ?? [])].map((x: { id: string; onPlanMove?: boolean; offPlanMove?: boolean }) => `${x.id}${x.onPlanMove ? '(on)' : ''}${x.offPlanMove ? '(off)' : ''}`)
  console.log(`ideas: ${ideaIds.join(', ')} lineNote ${JSON.stringify(p.ideas.lineNoteBefore)} ${JSON.stringify(p.ideas.lineNoteAfter)}`)
  for (const s of p.internal?.sources ?? []) console.log(`  source ${s.ownerId}: "${s.quote}"`)
})
