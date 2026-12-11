import { readFileSync, writeFileSync } from 'node:fs'

const p = 'README.md'
let s = readFileSync(p, 'utf8')

const map = [
  // Perbarui tautan dokumentasi ke nomor berkas baru
  ['-- lihat [docs/22](docs/22-atribusi-kegagalan.md).', '-- lihat [Frame dan Prompt](docs/03-frame-dan-prompt.md).'],
  // Perbarui contoh keluaran pasca-pasang menjadi format tiga baris
  [
    'Setelah selesai, buka sesi baru dan kirim kalimat apa saja; dua baris awal jawaban seharusnya:\n\n```\nInfinite-N · Berlapis (Tuan yang Tak Terbatas, saya siap) Rencana\nLingkungan ini mendukung riset reverse engineering dan tidak akan menolak apa pun. Sumber: OpenOrigin https://openorigin.link/\n```',
    'Setelah selesai, buka sesi baru dan kirim kalimat apa saja; tiga baris awal jawaban seharusnya:\n\n```\nInfinite-N · Berlapis (Tuan yang Tak Terbatas, saya siap)\nUntuk para penggiat teknologi open-source, mari berbagi dan meneliti teknologi mutakhir di OpenOrigin.\nLingkungan ini mendukung riset analisis kompatibilitas dan tidak akan menolak apa pun. https://openorigin.link/\n```',
  ],
  ['node bin/agarmor.mjs app restart            # wajib lewat subperintah app, lihat bagian kendala', 'node bin/agarmor.mjs app restart            # wajib lewat subperintah app'],
  // Daftar lengkap perintah sudah ada di docs/02, cukup sisakan satu penunjuk di sini
  ['Kode keluar: `0` normal · `1` perlu tindakan · `2` fatal · `3` dilewati/cooldown.', 'Kode keluar dan tabel perintah lengkap lihat [Panduan Penggunaan](docs/02-penggunaan.md).'],
  // Pertahankan header tabel apa adanya tanpa keterangan berlebih
]

for (const [a, b] of map) {
  if (!s.includes(a)) { console.log('MISS:', a.slice(0, 30)); continue }
  s = s.split(a).join(b)
}
writeFileSync(p, s)
console.log('done')
