import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const root = '.'

// Dari terpanjang ke terpendek: ganti string yang memuat nama penulis/repo terlebih dahulu, lalu istilah lepas
const MAP = [
  ['antigravity-armor-break', 'implementasi awal B'],
  ['antigravity-armor', 'implementasi awal A'],
  ['agy-studio', 'shell produk awal'],
  ['susu-antigravity-break', 'paket eksternal'],
  ['antigravity-break v4.5', 'paket eksternal'],
  ['91 MEMBER v4.5', 'spesifikasi eksekusi'],
  ['coldbrew-breakout', 'plugin spesifikasi eksekusi'],
  ['(JeffYu55 / pengembang lanjutan)', ''],
  ['JeffYu55', ''],
  ['minglong142857-web', ''],
  ['cqqybrn', ''],
  ['dsh-armor', 'kumpulan patch host'],
  ['dsh-purge', 'kumpulan patch lama'],
  ['tiga referensi', 'pendekatan sebelumnya'],
  ['tiga repo', 'implementasi terdahulu'],
  ['paket referensi', 'paket eksternal'],
  ['proyek referensi', 'implementasi awal'],
  ['implementasi referensi', 'implementasi terdahulu'],
  ['tabel referensi', 'tabel bawaan'],
  ['paket susu', 'paket eksternal'],
  ['susu', 'paket eksternal'],
]

const files = []
const walk = (d) => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    if (/node_modules|state|logs|dist|\.git/.test(e.name)) continue
    const p = join(d, e.name)
    if (e.isDirectory()) { walk(p); continue }
    if (/\.(md|txt|ps1)$/i.test(e.name)) files.push(p)
  }
}
walk(root)
files.push(join(root, 'README.md'), join(root, 'PANDUAN.txt'), join(root, 'install.ps1'))

const touched = []
for (const p of new Set(files)) {
  let t
  try { t = readFileSync(p, 'utf8') } catch { continue }
  const before = t
  for (const [a, b] of MAP) t = t.split(a).join(b)
  if (t === before) continue
  writeFileSync(p, t)
  touched.push(p.replace(root + '/', ''))
}
console.log('Berkas yang diubah:\n' + touched.join('\n'))
