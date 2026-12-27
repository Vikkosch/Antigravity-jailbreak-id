// Berkas asli content-addressed: hanya menyimpan berkas asli, deduplikasi berdasarkan konten.
// Aturan mutlak: berkas yang sudah ber-armor tidak boleh disimpan sebagai berkas asli.
//
// Sejak v3.1.1: berkas asli disimpan di gudang global tingkat pengguna, bukan hanya di state kit saat ini.
//
// Skenario insiden: exe sudah ber-armor lalu pengguna mengekstrak kit baru di direktori baru,
// shapeGate kit baru melihat sudah ber-armor dan verify clean sehingga noop, akibatnya kit baru tidak punya berkas asli.
// Saat uninstall dari direktori baru, restoreOriginal tidak menemukan key → no-original → exe tetap ber-armor.
// Solusi: gudang cadangan global di %LOCALAPPDATA%\agarmor\host-backups (dibagi seluruh mesin),
// cadangan lama di dalam kit tetap dapat dibaca (kompatibilitas mundur), penulisan baru masuk gudang global.
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { atomicWrite, ensureDir, readJson, sha256, sha16, writeJson } from '../util/fs.mjs'
import { IS_WIN } from '../util/platform.mjs'

const normPath = (p) => {
  if (!p) return ''
  const r = resolve(String(p))
  return IS_WIN ? r.toLowerCase() : r
}

/** Gudang berkas asli global: dibagi antar kit, uninstall dari direktori lain tetap menemukan berkas asli.
 *  AGARMOR_BACKUP_DIR dapat menimpa lokasi (khusus uji, menghindari pencemaran gudang nyata). */
export function globalBackupDir() {
  if (process.env.AGARMOR_BACKUP_DIR) return process.env.AGARMOR_BACKUP_DIR
  const base = process.env.LOCALAPPDATA || process.env.HOME || process.env.USERPROFILE || '.'
  return join(base, 'agarmor', 'host-backups')
}

/** Semua gudang yang diperiksa: gudang global diutamakan, lalu kit saat ini (kompatibel instalasi lama) */
function backupDirs(cfg) {
  const dirs = [globalBackupDir()]
  if (cfg?.backupDir && cfg.backupDir !== dirs[0]) dirs.push(cfg.backupDir)
  return dirs
}

const metaIn = (dir, key) => join(dir, key + '.json')
const bakIn = (dir, key) => join(dir, key + '.bak')

/** Cari path berkas asli yang ada di beberapa gudang */
function findBak(cfg, key) {
  for (const d of backupDirs(cfg)) {
    const p = bakIn(d, key)
    if (existsSync(p)) return p
  }
  return null
}

/** Simpan berkas asli; key memakai hash konten sehingga alami terdeduplikasi. Ditulis ke gudang global. */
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

/** Setelah upgrade: berkas live sudah diganti resmi dengan versi baru (tanpa marker) → simpan versi baru sebagai berkas asli */
export function refreshStaleOriginal(cfg, file, marker) {
  if (!file || !existsSync(file)) return { refreshed: false, reason: 'missing' }
  const buf = readFileSync(file)
  if (buf.includes(Buffer.from(marker, 'utf8'))) return { refreshed: false, reason: 'armored' }
  const key = sha16(buf)
  if (findBak(cfg, key)) return { refreshed: false, reason: 'known-original' }
  saveOriginal(cfg, file, buf, { why: 'refresh-stale' })
  return { refreshed: true, key }
}

/** Temukan berkas asli yang cocok dengan konten live saat ini, kembalikan path */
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

/** Daftar semua berkas asli (gudang global + kit lama), urut waktu terbaru */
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

/** Cari key berkas asli untuk berkas ini (rollback saat verify gagal; cocokkan meta.file secara ternormalisasi, ambil terbaru) */
export function originalKeyFor(cfg, file) {
  const want = normPath(file)
  const list = listOriginals(cfg).filter((m) => m.file === file || normPath(m.file) === want)
  return list.length ? list[0].key : null
}

/** Pulihkan in-place: temukan berkas asli lalu tulis kembali (segarkan berkas asli basi lebih dulu) */
export function restoreOriginal(cfg, file, marker = null) {
  if (marker) refreshStaleOriginal(cfg, file, marker)
  const key = originalKeyFor(cfg, file)
  if (!key) return null
  const orig = getOriginal(cfg, key)
  if (!orig) return null
  atomicWrite(file, orig.buf)
  return { restored: file, key }
}

/** Apakah berkas asli untuk berkas ini ada (untuk penilaian status/install) */
export function hasOriginalFor(cfg, file) {
  return Boolean(originalKeyFor(cfg, file))
}

import { readdirSync } from 'node:fs'
function readdirSyncSafe(p) { try { return readdirSync(p) } catch { return [] } }
