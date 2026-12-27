import { spawn, execFileSync } from 'node:child_process'
import { existsSync, rmSync, mkdirSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { EXIT } from '../util/args.mjs'
import { log, localStamp } from '../util/log.mjs'
import { atomicWrite, readJson } from '../util/fs.mjs'
import { startDivert } from '../layers/divert.mjs'
import { status as ideStatus } from '../layers/ide.mjs'
import { listening, probeHttp, parseLinuxListening } from '../probe/alive.mjs'
import { ROOT } from '../util/paths.mjs'
import { IS_MAC, IS_LINUX } from '../util/platform.mjs'

const pidFile = (cfg) => join(cfg.stateDir, 'divert.pid')
const wdPidFile = (cfg) => join(cfg.stateDir, 'watchdog.pid')

const readPid = (cfg) => Number(readJson(pidFile(cfg), {})?.pid || 0)
const readWdPid = (cfg) => Number(readJson(wdPidFile(cfg), {})?.pid || 0)

function ensureWatchdog(cfg) {
  if (IS_MAC || IS_LINUX) return // Di macOS dikelola launchd, di Linux oleh systemd --user / nohup
  const old = readWdPid(cfg)
  if (alive(old)) return
  const child = spawn(process.execPath, [join(ROOT, 'bin', 'agarmor.mjs'), 'divert', 'watchdog'], {
    detached: true, stdio: 'ignore', cwd: ROOT, windowsHide: true,
  })
  child.unref()
}

/**
 * Memeriksa apakah port yang terpakai sedang digunakan oleh proksi divert dari direktori ini.
 * Mencegah pergeseran port (port-drift) saat pemasangan ulang ketika proksi sendiri masih aktif.
 */
export async function ownDivertOn(cfg, port = Number(cfg.divert?.port || 0)) {
  if (!port || !listening(port).listening) return { ours: false, port }
  if (!alive(readPid(cfg))) return { ours: false, port }
  const http = await probeHttp(`http://127.0.0.1:${port}/__agarmor_alive`)
  return { ours: http.ok, port }
}

/** Mengambil seluruh proses node.exe beserta PID dan CommandLine via PowerShell CIM UTF-8 (wmic dihapus di Win11 baru). */
function nodeCmdlines() {
  const parseRows = (text, sep) => text.split(/\r?\n/).map((l) => l.split(sep))
    .map((c) => ({ pid: Number((c[0] || '').trim()), cmd: (c[1] || '').trim() }))
    .filter((r) => r.pid && r.cmd)
  try {
    const script = "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); "
      + "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | ForEach-Object { $_.ProcessId.ToString() + [char]9 + $_.CommandLine }"
    const out = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script],
      { encoding: 'utf8', timeout: 20000, windowsHide: true })
    return parseRows(out, '\t')
  } catch { return [] }
}

