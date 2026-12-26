// Generates docs/COACH_SAMPLES.md from data/coach/notes/vienna.json + docs/COACH_AUDIT.md (T-314).
const fs = require('fs')
const notes = JSON.parse(fs.readFileSync('data/coach/notes/vienna.json')).notes
const inp = JSON.parse(fs.readFileSync('data/coach/packets/inputs.json')).sets.vienna
const audit = fs.readFileSync('docs/COACH_AUDIT.md', 'utf8').split('\n')
const sel = [1, 4, 11, 18, 24, 35, 37, 40, 51, 54]
const r2 = {
  37: 'Round 2 re-review (note changed after round 1): PASS. After 6.f3 d5, the d5 pawn and the f6 knight hit e4, which matches the packet line f3 d5 Nxc6 bxc6.',
  40: 'Round 2 re-review (lineIdea regenerated): PASS. Both lineIdea claims hold on the board. Both engine lines contain castling and d5. The "each line" claim is gone.',
}
function sanLine(l) {
  let s = ''
  l.forEach((m, i) => {
    s += (i % 2 == 0 ? `${i / 2 + 1}.` : '') + m + ' '
  })
  return s.trim()
}
let out = `# Coach samples: 10 real notes from the Vienna pilot (T-314)

These are 10 of the 55 notes in \`data/coach/notes/vienna.json\`, copied verbatim (the note fields are unedited). The position is described only by the move sequence from \`data/coach/packets/inputs.json\` and the stored position key (FEN without move counters). The verdict is the one recorded for that note in \`docs/COACH_AUDIT.md\` (the audit row number is given in each heading). Notes with a round 2 re-review are marked.

`
for (const n of sel) {
  const note = notes[n - 1]
  const i = inp[n - 1]
  if (note.positionKey !== i.positionKey || note.move !== i.move) throw new Error('order mismatch ' + n)
  const row = audit.find((l) => l.startsWith(`| ${n} |`))
  const cells = row.split('|').map((s) => s.trim())
  const side = note.positionKey.split(' ')[1] === 'w' ? 'White' : 'Black'
  if (!cells[2].includes(note.move)) throw new Error('audit mismatch ' + n + row)
  out += `## Sample ${sel.indexOf(n) + 1}: ${cells[2]} (audit row ${n})\n\n`
  out += `- Position: after ${sanLine(i.line)}, ${side} to move.\n- FEN (position key): \`${note.positionKey}\`\n- Move: ${note.move}\n- Status in file: ${note.status}\n\n`
  out += `Note text:\n\n- lineIdea: ${note.lineIdea}\n- why: ${note.why}\n- watchFor: ${note.watchFor}\n`
  for (const d of note.ifDeviates || []) out += `- ifDeviates (${d.move}): ${d.text}\n`
  for (const d of note.commonMistakes || []) out += `- commonMistakes (${d.move}): ${d.text}\n`
  if (!(note.ifDeviates || []).length) out += '- ifDeviates: none\n'
  if (!(note.commonMistakes || []).length) out += '- commonMistakes: none\n'
  out += `\nAudit verdict (round 1): **${cells[3]}**. ${cells[4]}\n`
  if (r2[n]) out += `\n${r2[n]}\n`
  out += '\n'
}
fs.writeFileSync('docs/COACH_SAMPLES.md', out.trimEnd() + '\n')

// T-427: five KID and five Caro-Kann samples appended. Verdicts come from the per-opening audit sections
// in docs/COACH_AUDIT.md (batch-level, with the failing note numbers listed there), recorded here per sample.
const extra = [
  {
    set: 'kid',
    title: 'KID',
    file: 'kid',
    n: [2, 13, 17, 23, 74],
    verdict: {
      2: 'Round 1 FAIL (d6 listed as a mistake though only 4 cp worse). Fixed in 2a6c981 (d6 removed). Round 2: PASS.',
      13: 'Round 1 FAIL (Nbd7 called a mistake while worse moves were shown as fine). Fixed (commonMistakes emptied). Round 2: PASS.',
      17: 'Round 1 FAIL ("opens the long diagonal" is false, the e5 pawn blocks it). Fixed (claim removed). Round 2: PASS.',
      23: 'Round 1 FAIL (shared lineIdea said c5 keeps the long diagonal open, but Nf6 blocks it). Fixed (sentence removed). Round 2: PASS.',
      74: 'Round 1 FAIL (wording: "cxd4 opens the c-file" is loose). Fixed ("After cxd4 and cxd4, the c-file is open."). Round 2: PASS.',
    },
  },
  {
    set: 'caro-kann',
    title: 'Caro-Kann',
    file: 'caro-kann',
    n: [5, 12, 17, 27, 41],
    verdict: {
      5: 'Round 1: PASS (no change needed).',
      12: 'Round 1 FAIL (ifDeviates "It" bound to the wrong move). Fixed (cxd4 share stated first). Round 2: PASS.',
      17: 'Round 1 FAIL (false: "your queen checks the king on e1" after 5.c3 blocks). Fixed. Round 2: PASS.',
      27: 'Round 1: PASS, with an optional wording nit applied ("takes space"). Round 2: PASS.',
      41: 'Round 1: PASS, with an optional wording nit applied (g7 and h6 open, e7 still blocks the long diagonal). Round 2: PASS.',
    },
  },
]
let more = ''
for (const e of extra) {
  const en = JSON.parse(fs.readFileSync(`data/coach/notes/${e.file}.json`)).notes
  const ei = JSON.parse(fs.readFileSync('data/coach/packets/inputs.json')).sets[e.set]
  more += `\n# ${e.title} samples (T-427)\n\nFive of the ${en.length} notes in \`data/coach/notes/${e.file}.json\`, copied verbatim. Note numbers are the 1-based order in the file (\`npm run notes:dump -- ${e.set} <from> <to>\`). The verdict is taken from the ${e.title} section of \`docs/COACH_AUDIT.md\`.\n\n`
  e.n.forEach((n, k) => {
    const note = en[n - 1]
    const i = ei[n - 1]
    if (note.positionKey !== i.positionKey || note.move !== i.move) throw new Error('order mismatch ' + e.set + n)
    const side = note.positionKey.split(' ')[1] === 'w' ? 'White' : 'Black'
    more += `## ${e.title} sample ${k + 1}: ${note.move} (note ${n})\n\n- Position: after ${sanLine(i.line)}, ${side} to move.\n- FEN (position key): \`${note.positionKey}\`\n- Move: ${note.move}\n- Status in file: ${note.status}\n\nNote text:\n\n- lineIdea: ${note.lineIdea}\n- why: ${note.why}\n- watchFor: ${note.watchFor}\n`
    for (const d of note.ifDeviates || []) more += `- ifDeviates (${d.move}): ${d.text}\n`
    for (const d of note.commonMistakes || []) more += `- commonMistakes (${d.move}): ${d.text}\n`
    if (!(note.ifDeviates || []).length) more += '- ifDeviates: none\n'
    if (!(note.commonMistakes || []).length) more += '- commonMistakes: none\n'
    more += `\nAudit verdict: ${e.verdict[n]}\n\n`
  })
}
fs.appendFileSync('docs/COACH_SAMPLES.md', more.trimEnd() + '\n')
