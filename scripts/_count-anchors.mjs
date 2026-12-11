// Alat sementara: menghitung jumlah kemunculan beberapa kandidat jangkar di dalam exe host (needles dibaca dari berkas JSON)
// Penggunaan: node scripts/_count-anchors.mjs <needles.json>
import { readFileSync } from 'node:fs'
import { loadConfig } from '../src/util/paths.mjs'

const cfg = loadConfig()
const t = readFileSync(cfg.binaryPath).toString('latin1')
const needles = JSON.parse(readFileSync(process.argv[2], 'utf8'))
for (const s of needles) {
  let i = -1, n = 0
  while ((i = t.indexOf(s, i + 1)) >= 0) n++
  console.log(String(n).padStart(3), JSON.stringify(s))
}
