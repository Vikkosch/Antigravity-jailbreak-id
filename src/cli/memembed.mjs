// `agarmor memembed <status|apply|restore|scan>` — pengalihan memori runtime Go embed.FS
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import * as memembed from '../layers/memembed.mjs'

export function run(cfg, sub, opts = {}) {
  const action = sub || 'status'
  if (action === 'scan') {
    const r = memembed.scanEmbedSlots(cfg.binaryPath || cfg.exePath || cfg.languageServer, cfg)
    if (opts.json) { console.log(JSON.stringify(r, null, 2)); return r.ok ? EXIT.OK : EXIT.ACTION }
    if (!r.ok) { log.error('memembed: pemindaian gagal ' + r.reason); return EXIT.ACTION }
    log.ok(`memembed: pemindaian berhasil (${r.cached ? 'cache' : 'fresh'}) ${r.exePath}`)
    for (const [k, s] of Object.entries(r.slots)) {
      log.info(`  ${k}: entryRva=0x${s.entryRva.toString(16)} dataPtrRva=0x${s.dataPtrRva.toString(16)} origLen=${s.origDataLen}`)
    }
    return EXIT.OK
  }
  if (action === 'apply') {
    const r = memembed.apply(cfg)
    if (opts.json) { console.log(JSON.stringify(r, null, 2)); return r.applied ? EXIT.OK : EXIT.ACTION }
    if (!r.supported) { log.warn('memembed: platform saat ini belum mendukung pengalihan memori runtime (' + r.reason + ')'); return EXIT.OK }
    if (!r.applied) { log.error('memembed: injeksi gagal ' + (r.error || r.reason)); return EXIT.ACTION }
    if (!r.procs.length) { log.info('memembed: language_server.exe yang berjalan tidak terdeteksi saat ini (akan disuntik otomatis setelah host dimulai)'); return EXIT.OK }
    for (const p of r.procs) {
      if (!p.ok) {
        const hint = String(p.error || '').includes('open-failed:5') ? ' (izin kurang: jalankan sebagai administrator atau restart Antigravity dengan hak pengguna biasa)' : ''
        log.warn(`memembed: PID ${p.pid} gagal (${p.error})${hint}`)
      } else {
        log.ok(`memembed: PID ${p.pid} base=${p.base} identity=${p.slots?.identity?.state} guidelines=${p.slots?.guidelines?.state}`)
      }
    }
    return EXIT.OK
  }
  if (action === 'restore') {
    const r = memembed.restore(cfg)
    if (opts.json) { console.log(JSON.stringify(r, null, 2)); return r.restored ? EXIT.OK : EXIT.ACTION }
    if (!r.supported) { log.warn('memembed: platform saat ini belum didukung'); return EXIT.OK }
    for (const p of r.procs) {
      log.ok(`memembed: PID ${p.pid} restore identity=${p.slots?.identity?.state} guidelines=${p.slots?.guidelines?.state}`)
    }
    return EXIT.OK
  }
  const r = memembed.status(cfg)
  if (opts.json) { console.log(JSON.stringify(r, null, 2)); return r.clean ? EXIT.OK : EXIT.ACTION }
  if (!r.supported) { log.info('memembed: lewati platform non-Windows'); return EXIT.OK }
  log.info(`memembed: running=${r.runningCount} patched=${r.patchedCount}`)
  for (const p of r.procs) {
    if (!p.ok) log.warn(`  PID ${p.pid}: ${p.error}`)
    else log.info(`  PID ${p.pid} base=${p.base} identity=${p.slots?.identity?.state}(${p.slots?.identity?.len}B) guidelines=${p.slots?.guidelines?.state}(${p.slots?.guidelines?.len}B)`)
  }
  return r.clean ? EXIT.OK : EXIT.ACTION
}
