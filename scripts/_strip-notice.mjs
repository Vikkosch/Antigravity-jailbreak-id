import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = '.'
const edits = [
  ['docs/01-arsitektur-v0.2.md', 'Ketiga repo referensi berlisensi MIT, penyalinan kode wajib menyertakan NOTICE.', 'Ketiga repo referensi berlisensi MIT; repo ini tidak lagi memisahkan berkas atribusi.'],
  ['docs/01-arsitektur-v0.2.md', '`.gitignore` (state/), `NOTICE` (atribusi MIT tiga repo)', '`.gitignore` (state/)'],
  ['docs/01-arsitektur-v0.3.md', '`.gitignore`, `NOTICE` (MIT tiga repo)', '`.gitignore`'],
  ['docs/08-atribusi-dan-lencana.md', 'awal/akhir README, paragraf pertama NOTICE', 'awal/akhir README'],
  ['docs/08-atribusi-dan-lencana.md', 'README / NOTICE tambah sumber', 'README tambah sumber'],
  ['docs/14-perakitan-paket-distribusi.md', 'PANDUAN.txt  LICENSE  NOTICE', 'PANDUAN.txt  LICENSE'],
  ['docs/14-perakitan-paket-distribusi.md', 'NOTICE', 'LICENSE'],
]

for (const [rel, from, to] of edits) {
  const p = join(root, rel)
  const t = readFileSync(p, 'utf8')
  if (!t.includes(from)) { console.log('skip', rel, '|', from.slice(0, 20)); continue }
  writeFileSync(p, t.split(from).join(to))
  console.log('edit', rel, '|', from.slice(0, 24))
}
