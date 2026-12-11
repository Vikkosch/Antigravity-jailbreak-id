// Kunci regresi patch v3.1.1: repositori berkas asli dapat ditemukan lintas direktori (tetap bisa dipulihkan meski direktori kit berubah)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { saveOriginal, originalKeyFor, getOriginal, listOriginals, globalBackupDir, restoreOriginal } from '../src/state/backups.mjs'

// Gunakan direktori terisolasi agar tes tidak menulis berkas sampah ke repositori global asli (%LOCALAPPDATA%\agarmor\host-backups)
const TEST_STORE = mkdtempSync(join(tmpdir(), 'agarmor-store-'))
process.env.AGARMOR_BACKUP_DIR = TEST_STORE

const mkCfg = () => {
  const root = mkdtempSync(join(tmpdir(), 'agarmor-bk-'))
  const backupDir = join(root, 'state', 'host-backups')
  mkdirSync(backupDir, { recursive: true })
  return { root, backupDir }
}

test('repositori berkas asli: default menunjuk ke direktori tingkat pengguna (diisolasi oleh AGARMOR_BACKUP_DIR saat tes)', () => {
  // Proses tes sudah diisolasi ke direktori sementara; baris ini memverifikasi kontrak bahwa override aktif
  assert.ok(process.env.AGARMOR_BACKUP_DIR, 'Tes harus menyetel AGARMOR_BACKUP_DIR untuk isolasi')
  assert.equal(globalBackupDir(), process.env.AGARMOR_BACKUP_DIR)
})

test('repositori berkas asli: berkas asli yang disimpan di direktori A dapat ditemukan dan dipulihkan dari direktori B (cfg lain)', () => {
  const cfgA = mkCfg()
  const cfgB = mkCfg()
  // Skenario nyata: path exe sama (di bawah Program Files), hanya direktori kit / state yang berbeda
  const hostDir = mkdtempSync(join(tmpdir(), 'agarmor-host-'))
  const exe = join(hostDir, 'language_server.exe')
  const orig = Buffer.from('ORIGINAL-BINARY-CONTENT-' + Date.now())
  writeFileSync(exe, orig)

  // Simpan berkas asli saat pemasangan di direktori A
  saveOriginal(cfgA, exe, orig, { why: 'test' })

  // Direktori B (kit baru) harus bisa menemukan berkas asli dengan path yang sama
  const key = originalKeyFor(cfgB, exe)
  assert.ok(key, 'Direktori B harus dapat melihat berkas asli yang disimpan direktori A (cocok berdasarkan path berkas)')
  const got = getOriginal(cfgB, key)
  assert.equal(got.buf.toString(), orig.toString())

  // Simulasikan pencopotan dari direktori B: pulihkan exe yang sudah dipatch kembali ke berkas asli
  writeFileSync(exe, 'ARMORED-CONTENT')
  const r = restoreOriginal(cfgB, exe)
  assert.ok(r, 'Direktori B harus dapat menjalankan pemulihan')
  assert.equal(readFileSync(exe).toString(), orig.toString(), 'exe seharusnya sudah kembali ke berkas asli')
})

test('repositori berkas asli: listOriginals mendeduplikasi lintas repositori tanpa penghitungan ganda', () => {
  const cfg = mkCfg()
  const f = join(cfg.root, 'x.exe')
  const buf = Buffer.from('DEDUPE-' + Date.now())
  writeFileSync(f, buf)
  saveOriginal(cfg, f, buf)
  const list = listOriginals(cfg)
  const keys = list.map((m) => m.key)
  assert.equal(new Set(keys).size, keys.length, 'Tidak boleh ada key duplikat')
  assert.ok(keys.length >= 1)
})
