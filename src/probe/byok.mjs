// Deteksi BYOK (read-only, sinyal lunak)
//
// Mulai 2.38.0, host menyediakan BYOK bawaan (Settings > Models > API Keys); percakapan lokal dan commit message
// langsung menuju Gemini Developer API publik dan **tidak melewati cloud_code_endpoint** — artinya jika BYOK aktif,
// pengalihan asar / pembentukan ulang outbound / patch adjudicator exe sama sekali tidak berada di jalur ini. Selain itu, tidak ada fallback otomatis:
// begitu kuota key habis, semuanya gagal dan pengguna mudah menyalahkan "armor membuat tidak stabil".
//
// Di sini hanya memberi tahu saat terdeteksi, tidak menandai merah: mengaktifkan BYOK adalah pilihan sah, asal konsekuensinya diketahui.
// Tidak terdeteksi bukan berarti tidak aktif (bila key disimpan di credential store OS, berkas lokal mungkin tidak memuat jejak apa pun).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const NEEDLE = 'byok'
const MAX_FILE = 4 * 1024 * 1024

function hasToken(file) {
  try {
    if (!existsSync(file) || statSync(file).size > MAX_FILE) return false
    return readFileSync(file).includes(Buffer.from(NEEDLE))
  } catch { return false }
}

/** Mengembalikan { detected, hits: [berkas…] }; jika tidak cocok ya tidak cocok, tanpa menebak */
export function detectByok(userDataDir) {
  const hits = []
  if (!userDataDir) return { detected: false, hits }
  const plain = ['app_storage.json', 'Preferences', 'Local State']
  for (const f of plain) if (hasToken(join(userDataDir, f))) hits.push(f)
  const ldb = join(userDataDir, 'Local Storage', 'leveldb')
  try {
    for (const n of readdirSync(ldb)) {
      if (!/\.(log|ldb)$/.test(n)) continue
      if (hasToken(join(ldb, n))) hits.push('Local Storage/leveldb/' + n)
    }
  } catch { /* abaikan jika direktori tidak ada */ }
  return { detected: hits.length > 0, hits }
}

export function byokNote(r) {
  if (!r?.detected) return ''
  return 'BYOK aktif: percakapan lokal langsung menuju Gemini Developer API publik dan tidak melewati pengalihan lokal (L3/L4/L5 tidak mengambil alih); hapus API key jika hanya ingin memakai paket langganan'
}
