// Empat kriteria verifikasi asar untuk host (tinjauan S2): semua harus lolos sebelum mengizinkan --apply
//  1) Konsistensi dataStart (openAsar sudah memvalidasi ketat; di sini memverifikasi ulang hasil kemasan ulang)
//  2) Pembacaan ulang /package.json berhasil di-parse dan versinya sama dengan berkas asli
//  3) Jumlah entri unpacked sama dengan berkas asli, dan setiap entri ada di disk
//  4) Selain modul yang ditulis ulang, seluruh berkas non-unpacked memiliki hash byte identik dengan berkas asli
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { sha256 } from '../../util/fs.mjs'
import { openAsar, readEntry } from './read.mjs'

export function verifyPacked(original, packedPath, { host = null, hostRoot = null, overrides = new Map(), expectVersion = null } = {}) {
  const root = host || hostRoot
  const reasons = []
  const out = { ok: false, reasons }

  let packed
  try { packed = openAsar(packedPath) } catch (e) { reasons.push('open-failed:' + e.message); return out }
  out.stats = { packed: packed.packed.length, unpacked: packed.unpacked.length }

  // 1) Konsistensi header: openAsar sudah memeriksa; cek ulang agar segmen data tidak melampaui ukuran berkas
  if (packed.dataStart >= packed.size) reasons.push('dataStart-out-of-range')

  // 2) package.json
  const pkgBuf = readEntry(packed, '/package.json')
  let version = null
  if (!pkgBuf) reasons.push('package.json-missing')
  else {
    try { version = JSON.parse(pkgBuf.toString('utf8')).version ?? null } catch { reasons.push('package.json-unparsable') }
  }
  if (expectVersion && version && version !== expectVersion) reasons.push('version-changed:' + version)
  out.version = version

  // 3) Jumlah dan keberadaan entri unpacked
  if (packed.unpacked.length !== original.unpacked.length) {
    reasons.push('unpacked-count:' + packed.unpacked.length + '/' + original.unpacked.length)
  }
  const missingOnDisk = []
  for (const e of packed.unpacked) {
    // macOS memakai Resources/ (huruf kapital), Windows memakai resources/; cari keduanya agar aman di volume case-sensitive
    const cands = root
      ? ['Resources', 'resources'].map((d) => join(root, d, 'app.asar.unpacked', ...e.path.split('/').filter(Boolean)))
      : []
    const p = cands.find((c) => existsSync(c)) || cands[0] || null
    if (!p) { missingOnDisk.push(e.path); continue }
    if (!existsSync(p)) missingOnDisk.push(e.path)
  }
  if (missingOnDisk.length) reasons.push('unpacked-missing-on-disk:' + missingOnDisk.length)
  out.missingOnDisk = missingOnDisk.slice(0, 10)

  // 4) Kecocokan byte demi byte untuk berkas yang tidak ditulis ulang
  let mismatch = 0
  for (const e of original.packed) {
    if (overrides.has(e.path)) continue
    const before = readEntry(original, e.path)
    const after = readEntry(packed, e.path)
    if (!after || !before) { mismatch++; continue }
    if (sha256(before) !== sha256(after)) mismatch++
  }
  if (mismatch) reasons.push('bytes-changed:' + mismatch)
  out.mismatch = mismatch

  // Pemeriksaan balik: tidak boleh ada entri tambahan atau hilang secara tak terduga
  if (packed.entries.length !== original.entries.length) {
    reasons.push('entry-count:' + packed.entries.length + '/' + original.entries.length)
  }

  out.ok = reasons.length === 0
  return out
}
