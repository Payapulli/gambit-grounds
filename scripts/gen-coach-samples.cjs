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
