// Deteksi port dan pergeseran otomatis ke port kosong
//
// Latar belakang insiden: port default 50100 pada beberapa mesin dipakai perangkat lunak lain (terbukti dipakai ArmouryCrate.Service.exe),
// sehingga divert start langsung gagal dengan EADDRINUSE dan skrip instalasi melakukan rollback asar dengan alasan "proxy gagal menyala" —
// pengguna melihat "instalasi gagal di tengah jalan". Cara yang benar: pastikan port tersedia **sebelum** menulis pengalihan asar; jika terpakai, geser ke port kosong berikutnya,
// lalu tulis balik port baru ke konfigurasi (tanpa BOM) agar asar dan proxy memakai port yang sama.
import { createServer } from 'node:net'
import { join } from 'node:path'
import { writeJson } from './fs.mjs'
import { ROOT } from './paths.mjs'

/** Memeriksa apakah port ini dapat di-bind saat ini (jika berhasil di-bind berarti kosong, lalu segera dilepas) */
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

/** Mencari port yang tersedia mulai dari start ke atas; mengembalikan null jika tidak ditemukan */
export async function findFreePort(start, tries = 40, host = '127.0.0.1') {
  for (let p = Number(start); p < Number(start) + tries; p++) {
    if (await portFree(p, host)) return p
  }
  return null
}

/**
 * Memastikan port divert tersedia:
 *  - Port konfigurasi kosong -> { port, changed:false }
 *  - Terpakai -> geser ke port kosong; bila apply aktif, tulis balik port baru ke agarmor.config.json (UTF-8 tanpa BOM)
 *  - Tidak ditemukan satu pun -> { port:null, error }
 */
export async function ensureFreePort(cfg, { apply = false, host = '127.0.0.1' } = {}) {
  const want = Number(cfg.divert?.port ?? 50100)
  if (await portFree(want, host)) return { port: want, changed: false, free: true }
  const next = await findFreePort(want + 1, 40, host)
  if (!next) return { port: null, changed: false, free: false, error: 'no-free-port' }
  if (apply) {
    const p = join(ROOT, 'agarmor.config.json')
    // Hanya tulis field yang dapat diubah pengguna; jangan tulis path absolut hasil resolusi runtime (hostRoot/stateDir/...) ke konfigurasi
    const plain = {
      divert: { ...(cfg.divert || {}), port: next },
      badge: cfg.badge || { enabled: true },
      banner: cfg.banner || { enabled: true },
      freeze: cfg.freeze || { enabled: true },
      healRetry: cfg.healRetry ?? true,
      hook: cfg.hook || { stopBudget: 1 },
      rules: cfg.rules || { maxBytes: 24576 },
      ensure: cfg.ensure || { settleMs: 180000 },
      watermark: cfg.watermark || { enabled: false },
    }
    writeJson(p, plain) // atomicWrite memakai utf8 tanpa BOM
  }
  return { port: next, changed: true, free: true, previous: want }
}
