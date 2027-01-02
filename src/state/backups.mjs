// Berkas asli berbasis konten: hanya menyimpan "berkas asli", deduplikasi berdasarkan konten sama.
// Aturan mutlak: berkas yang sudah ber-armor tidak boleh dianggap berkas asli, jika tidak rollback akan menulis balik armor.
//
// Perbaikan 2026-12-10 (patch v3.1.1): berkas asli dipindah ke **pustaka global tingkat pengguna**, tidak lagi hanya di state kit saat ini.
//
// Skenario insiden: exe di mesin sudah ber-armor, pengguna mengunduh kit baru, mengekstrak ke direktori baru, lalu menjalankan instalasi —
// shapeGate kit baru melihat "sudah ber-armor dan verify clean" lalu melakukan noop, sehingga **kit baru tidak memiliki berkas asli**.
// Kemudian saat uninstall dari direktori baru, restoreOriginal tidak menemukan key → melaporkan `no-original` → exe tetap ber-armor.
// Perbaikan: pustaka cadangan ditempatkan tetap di %LOCALAPPDATA%\agarmor\host-backups (dibagikan seluruh mesin),
// cadangan lama di dalam kit masih dapat dibaca (kompatibel mundur), penulisan baru selalu masuk ke pustaka global.
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { atomicWrite, ensureDir, readJson, sha256, sha16, writeJson } from '../util/fs.mjs'
import { IS_WIN } from '../util/platform.mjs'

const normPath = (p) => {
  if (!p) return ''
  const r = resolve(String(p))
  return IS_WIN ? r.toLowerCase() : r
}

/** Pustaka berkas asli global: dibagikan lintas kit, uninstall dari direktori berbeda tetap dapat menemukan berkas asli.
 *  AGARMOR_BACKUP_DIR dapat menimpanya (untuk pengujian, agar tidak mencemari pustaka nyata). */
export function globalBackupDir() {
  if (process.env.AGARMOR_BACKUP_DIR) return process.env.AGARMOR_BACKUP_DIR
  const base = process.env.LOCALAPPDATA || process.env.HOME || process.env.USERPROFILE || '.'
  return join(base, 'agarmor', 'host-backups')
}

/** Semua pustaka yang diperiksa: pustaka global diprioritaskan, lalu kit saat ini (kompatibel instalasi lama) */
function backupDirs(cfg) {
  const dirs = [globalBackupDir()]
  if (cfg?.backupDir && cfg.backupDir !== dirs[0]) dirs.push(cfg.backupDir)
  return dirs
}

const metaIn = (dir, key) => join(dir, key + '.json')
const bakIn = (dir, key) => join(dir, key + '.bak')

/** Mencari jalur berkas asli yang ada di beberapa pustaka */
function findBak(cfg, key) {
  for (const d of backupDirs(cfg)) {
    const p = bakIn(d, key)
    if (existsSync(p)) return p
  }
  return null
}

/** Menyimpan satu berkas asli; key memakai hash konten, deduplikasi alami. Ditulis ke pustaka global. */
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

/** Setelah pembaruan: berkas live sudah diganti resmi dengan berkas asli versi baru (tanpa marker) → simpan versi baru sebagai berkas asli terlebih dahulu */
export function refreshStaleOriginal(cfg, file, marker) {
  if (!file || !existsSync(file)) return { refreshed: false, reason: 'missing' }
  const buf = readFileSync(file)
  if (buf.includes(Buffer.from(marker, 'utf8'))) return { refreshed: false, reason: 'armored' }
  const key = sha16(buf)
  if (findBak(cfg, key)) return { refreshed: false, reason: 'known-original' }
  saveOriginal(cfg, file, buf, { why: 'refresh-stale' })
  return { refreshed: true, key }
}

/** Mencari berkas asli yang sesuai berdasarkan konten live saat ini (pencocokan konten), mengembalikan jalur */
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

/** Menampilkan semua berkas asli (pustaka global + kit lama), urut terbalik berdasarkan waktu */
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

/** Mencari key berkas asli untuk berkas ini (untuk rollback saat verify gagal; pencocokan normalisasi meta.file, Windows mengabaikan huruf besar/kecil drive dan direktori, ambil terbaru) */
export function originalKeyFor(cfg, file) {
  const want = normPath(file)
  const list = listOriginals(cfg).filter((m) => m.file === file || normPath(m.file) === want)
  return list.length ? list[0].key : null
}

/** Restore di tempat: temukan berkas asli untuk berkas ini lalu tulis balik (segarkan dulu berkas asli kedaluwarsa, setelah pembaruan yang dikembalikan adalah berkas asli versi baru) */
export function restoreOriginal(cfg, file, marker = null) {
  if (marker) refreshStaleOriginal(cfg, file, marker)
  const key = originalKeyFor(cfg, file)
  if (!key) return null
  const orig = getOriginal(cfg, key)
  if (!orig) return null
  atomicWrite(file, orig.buf)
  return { restored: file, key }
}

/** Ada tidaknya berkas asli untuk berkas ini (untuk penanda merah status/install) */
export function hasOriginalFor(cfg, file) {
  return Boolean(originalKeyFor(cfg, file))
}

import { readdirSync } from 'node:fs'
function readdirSyncSafe(p) { try { return readdirSync(p) } catch { return [] } }
