// Jalur egress: rute yang dilalui divert saat mengirim permintaan ke upstream.
//
// Latar belakang insiden:
//   Setelah asar mengalihkan `--cloud_code_endpoint` ke lokal, permintaan akun seperti `loadCodeAssist` juga masuk ke proksi ini;
//   sementara sebelumnya kita hanya koneksi langsung. Jika pengguna memakai Clash TUN namun mematikan "System Proxy" Windows (ProxyEnable=0),
//   koneksi langsung Node belum tentu ditangkap TUN → timeout 15 detik → 502 → aplikasi macet di tukar token OAuth,
//   gejalanya "tidak ada jaringan saat login". Karena itu cari egress berurutan "konfigurasi → env → proksi sistem → langsung", dan catat ke log.
import { execFileSync } from 'node:child_process'
import { connect as netConnect } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import { IS_MAC, IS_WIN, IS_LINUX } from '../util/platform.mjs'

/** Mengurai output GNOME gsettings (dengan/tanpa kutip tunggal luar), hanya membentuk URL proksi saat mode='manual' */
export function parseGnomeProxy(mode, host, port) {
  const unq = (s) => String(s || '').trim().replace(/^'+|'+$/g, '')
  if (unq(mode) !== 'manual') return null
  const h = unq(host)
  const p = Number(unq(port))
  if (!h || !p) return null
  return parseProxyUrl(`http://${h}:${p}`)
}

export const DIRECT = { kind: 'direct', url: '' }

