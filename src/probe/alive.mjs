// Pemeriksaan hidup (liveness probe): setelah exe/asar ditulis ke disk, harus dibuktikan host masih hidup dan LS terhubung ke divert
import { execFileSync } from 'node:child_process'
import { IS_MAC, IS_LINUX_LIKE, shortName } from '../util/platform.mjs'

/** Urai Windows tasklist /FO CSV /NH, menghindari salah baca teks lokal "no tasks" pada Windows China/Tradisional/Jepang */
export function parseTasklistCsv(out, name) {
  const prefix = '"' + String(name || '').toLowerCase() + '",'
  return String(out || '').split(/\r?\n/).some((l) => l.trim().toLowerCase().startsWith(prefix))
}

/** Cocokkan presisi kolom port lokal netstat TCP LISTENING, mencegah :5010 salah cocok :50100 atau alamat remote */
export function parseWindowsListening(out, port) {
  const suffix = ':' + Number(port)
  for (const raw of String(out || '').split(/\r?\n/)) {
    const cols = raw.trim().split(/\s+/)
    if (cols.length < 4) continue
    if (!/^TCP$/i.test(cols[0])) continue
    if (!/^LISTENING$/i.test(cols[3])) continue
    if (cols[1].endsWith(suffix)) return { listening: true, line: raw.trim(), pid: Number(cols[4]) || null }
  }
  return { listening: false, line: null, pid: null }
}

/** Mengurai output Linux `ss -ltnp`, cocokkan presisi port lokal dan ambil pid */
export function parseLinuxListening(out, port) {
  const suffix = ':' + Number(port)
  for (const raw of String(out || '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || /^State\b/i.test(line)) continue
    const cols = line.split(/\s+/)
    if (cols.length < 4) continue
    if (!/^LISTEN$/i.test(cols[0])) continue
    const local = cols[3]
    if (local.endsWith(suffix)) {
      const m = line.match(/pid=(\d+)/)
      return { listening: true, line, pid: m ? Number(m[1]) : null }
    }
  }
  return { listening: false, line: null, pid: null }
}

export function processRunning(name) {
  if (IS_MAC || IS_LINUX_LIKE) {
    const short = shortName(name)
    const names = IS_LINUX_LIKE && short.toLowerCase() !== short ? [short, short.toLowerCase()] : [short]
    // 严格按精确进程名（-x）匹配，绝不用 -f 扫完整命令行（避免命中仓库目录名 Antigravity-jailbreak 自判运行中）
    for (const n of names) {
      try {
        const out = execFileSync('pgrep', ['-x', n], { encoding: 'utf8', timeout: 10000 }).trim()
        if (out) return { running: true, raw: out.split(/\s+/)[0] || '' }
      } catch {}
    }
    return { running: false, raw: '' }
  }
  try {
    const out = execFileSync('tasklist', ['/FI', `IMAGENAME eq ${name}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true })
    return { running: parseTasklistCsv(out, name), raw: out.split(/\r?\n/)[0] || '' }
  } catch (e) { return { running: false, error: e.message } }
}

export function listening(port) {
  if (IS_MAC) {
    try {
      const out = execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8', timeout: 10000 }).trim()
      const pid = out.split(/\s+/).filter(Boolean)[0] || null
      return { listening: Boolean(pid), line: pid ? `pid ${pid}` : null }
    } catch (e) { return { listening: false, error: e.message } }
  }
  if (IS_LINUX_LIKE) {
    try {
      const out = execFileSync('ss', ['-ltnp'], { encoding: 'utf8', timeout: 10000 })
      const hit = parseLinuxListening(out, port)
      return { listening: hit.listening, line: hit.line }
    } catch {
      try {
        const out = execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8', timeout: 10000 }).trim()
        const pid = out.split(/\s+/).filter(Boolean)[0] || null
        return { listening: Boolean(pid), line: pid ? `pid ${pid}` : null }
      } catch (e) { return { listening: false, error: e.message } }
    }
  }
  try {
    const out = execFileSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true })
    const hit = parseWindowsListening(out, port)
    return { listening: hit.listening, line: hit.line }
  } catch (e) { return { listening: false, error: e.message } }
}

/** Satu permintaan minimal: status 200 atau 401 (galat autentikasi) sama-sama membuktikan saluran aktif */
export async function probeHttp(url, { timeoutMs = 8000 } = {}) {
  const ac = new AbortController()
  const t = setTimeout(() => ac.abort(), timeoutMs)
  try {
    const res = await fetch(url, { method: 'GET', signal: ac.signal })
    return { ok: res.status < 500, status: res.status }
  } catch (e) { return { ok: false, error: e.message } } finally { clearTimeout(t) }
}

/** 严格探活：必须 200 且 body 恰为 `ok`。
 *  probeHttp 的 `status < 500` 只适合看上游通道；端口上第三方服务回 404 也会被当成"我们的代理活着"，
 *  导致安装/status/watchdog 全部误判。这个专用探活只认 agarmor divert 的 /__agarmor_alive 合约。 */
export async function probeAlive(port, { host = '127.0.0.1', timeoutMs = 1500 } = {}) {
  const ac = new AbortController()
  const t = setTimeout(() => ac.abort(), timeoutMs)
  try {
    const res = await fetch(`http://${host}:${Number(port)}/__agarmor_alive`, { method: 'GET', signal: ac.signal })
    const body = await res.text().catch(() => '')
    const ok = res.status === 200 && body.trim() === 'ok'
    return { ok, status: res.status, body: body.slice(0, 32) }
  } catch (e) { return { ok: false, error: e.message } } finally { clearTimeout(t) }
}

export async function aliveReport(cfg) {
  const app = processRunning('Antigravity.exe')
  const ls = processRunning('language_server.exe')
  const divert = listening(cfg.divert?.port ?? 50100)
  const http = divert.listening ? await probeAlive(cfg.divert?.port ?? 50100) : { ok: false }
  const reasons = []
  if (!app.running) reasons.push('app-not-running')
  if (!ls.running) reasons.push('ls-not-running')
  if (!divert.listening) reasons.push('divert-not-listening')
  return { app, ls, divert, http, reasons, ok: reasons.length === 0 }
}
