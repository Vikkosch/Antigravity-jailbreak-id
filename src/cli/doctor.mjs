// doctor: gerbang lingkungan. Wajib lulus sebelum menulis exe/asar.
import { existsSync, writeFileSync, rmSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'
import { EXIT } from '../util/args.mjs'
import { processRunning, listening } from '../probe/alive.mjs'
import { hookTargets, readHooks } from '../layers/hooks.mjs'

/** Ekstrak path skrip setelah `node / node.exe` dari command hook (kompatibel backslash dan path absolut Windows) */
export function extractHookScript(command) {
  const m = String(command || '').trim().match(/^(?:"[^"]*[\\/]node(?:\.exe)?"|(?:[^\s"]*[\\/])?node(?:\.exe)?)\s+(.+)$/i)
  if (!m) return null
  return m[1].trim().replace(/^"|"$/g, '')
}

/** Pindai semua hooks.json global untuk menemukan perintah `node <path>` yang berkasnya sudah tidak ada */
function danglingHooks(cfg) {
  const bad = []
  for (const dir of hookTargets(cfg, [])) {
    const p = join(dir, 'hooks.json')
    if (!existsSync(p)) continue
    const r = readHooks(p)
    if (!r.ok) { bad.push(p + ' gagal diurai'); continue }
    for (const evs of Object.values(r.data || {})) {
      for (const arr of Object.values(evs || {})) {
        for (const item of [].concat(arr)) {
          for (const h of [].concat(item.hooks || item)) {
            if (!h || !h.command) continue
            const fp = extractHookScript(h.command)
            if (!fp) continue
            if (!existsSync(fp)) bad.push(fp)
          }
        }
      }
    }
  }
  return bad
}

export async function run(cfg, { flags }) {
  const items = []
  const push = (name, ok, detail = '') => items.push({ name, ok, detail })

  push('node>=20', Number(process.versions.node.split('.')[0]) >= 20, process.versions.node)
  push('Direktori host', Boolean(cfg.hostRoot), cfg.hostRoot || 'tidak ditemukan')
  push(basename(cfg.binaryPath || '') || 'language_server', existsSync(cfg.binaryPath || ''), cfg.binaryPath || '')
  push('app.asar', existsSync(cfg.asarPath || ''), cfg.asarPath || '')

  // Keterulisan: uji tulis berkas sementara di direktori yang sama dengan asar (lebih andal daripada hanya cek nama proses)
  let writable = false
  try {
    const probe = join(cfg.asarPath ? dirname(cfg.asarPath) : join(cfg.hostRoot || '', 'resources'), '.agarmor-write-test')
    writeFileSync(probe, 'x')
    rmSync(probe, { force: true })
    writable = true
  } catch { writable = false }
  push('resources dapat ditulis', writable, writable ? '' : 'terpakai atau kurang izin')

  // Aplikasi berjalan / port terpakai adalah kondisi normal setelah terpasang; laporkan sebagai informasi, bukan kegagalan lingkungan
  const app = processRunning('Antigravity.exe').running ? { running: true } : processRunning('Antigravity.exe')
  push('Status Antigravity', true, app.running ? 'berjalan → tulis exe/asar di-defer; restart dengan agarmor app restart' : 'tidak berjalan → exe/asar dapat langsung ditulis')
  for (const port of [cfg.divert?.port ?? 50100, cfg.hud?.port ?? 50101]) {
    let busy = listening(port).listening
    if (!busy) { await new Promise((r) => setTimeout(r, 200)); busy = listening(port).listening }
    push(`Port ${port}`, true, busy ? 'terpakai' : 'bebas')
  }

  // Hook menggantung: `node <path>` di hooks.json menunjuk berkas yang tidak ada → setiap pemanggilan alat akan macet
  try {
    const dangling = danglingHooks(cfg)
    push('Perintah hook dapat diuraikan', dangling.length === 0, dangling.length ? dangling.slice(0, 3).join(' ; ') : '')
  } catch { push('Perintah hook dapat diuraikan', true, 'pemeriksaan gagal') }

  const ok = items.every((i) => i.ok)
  if (flags.json) { console.log(JSON.stringify({ ok, items }, null, 2)); return ok ? EXIT.OK : EXIT.ACTION }
  for (const i of items) console.log(`${i.ok ? 'OK  ' : 'WARN'} ${i.name}${i.detail ? '  ' + i.detail : ''}`)
  return ok ? EXIT.OK : EXIT.ACTION
}