export function parseProxyUrl(raw) {
  if (!raw) return null
  let s = String(raw).trim()
  if (!s) return null
  if (!/^[a-z]+:\/\//i.test(s)) s = 'http://' + s
  try {
    const u = new URL(s)
    if (!/^https?:$/.test(u.protocol)) return null   // sock / PAC belum didukung, kembalikan null secara eksplisit
    if (!u.hostname || !u.port) return null
    return { kind: 'http', url: `${u.protocol}//${u.hostname}:${u.port}` }
  } catch { return null }
}

const defaultExec = (args) => execFileSync('reg', args, { encoding: 'utf8', windowsHide: true, timeout: 3000 })

/** Baca «proksi sistem»: Windows lewat Registry Internet Settings, macOS via scutil --proxy, Linux via GNOME gsettings (tanpa desktop kembalikan null diam-diam). Jika diberi injeksi run maka ikuti jalur lama (unit test). */
export function systemProxy({ run } = {}) {
  if (!run && IS_MAC) {
    try {
      const out = execFileSync('scutil', ['--proxy'], { encoding: 'utf8', timeout: 3000 })
      const get = (name) => {
        const m = String(out).match(new RegExp('^\\s*' + name + '\\s*:\\s*(.+)$', 'm'))
        return m ? m[1].trim() : ''
      }
      const enabled = get('HTTPSEnable') === '1' || get('HTTPEnable') === '1'
      if (!enabled) return null
      const host = get('HTTPSProxy') || get('HTTPProxy')
      const port = get('HTTPSProxy') ? get('HTTPSPort') : get('HTTPPort')
      if (!host || !port) return null
      return parseProxyUrl(`http://${host}:${port}`)
    } catch { return null }
  }
  if (!run && IS_LINUX) {
    const gget = (schema, key) => {
      try { return execFileSync('gsettings', ['get', schema, key], { encoding: 'utf8', timeout: 2000 }).trim() }
      catch { return '' }
    }
    const mode = gget('org.gnome.system.proxy', 'mode')
    const https = parseGnomeProxy(mode, gget('org.gnome.system.proxy.https', 'host'), gget('org.gnome.system.proxy.https', 'port'))
    if (https) return https
    return parseGnomeProxy(mode, gget('org.gnome.system.proxy.http', 'host'), gget('org.gnome.system.proxy.http', 'port'))
  }
  if (!run && !IS_WIN) return null
  const exec = run || defaultExec
  try {
    const out = exec(['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'])
    const get = (name) => {
      const m = String(out).match(new RegExp(name + '\\s+REG_\\w+\\s+(.+)'))
      return m ? m[1].trim() : ''
    }
    if (get('ProxyEnable') !== '0x1') return null
    const server = get('ProxyServer')
    if (!server) return null
    const part = server.includes('=')
      ? ((server.split(';').find((p) => /^https=/i.test(p)) || server.split(';').find((p) => /^http=/i.test(p)) || '').split('=')[1])
      : server
    return parseProxyUrl(part)
  } catch { return null }
}

/** Variabel egress privat milik kita: terpisah dari HTTPS_PROXY pengguna agar tidak menumpuk */
export const PRIVATE_ENV = 'AGARMOR_UPSTREAM_PROXY'

/** Apakah alamat proksi ini mengarah ke diri sendiri (50100) — jika iya wajib langsung agar tidak loop */
export function isSelfProxy(p, port = 50100) {
  if (!p?.url) return false
  try {
    const u = new URL(p.url)
    const host = u.hostname.replace(/^\[|\]$/g, '')
    if (!['127.0.0.1', 'localhost', '::1', '0.0.0.0'].includes(host)) return false
    return Number(u.port || 80) === Number(port)
  } catch { return false }
}

/** Konfigurasi eksplisit > env privat > HTTPS_PROXY > proksi sistem > langsung (yang mengarah ke sendiri diturunkan jadi langsung) */
export function resolveEgress(cfg = {}, env = process.env, deps = {}) {
  const port = cfg.divert?.port || 50100
  const explicit = cfg.divert?.proxy
  if (explicit === 'direct' || explicit === false) return { ...DIRECT, why: 'config:direct' }
  const fromCfg = parseProxyUrl(explicit)
  if (fromCfg) return selfGuard({ ...fromCfg, why: 'config' }, port)

  const fromPrivate = parseProxyUrl(env[PRIVATE_ENV])
  if (fromPrivate) return selfGuard({ ...fromPrivate, why: 'private-env' }, port)

  const fromEnv = parseProxyUrl(env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy)
  if (fromEnv) return selfGuard({ ...fromEnv, why: 'env' }, port)

  const fromSys = systemProxy(deps)
  if (fromSys) return selfGuard({ ...fromSys, why: 'system' }, port)

  return { ...DIRECT, why: 'fallback-direct' }
}

function selfGuard(e, port) {
  if (!isSelfProxy(e, port)) return e
  return { ...DIRECT, why: e.why + ':self-loop' }
}

export function describeEgress(e) {
  return e.kind === 'direct' ? `direct(${e.why})` : `${e.url}(${e.why})`
}

/** Peringatan risiko rute berlapis: sejak 2.39 klien sudah membaca proksi sistem sendiri, kalau kita ikut baca jadi dua lapis */
export function egressRisk(e) {
  if (e.why === 'env' || e.why === 'system') {
    return `${e.why} rute berisiko membentuk rantai proksi ganda (sejak 2.39 klien membaca proksi sistem); jika lambat/timeout atur ${PRIVATE_ENV} atau divert.proxy=direct`
  }
  return ''
}

/** Membangun terowongan TLS ke host:port melalui proksi HTTP (CONNECT) */
export function tunnelViaProxy(proxyUrl, host, port, timeoutMs = 20000) {
  const p = new URL(proxyUrl)
  return new Promise((resolve, reject) => {
    const sock = netConnect({ host: p.hostname, port: Number(p.port || 80) })
    let tls = null
    let done = false
    const fail = (e) => {
      if (done) return
      done = true
      clearTimeout(timer)
      try { tls && tls.destroy() } catch {}
      try { sock.destroy() } catch {}
      reject(e)
    }
    const timer = setTimeout(() => fail(new Error('proxy-connect-timeout')), timeoutMs)
    timer.unref && timer.unref()

    sock.on('error', fail)
    sock.on('connect', () => {
      sock.write(`CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\nProxy-Connection: keep-alive\r\n\r\n`)
    })
    let buf = ''
    const onData = (chunk) => {
      buf += chunk.toString('latin1')
      if (!buf.includes('\r\n\r\n')) return
      sock.removeListener('data', onData)
      const line = buf.split('\r\n')[0] || ''
      const m = line.match(/^HTTP\/1\.[01]\s+(\d{3})/)
      const code = m ? Number(m[1]) : 0
      if (code !== 200) { return fail(new Error('proxy-connect-' + (code || 'bad'))) }
      if (done) return
      // Timer tetap berjalan sampai TLS secureConnect selesai agar tidak menggantung permanen saat jabat tangan TLS macet
      tls = tlsConnect({ socket: sock, servername: host })
      tls.on('error', fail)
      tls.once('secureConnect', () => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve(tls)
      })
    }
    sock.on('data', onData)
  })
}
