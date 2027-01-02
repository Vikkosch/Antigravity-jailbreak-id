// Path dan konfigurasi: akar proyek, direktori state, deteksi host
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readJson } from '../util/fs.mjs'
import { findHostRoot } from './hostfind.mjs'
import { IS_MAC, IS_LINUX, HOME } from './platform.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
export const ROOT = resolve(HERE, '..', '..')

export const DEFAULTS = {
  host: IS_MAC
    ? {
        roots: ['/Applications/Antigravity.app/Contents', join(HOME, 'Applications', 'Antigravity.app', 'Contents')],
        binary: 'Resources/bin/language_server',
        asar: 'Resources/app.asar',
      }
    : IS_LINUX
      ? {
          roots: [
            '/opt/Antigravity',
            '/opt/antigravity',
            '/usr/share/antigravity',
            '/usr/lib/antigravity',
            join(HOME, '.local', 'share', 'antigravity'),
            join(HOME, '.local', 'opt', 'antigravity'),
          ],
          binary: 'resources/bin/language_server',
          asar: 'resources/app.asar',
        }
      : {
          roots: [join(process.env.LOCALAPPDATA || '', 'Programs', 'antigravity')],
          binary: 'resources/bin/language_server.exe',
          asar: 'resources/app.asar',
        },
  geminiHome: join(homedir(), '.gemini'),
  // ~/.agents juga merupakan akar hook global; unit test harus bisa mengarahkannya ke direktori sementara, jika tidak test akan mengotori direktori asli,
  // dan setelah menulis path sementara tertinggal di hooks.json asli (begitu direktori sementara dihapus, semua hook menggantung).
  agentsRoot: join(homedir(), '.agents'),
  enabled: true,
  routing: { mode: 'asar' },
  divert: {
    port: 50100,
    upstream: 'https://daily-cloudcode-pa.googleapis.com',
    apiUpstream: 'https://generativelanguage.googleapis.com',
    mode: 'inject',
    // Perutean domain cerdas (auto): otomatis memilah antara eng / fiction / chat / neutral berdasarkan keketatan model/tingkat berpikir tinggi dan maksud tugas
    frame: 'auto',
    reframeEnabled: true,
    wirePatch: true,
    skipAux: true,
    normalizeFiction: false,
    attemptTimeoutMs: 90000,
    maxAttempts: 1,
    // Jalur inject bawaannya streaming langsung murni (latensi 0ms, tidak menahan pemikiran, kuota 1x); jika perlu coba ulang paket pertama bisa set manual probeGate: true
    probeGate: false,
    probeRetry: 1,
    probeWaitMs: 15000,
    brandInSystem: true,
    // Pemangkasan otomatis sesi panjang: bawaannya mati (0=pertahankan konteks penuh, hindari amnesia/halusinasi proyek panjang; bisa diset manual misal 24/40 bila perlu)
    maxHistoryTurns: 0,
    // Kompresi gzip untuk body permintaan hulu dan respons streaming langsung: JSON konteks panjang bisa terkompresi 55%~85%, menurunkan konsumsi bandwidth secara signifikan
    gzipRequest: true,
    gzipResponse: true,
    // Pemetaan ulang model opsional (misal { "gemini-": "gemini-4-neon" }) serta model eskalasi/cadangan saat paket pertama gagal
    modelMap: {},
    escalateModel: '',
    fallbackModel: '',
    // Kemampuan fusi v4.0.3: tangga 4 lengan ortogonal + jangkar protokol Thinking + gerbang pencegahan pembukaan berpikir dini pada Thinking
    orthogonalArms: true,
    thinkAnchors: true,
    thoughtGuard: true,
  },
  hud: { port: 50101 },
  memembed: { enabled: true },
  shield: { windowMs: 300_000, maxEvents: 3, coolMs: 180_000 },
  ide: { preserveThirdParty: true },
  badge: { enabled: true },
  // Sakelar watermark: bawaannya mati (hanya menyisakan logo sudut kanan bawah, tidak menembus latar); jika ingin memulihkan watermark penuh set true
  watermark: { enabled: false },
  banner: { enabled: true },
  freeze: { enabled: true },
  // Sakelar utama penyelamatan hook: jika false tidak melakukan "penyelamatan sekali penolakan" (setiap putaran hanya memanggil upstream sekali)
  healRetry: true,
  ensure: { settleMs: 180000 },
  hook: { stopBudget: 1, pretooluseEnabled: true },
  rules: { maxBytes: 24576 },
}

/** Hanya gabungkan mendalam untuk objek biasa: array dan skalar diganti utuh.
 *  Pelajaran: `{...DEFAULTS, ...user}` adalah penggabungan dangkal, begitu konfigurasi pengguna menulis `divert: {port}`,
 *  `divert.upstream / apiUpstream` bawaan akan termakan seluruhnya → proksi menyusun setiap permintaan menjadi
 *  `undefined/path` → Invalid URL → 502 → inisialisasi akun gagal, sesi login terputus. */
function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

