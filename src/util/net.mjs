// Deteksi port dan pergeseran otomatis
//
// Latar belakang insiden: port bawaan 50100 di beberapa mesin terpakai perangkat lunak lain (terukur terpakai ArmouryCrate.Service.exe),
// akibatnya divert start langsung gagal EADDRINUSE, skrip instalasi melakukan rollback asar karena "proksi gagal naik" — yang dilihat pengguna adalah
// "gagal di tengah instalasi". Cara yang benar: sebelum menulis ulang asar, pastikan dulu port tersedia; jika terpakai, geser ke port kosong,
// lalu tulis port baru kembali ke konfigurasi (tanpa BOM), agar asar dan proksi memakai port yang sama.
import { createServer } from 'node:net'
import { join } from 'node:path'
import { readJson, writeJson } from './fs.mjs'
import { ROOT } from './paths.mjs'

/** Apakah port ini bisa di-bind sekarang (bisa di-bind berarti kosong, langsung dilepas) */
export function portFree(port, host = '127.0.0.1', timeoutMs = 700) {
  return new Promise((resolve) => {
    const srv = createServer()
    let done = false
    const finish = (v) => { if (done) return; done = true; try { srv.close() } catch {} ; resolve(v) }
    const timer = setTimeout(() => finish(false), timeoutMs)
    timer.unref && timer.unref()
    srv.once('error', () => { clearTimeout(timer); finish(false) })
    srv.once('listening', () => { clearTimeout(timer); finish(true) })
    try { srv.listen(port, host) } catch { clearTimeout(timer); finish(false) }
  })
}

/** Biarkan OS mengalokasikan port kosong yang pasti tersedia (melewati rentang port yang dicadangkan Hyper-V / WSL2 / Docker) */
export function pickEphemeralPort(host = '127.0.0.1', timeoutMs = 1000) {
  return new Promise((resolve) => {
    const srv = createServer()
    let done = false
    const finish = (v) => { if (done) return; done = true; try { srv.close() } catch {} ; resolve(v) }
    const timer = setTimeout(() => finish(null), timeoutMs)
    timer.unref && timer.unref()
    srv.once('error', () => { clearTimeout(timer); finish(null) })
    srv.once('listening', () => {
      clearTimeout(timer)
      const addr = srv.address()
      finish(addr && typeof addr === 'object' ? addr.port : null)
    })
    try { srv.listen(0, host) } catch { clearTimeout(timer); finish(null) }
  })
}

/** Cari port yang bisa dipakai mulai dari start ke atas; jika bertemu rentang yang seluruhnya dicadangkan Windows Hyper-V/WSL2 (misal 50050-50150 semuanya EACCES),
 *  lompati segmen dan periksa segmen kosong umum, terakhir jatuh ke alokasi OS, jangan mudah melaporkan no-free-port (issue #33). */
export async function findFreePort(start, tries = 40, host = '127.0.0.1') {
  for (let p = Number(start); p < Number(start) + tries; p++) {
    if (await portFree(p, host)) return p
  }
  // Keluar dari area cadangan Hyper-V/WSL2 di port 100~1000, coba segmen tersebar
  const fallbackStarts = [52100, 48100, 55100, 41100, 58100, 39100, 29100]
  for (const base of fallbackStarts) {
    for (let p = base; p < base + 10; p++) {
      if (await portFree(p, host)) return p
    }
  }
  return pickEphemeralPort(host)
}

/**
 * Pastikan port divert tersedia:
 *  - nilai konfigurasi kosong → { port, changed:false }
 *  - terpakai → geser ke port kosong; saat apply tulis port baru kembali ke agarmor.config.json (UTF-8 tanpa BOM)
 *  - tidak ada yang ditemukan → { port:null, error }
 */
export async function ensureFreePort(cfg, { apply = false, host = '127.0.0.1', configPath = null } = {}) {
  const want = Number(cfg.divert?.port ?? 50100)
  if (await portFree(want, host)) return { port: want, changed: false, free: true }
  const next = await findFreePort(want + 1, 40, host)
  if (!next) return { port: null, changed: false, free: false, error: 'no-free-port' }
  if (apply) {
    const p = configPath || join(ROOT, 'agarmor.config.json')
    const existing = readJson(p, {}) || {}
    // Pertahankan kunci kustom lain yang sudah ditulis pengguna (seperti hud/host), hanya perbarui divert.port, jangan tulis path absolut runtime kembali ke konfigurasi
    const plain = {
      ...existing,
      divert: { ...(existing.divert || {}), ...(cfg.divert || {}), port: next },
      badge: cfg.badge || existing.badge || { enabled: true },
      banner: cfg.banner || existing.banner || { enabled: true },
      freeze: cfg.freeze || existing.freeze || { enabled: true },
      healRetry: cfg.healRetry ?? existing.healRetry ?? true,
      hook: cfg.hook || existing.hook || { stopBudget: 1 },
      rules: cfg.rules || existing.rules || { maxBytes: 24576 },
      ensure: cfg.ensure || existing.ensure || { settleMs: 180000 },
      watermark: cfg.watermark || existing.watermark || { enabled: false },
    }
    writeJson(p, plain) // atomicWrite memakai utf8, tanpa BOM
  }
  return { port: next, changed: true, free: true, previous: want }
}