/** Mencari PID proksi divert yatim piatu (orphan) milik agarmor yang masih mendengarkan port. */
function stragglers() {
  const out = []
  if (IS_MAC) {
    try {
      const pids = execFileSync('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-t'], { encoding: 'utf8', timeout: 15000 })
        .split(/\s+/).filter(Boolean).map(Number)
      for (const pid of pids) {
        const cmd = execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 10000 })
        if (cmd.includes('agarmor') && cmd.includes(ROOT)) out.push(pid)
      }
    } catch { /* fallback ke berkas pid bila lsof tidak tersedia */ }
    return out
  }
  if (IS_LINUX) {
    try {
      const outPs = execFileSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8', timeout: 10000 })
      for (const line of outPs.split(/\r?\n/)) {
        const m = line.trim().match(/^(\d+)\s+(.+)$/)
        if (!m) continue
        const p = Number(m[1])
        const cmd = m[2]
        if (p === process.pid) continue
        if (/agarmor\.mjs["']?\s+divert\s+(?:run|watchdog)\b/i.test(cmd) && cmd.includes(ROOT)) out.push(p)
      }
    } catch {}
    return [...new Set(out)]
  }
  try {
    const net = execFileSync('netstat', ['-ano', '-p', 'tcp'], { encoding: 'utf8', timeout: 15000, windowsHide: true })
    if (!net.includes('LISTENING')) return out
    const normRoot = ROOT.toLowerCase().replace(/\\/g, '/')
    for (const row of nodeCmdlines()) {
      if (row.pid === process.pid) continue
      // Hanya proses mode pengalihan residen (divert run / divert watchdog) dan terisolasi per ROOT agar tidak membunuh status/stop directory lain
      if (!/agarmor\.mjs["']?\s+divert\s+(?:run|watchdog)\b/i.test(row.cmd)) continue
      const normCmd = row.cmd.toLowerCase().replace(/\\/g, '/')
      if (normCmd.includes(normRoot)) out.push(row.pid)
    }
  } catch { /* fallback ke berkas pid bila netstat tidak tersedia */ }
  return [...new Set(out)]
}

const waitGone = async (pids, ms = 3000) => {
  for (const pid of pids) { if (alive(pid)) { try { process.kill(pid) } catch {} } }
  const until = Date.now() + ms
  while (Date.now() < until && pids.some(alive)) await new Promise((r) => setTimeout(r, 100))
}

/** Hentikan proksi lokal (dipakai bersama oleh stop & uninstall): berkas PID + proses yatim piatu + watchdog */
export async function stopDivert(cfg) {
  const pid = readPid(cfg)
  const wd = readWdPid(cfg)
  const all = [...new Set([pid, wd, ...stragglers()])].filter(alive)
  rmSync(pidFile(cfg), { force: true })
  rmSync(wdPidFile(cfg), { force: true })
  if (!all.length) return false
  await waitGone(all)
  return true
}

function alive(pid) {
  if (!pid) return false
  try { process.kill(pid, 0); return true } catch { return false }
}

export async function run(cfg, { flags, opts, rest }) {
  const sub = rest[0] || 'status'

  if (sub === 'run') {
    // Pengaman anti-crash proksi residen: satu kegagalan jaringan/penutupan stream tidak boleh menjatuhkan seluruh proses proksi lokal
    process.on('uncaughtException', (e) => { try { log.error('divert uncaughtException: ' + (e?.stack || e)) } catch {} })
    process.on('unhandledRejection', (e) => { try { log.error('divert unhandledRejection: ' + (e?.stack || e)) } catch {} })
    startDivert(cfg, { mode: opts.mode || cfg.divert.mode, port: Number(opts.port || cfg.divert.port) })
    return new Promise(() => {}) // tetap berjalan
  }

  if (sub === 'start') {
    const port = Number(opts.port || cfg.divert.port)
    if (listening(port).listening) {
      // Pastikan proksi yang berjalan benar-benar berasal dari direktori ini, bukan salinan folder lama
      const http = await probeHttp(`http://127.0.0.1:${port}/__agarmor_alive`)
      const pidMeta = readJson(pidFile(cfg), {}) || {}
      const pid = Number(pidMeta.pid || 0)
      const samePort = !pidMeta.port || Number(pidMeta.port) === port
      const portPid = (() => {
        if (IS_MAC) {
          try {
            const out = execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8', timeout: 10000 }).trim()
            return Number(out.split(/\s+/).filter(Boolean)[0]) || 0
          } catch { return 0 }
        }
        if (IS_LINUX) {
          try {
            const out = execFileSync('ss', ['-ltnp'], { encoding: 'utf8', timeout: 10000 })
            return parseLinuxListening(out, port).pid || 0
          } catch { return 0 }
        }
        return 0
      })()
      const owner = (() => {
        const target = (IS_MAC || IS_LINUX) ? (portPid || pid) : pid
        if (!target) return ''
        try {
          if (IS_MAC) return execFileSync('ps', ['-o', 'command=', '-p', String(target)], { encoding: 'utf8', timeout: 10000 })
          if (IS_LINUX) return execFileSync('ps', ['-o', 'args=', '-p', String(target)], { encoding: 'utf8', timeout: 10000 })
          // wmic dihapus di Win11 baru, pakai nodeCmdlines (PowerShell CIM UTF-8)
          return (nodeCmdlines().find((r) => r.pid === target) || {}).cmd || ''
        } catch { return '' }
      })()
      const mine = ((IS_MAC || IS_LINUX) ? Boolean(portPid || pid) : Boolean(pid && samePort)) && alive((IS_MAC || IS_LINUX) ? (portPid || pid) : pid)
        && owner.includes('agarmor') && owner.includes('divert')
      if (http.ok && mine) {
        if (flags.watchdog) ensureWatchdog(cfg)
        log.ok('divert sudah berjalan di :' + port + ' (tidak perlu dijalankan ulang)')
        return EXIT.OK
      }
      if (http.ok && !mine) {
        log.warn('Port ' + port + ' dipakai oleh salinan proksi dari direktori lain -> diganti ke direktori aktif ini')
        try {
          if (IS_MAC) {
            const out = execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8', timeout: 10000 })
            for (const line of out.split('\n')) {
              const p = Number(line.trim())
              if (p && p !== pid) { try { process.kill(p) } catch {} }
            }
          } else if (IS_LINUX) {
            if (portPid && portPid !== process.pid) { try { process.kill(portPid) } catch {} }
            for (const p of stragglers()) if (p !== pid) { try { process.kill(p) } catch {} }
          } else {
            // Saat mengganti salinan lama, cari PID berdasarkan port dan hanya hentikan proses agarmor divert yang benar-benar mendengarkan port itu
            const net = execFileSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8', timeout: 15000, windowsHide: true })
            const holder = net.split(/\r?\n/).map((l) => l.trim().split(/\s+/))
              .find((c) => c.length >= 5 && /^TCP$/i.test(c[0]) && /^LISTENING$/i.test(c[3]) && c[1].endsWith(':' + port))
            const holderPid = holder ? Number(holder[4]) : 0
            if (holderPid && holderPid !== process.pid) { try { process.kill(holderPid) } catch {} }
            for (const p of stragglers()) if (p !== pid) { try { process.kill(p) } catch {} }
          }
        } catch {}
        await stopDivert(cfg)
        await new Promise((r) => setTimeout(r, 900))
      }
      if (!http.ok) {
        log.warn('Port ' + port + ' sedang dipakai proses lain (bukan proksi agarmor)')
        return EXIT.SKIP
      }
    }
    const args = [join(ROOT, 'bin', 'agarmor.mjs'), 'divert', 'run', '--port=' + port]
    if (opts.mode) args.push('--mode=' + opts.mode)
    const child = spawn(process.execPath, args, { detached: true, stdio: 'ignore', cwd: ROOT, windowsHide: true })
    child.unref()
    atomicWrite(pidFile(cfg), JSON.stringify({ pid: child.pid, at: Date.now(), port }))
    await new Promise((r) => setTimeout(r, 700))
    const ok = (await probeHttp(`http://127.0.0.1:${port}/__agarmor_alive`)).ok
    if (ok && flags.watchdog) ensureWatchdog(cfg)
    log[ok ? 'ok' : 'error']('divert ' + (ok ? 'berhasil dijalankan :' + port : 'gagal merespons setelah dijalankan'))
    return ok ? EXIT.OK : EXIT.ACTION
  }

  if (sub === 'watchdog') {
    const old = readWdPid(cfg)
    if (old && old !== process.pid && alive(old)) {
      log.info('watchdog sudah berjalan pid=' + old)
      return EXIT.OK
    }
    atomicWrite(wdPidFile(cfg), JSON.stringify({ pid: process.pid, at: Date.now() }))
    const intervalMs = Math.max(5000, Number(opts.interval || 15000))
    const logPath = join(cfg.logDir, 'watchdog.log')
    try { mkdirSync(cfg.logDir, { recursive: true }) } catch {}
    const wdLog = (m) => { try { appendFileSync(logPath, `${localStamp()} ${m}\n`) } catch {} }
    wdLog('WATCHDOG start interval=' + intervalMs + 'ms')

    const tick = async () => {
      try {
        const st = ideStatus(cfg)
        if (!st.local) return // Jangan nyalakan proksi lagi jika asar sudah dikembalikan
        const port = Number(cfg.divert?.port || 50100)
        // Probe HTTP murni: nol subproses, nol netstat, mencegah kilatan jendela Windows Terminal setiap 15 detik
        const up = (await probeHttp(`http://127.0.0.1:${port}/__agarmor_alive`)).ok
        if (up) return
        wdLog(`WATCHDOG proxy down on :${port}, restarting...`)
        const child = spawn(process.execPath, [join(ROOT, 'bin', 'agarmor.mjs'), 'divert', 'start'], {
          detached: true, stdio: 'ignore', cwd: ROOT, windowsHide: true,
        })
        child.unref()
      } catch (e) {
        wdLog('WATCHDOG err: ' + (e?.message || e))
      }
    }
    const timer = setInterval(tick, intervalMs)
    for (const sig of ['SIGINT', 'SIGTERM']) {
      process.on(sig, () => {
        clearInterval(timer)
        try { rmSync(wdPidFile(cfg), { force: true }) } catch {}
        process.exit(0)
      })
    }
    return new Promise(() => {})
  }

  if (sub === 'stop') {
    await stopDivert(cfg)
    log.ok('divert dihentikan')
    return EXIT.OK
  }

  if (sub === 'status') {
    const port = cfg.divert.port
    const l = listening(port)
    const pid = readPid(cfg)
    const http = l.listening ? await probeHttp(`http://127.0.0.1:${port}/__agarmor_alive`) : { ok: false }
    if (flags.json) { console.log(JSON.stringify({ port, listening: l.listening, pid, http }, null, 2)); return l.listening ? EXIT.OK : EXIT.ACTION }
    log.raw(`divert ${l.listening ? 'LISTENING :' + port : 'down'}  pid=${pid || '-'}  alive=${http.ok}`)
    if (!l.listening) log.raw('Jalankan: node bin/agarmor.mjs divert start')
    return l.listening ? EXIT.OK : EXIT.ACTION
  }

  log.error('divert <start|stop|status|run|watchdog>')
  return EXIT.FATAL
}