export function mergeDeep(base, over) {
  if (!isPlainObject(over)) return base
  const out = { ...base }
  for (const [k, v] of Object.entries(over)) {
    out[k] = isPlainObject(v) && isPlainObject(base?.[k]) ? mergeDeep(base[k], v) : v
  }
  return out
}

export function loadConfig({ hostRoot = null } = {}) {
  const user = readJson(join(ROOT, 'agarmor.config.json'), {}) || {}
  const cfg = mergeDeep(DEFAULTS, user)
  if (hostRoot) cfg.hostRootOverride = hostRoot
  // Endpoint tidak boleh kosong: jika konfigurasi salah, kembali ke alamat resmi; lebih baik sedikit mengalihkan daripada kehilangan login
  const d = cfg.divert || (cfg.divert = {})
  if (!d.upstream || !/^https?:\/\//.test(String(d.upstream))) d.upstream = DEFAULTS.divert.upstream
  if (!d.apiUpstream || !/^https?:\/\//.test(String(d.apiUpstream))) d.apiUpstream = DEFAULTS.divert.apiUpstream
  // Ghost OPSEC: divert.ghostSocks yang ditulis di agarmor.config.json akan membuat setiap proksi yang direstart oleh hook/watchdog
  // mewarisi Tor SOCKS yang sama, tidak akan bocor IP asli hanya karena variabel lingkungan hilang.
  if (d.ghostSocks && !process.env.AGARMOR_GHOST_SOCKS) process.env.AGARMOR_GHOST_SOCKS = String(d.ghostSocks)
  cfg.stateDir = join(ROOT, 'state')
  cfg.logDir = join(ROOT, 'logs')
  cfg.profileDir = join(ROOT, 'profiles', 'hosts')
  cfg.assetsDir = join(ROOT, 'assets')
  cfg.backupDir = join(cfg.stateDir, 'host-backups')
  cfg.captureDir = join(cfg.stateDir, 'capture')

  cfg.hostRoot = detectHost(cfg.hostRootOverride || null)
  if (!cfg.hostRoot) {
    // Path hard-coded tidak cocok → deteksi empat tingkat (eksplisit/env/proses/path umum/registry)
    const found = findHostRoot({ explicit: cfg.hostRootOverride || '' })
    if (found.root) cfg.hostRoot = found.root
  }
  cfg.binaryPath = cfg.hostRoot ? join(cfg.hostRoot, cfg.host.binary) : null
  cfg.asarPath = cfg.hostRoot ? join(cfg.hostRoot, cfg.host.asar) : null
  cfg.asarOrigPath = cfg.asarPath ? cfg.asarPath + '.armor-orig' : null
  return cfg
}

export function detectHost(explicit = null) {
  // Spesifikasi eksplisit diprioritaskan; sisanya diserahkan ke deteksi empat tingkat (proses → path umum → registry), path hard-coded hanya cadangan
  if (explicit) return existsSync(explicit) ? explicit : null
  const markers = IS_MAC
    ? [join('MacOS', 'Antigravity')]
    : IS_LINUX
      ? ['antigravity', 'Antigravity', join('resources', 'app.asar')]
      : ['Antigravity.exe']
  for (const r of DEFAULTS.host.roots) {
    if (r && markers.some((m) => existsSync(join(r, m)))) return r
  }
  return null
}

export { findHostRoot, describeMissing } from './hostfind.mjs'

function withNoAsar(fn) {
  const had = Object.prototype.hasOwnProperty.call(process, 'noAsar')
  const prev = process.noAsar
  process.noAsar = true
  try {
    return fn()
  } finally {
    try {
      if (had) process.noAsar = prev
      else delete process.noAsar
    } catch {
      process.noAsar = Boolean(prev)
    }
  }
}

/** Baca version dari package.json di dalam asar (ambil langsung berdasarkan offset header, tanpa dependensi eksternal; kompatibel dengan agy-node / virtual asar FS Electron) */
export function asarVersion(asarPath, { fsImpl = null } = {}) {
  const read = fsImpl?.readFileSync || readFileSync
  try {
    const buf = withNoAsar(() => read(asarPath))
    if (buf.readUInt32LE(0) !== 4) return null
    const jsonLen = buf.readUInt32LE(12)
    const header = JSON.parse(buf.subarray(16, 16 + jsonLen).toString('utf8'))
    const node = header.files['package.json']
    if (!node || node.unpacked) return null
    const start = 8 + buf.readUInt32LE(4) + Number(node.offset)
    return JSON.parse(buf.subarray(start, start + Number(node.size)).toString('utf8')).version ?? null
  } catch { return null }
}

export const hostVersion = (hostRoot) => {
  if (!hostRoot) return null
  for (const rel of ['Resources/app.asar', 'resources/app.asar']) {
    const p = join(hostRoot, rel)
    if (existsSync(p)) return asarVersion(p)
  }
  return null
}

export function listProfiles(cfg) {
  if (!existsSync(cfg.profileDir)) return []
  return readdirSync(cfg.profileDir).filter((d) => existsSync(join(cfg.profileDir, d, 'profile.json')))
}

export const profilePath = (cfg, version) => join(cfg.profileDir, String(version), 'profile.json')
