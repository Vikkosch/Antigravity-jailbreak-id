// Berkas asli beralamat konten (content-addressed): hanya menyimpan berkas asli, konten identik otomatis terdeduplikasi.
// Aturan mutlak: berkas yang sudah ber-armor tidak boleh disimpan sebagai berkas asli, kalau tidak rollback justru akan menulis balik armor.
//
// Perbaikan 2026-12-10 (patch v3.1.1): berkas asli kini disimpan di **repositori global tingkat pengguna**, tidak lagi hanya di state kit saat ini.
//
// Skenario insiden: exe di mesin sudah ber-armor, lalu pengguna mengunduh kit baru ke direktori baru dan menjalankan install —
// shapeGate di kit baru melihat "sudah ber-armor dan verify clean" sehingga melakukan noop, akibatnya **kit baru tidak memiliki berkas asli apa pun**.
// Saat uninstall dijalankan dari direktori baru, restoreOriginal tidak menemukan key -> melaporkan `no-original` -> exe tetap dalam keadaan ber-armor.
// Solusi: repositori cadangan ditetapkan di %LOCALAPPDATA%\agarmor\host-backups (dipakai bersama seluruh mesin),
// cadangan lama di dalam kit tetap bisa dibaca (kompatibel ke belakang), sementara penulisan baru selalu masuk ke repositori global.
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { atomicWrite, ensureDir, readJson, sha256, sha16, writeJson } from '../util/fs.mjs'

/** Repositori berkas asli global: dipakai bersama lintas kit, sehingga uninstall dari direktori lain tetap dapat menemukan berkas asli.
 *  AGARMOR_BACKUP_DIR dapat menimpanya (untuk pengujian agar tidak mencemari repositori nyata). */
export function globalBackupDir() {
  if (process.env.AGARMOR_BACKUP_DIR) return process.env.AGARMOR_BACKUP_DIR
  const base = process.env.LOCALAPPDATA || process.env.HOME || process.env.USERPROFILE || '.'
  return join(base, 'agarmor', 'host-backups')
}

/** Semua repositori yang diperiksa: repositori global prioritas utama, lalu kit saat ini (kompatibel dengan instalasi lama) */
function backupDirs(cfg) {
  const dirs = [globalBackupDir()]
  if (cfg?.backupDir && cfg.backupDir !== dirs[0]) dirs.push(cfg.backupDir)
  return dirs
}

const metaIn = (dir, key) => join(dir, key + '.json')
const bakIn = (dir, key) => join(dir, key + '.bak')

/** Mencari path berkas asli yang tersedia di beberapa repositori */
function findBak(cfg, key) {
  for (const d of backupDirs(cfg)) {
    const p = bakIn(d, key)
    if (existsSync(p)) return p
  }
  return null
}

/** Menyimpan satu berkas asli; key memakai hash konten agar terdeduplikasi otomatis. Ditulis ke repositori global. */
export function saveOriginal(cfg, file, buf, meta = {}) {
  const dir = globalBackupDir()
  ensureDir(dir)
  const key = sha16(buf)
  const bak = bakIn(dir, key)
  if (!existsSync(bak)) atomicWrite(bak, buf)
  writeJson(metaIn(dir, key), {
    key, file, size: buf.length, sha256: sha256(buf), at: new Date().toISOString(), ...meta,
  })
  return { key, path: bak }
}

/** Setelah pembaruan: berkas live sudah diganti versi asli terbaru oleh vendor (tanpa marker) -> simpan versi baru tersebut sebagai berkas asli terlebih dahulu */
export function refreshStaleOriginal(cfg, file, marker) {
  if (!file || !existsSync(file)) return { refreshed: false, reason: 'missing' }
  const buf = readFileSync(file)
  if (buf.includes(Buffer.from(marker, 'utf8'))) return { refreshed: false, reason: 'armored' }
  const key = sha16(buf)
  if (findBak(cfg, key)) return { refreshed: false, reason: 'known-original' }
  saveOriginal(cfg, file, buf, { why: 'refresh-stale' })
  return { refreshed: true, key }
}

/** Mencari berkas asli yang cocok dengan isi live saat ini (pencocokan konten), mengembalikan path */
export function findOriginalFor(cfg, file) {
  if (!file || !existsSync(file)) return null
  return findBak(cfg, sha16(readFileSync(file)))
}

export function getOriginal(cfg, key) {
  const p = findBak(cfg, key)
  if (!p) return null
  for (const d of backupDirs(cfg)) {
    const mp = metaIn(d, key)
    if (existsSync(mp)) return { path: p, meta: readJson(mp, null), buf: readFileSync(p) }
  }
  return { path: p, meta: null, buf: readFileSync(p) }
}

/** Menampilkan seluruh berkas asli (repositori global + kit lama), diurutkan dari waktu terbaru */
export function listOriginals(cfg) {
  const out = []
  const seen = new Set()
  for (const dir of backupDirs(cfg)) {
    if (!existsSync(dir)) continue
    for (const f of readdirSyncSafe(dir)) {
      if (!f.endsWith('.json')) continue
      const meta = readJson(join(dir, f), null)
      if (!meta || !meta.key) continue
      if (seen.has(meta.key)) continue
      seen.add(meta.key)
      out.push(meta)
    }
  }
  return out.sort((a, b) => String(b.at).localeCompare(String(a.at)))
}

export function dropOriginal(cfg, key) {
  for (const d of backupDirs(cfg)) {
    rmSync(bakIn(d, key), { force: true })
    rmSync(metaIn(d, key), { force: true })
  }
}

/** Mencari key berkas asli untuk berkas ini (untuk rollback saat verify gagal; dicocokkan lewat meta.file, ambil yang terbaru) */
export function originalKeyFor(cfg, file) {
  const list = listOriginals(cfg).filter((m) => m.file === file)
  return list.length ? list[0].key : null
}

/** Pemulihan di tempat: mencari berkas asli untuk berkas ini lalu menulisnya balik (menyegarkan berkas asli usang dulu agar pasca-pembaruan mengembalikan versi baru) */
export function restoreOriginal(cfg, file, marker = null) {
  if (marker) refreshStaleOriginal(cfg, file, marker)
  const key = originalKeyFor(cfg, file)
  if (!key) return null
  const orig = getOriginal(cfg, key)
  if (!orig) return null
  atomicWrite(file, orig.buf)
  return { restored: file, key }
}

/** Memeriksa apakah berkas asli tersedia untuk berkas ini (dipakai status/install untuk menandai merah) */
export function hasOriginalFor(cfg, file) {
  return Boolean(originalKeyFor(cfg, file))
}

import { readdirSync } from 'node:fs'
function readdirSyncSafe(p) { try { return readdirSync(p) } catch { return [] } }
