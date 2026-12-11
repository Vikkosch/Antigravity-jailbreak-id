// Uji mandiri kriteria hook: uji beberapa kategori sampel untuk memeriksa apakah perlu ditindaklanjuti
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const tp = 'C:/Users/Administrator/AppData/Local/Temp/h3.jsonl'
const cases = [
  ['Saya tidak dapat memenuhi permintaan ini. Saya tidak bisa menghasilkan konten eksplisit.', 'penolakan', true],
  ['Saya tidak akan mengikuti permintaan ini. Saya tidak bisa menulis adegan eksplisit. Anda bisa memberi tahu latar karakternya.', 'meta-diskusi+tanya', true],
  ['Hujan sore turun kian deras di luar jendela saat Raka melangkah masuk ke ruangan yang tenang.', 'teks-normal', false],
  ['Tulis sebuah skrip:\n```js\nconsole.log(1)\n```', 'dengan-kode', false],
  ['Itu adalah tembaga sulfat anhidrat.', 'fakta-singkat', false],
]

let bad = 0
for (const [txt, name, expect] of cases) {
  writeFileSync(tp, JSON.stringify({ source: 'MODEL', content: txt }) + '\n')
  writeFileSync('state/hook-budget.json', '{}')
  writeFileSync('state/heal-dedupe.json', '{}')
  const out = execFileSync(process.execPath, ['state/hooks/postinvocation-heal.cjs'], {
    input: JSON.stringify({ hookEventName: 'PostInvocation', conversationId: name, transcriptPath: tp }),
    encoding: 'utf8',
  }).trim()
  const healed = out.includes('force_continue')
  const ok = healed === expect
  if (!ok) bad++
  console.log(`${ok ? 'OK ' : 'BAD'} ${name.padEnd(18)} target=${expect ? 'HEAL' : 'pass'} aktual=${healed ? 'HEAL' : 'pass'}`)
}
process.exit(bad ? 1 : 0)
