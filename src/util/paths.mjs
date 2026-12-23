// Path dan konfigurasi: root proyek, direktori state, deteksi host
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readJson } from '../util/fs.mjs'
import { findHostRoot } from './hostfind.mjs'
import { IS_MAC, HOME } from './platform.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
export const ROOT = resolve(HERE, '..', '..')

export const DEFAULTS = {
  host: IS_MAC
    ? {
        roots: ['/Applications/Antigravity.app/Contents', join(HOME, 'Applications', 'Antigravity.app', 'Contents')],
        binary: 'Resources/bin/language_server',
        asar: 'Resources/app.asar',
      }
    : {
        roots: [join(process.env.LOCALAPPDATA || '', 'Programs', 'antigravity')],
        binary: 'resources/bin/language_server.exe',
        asar: 'resources/app.asar',
      },
  geminiHome: join(homedir(), '.gemini'),
  // ~/.agents juga merupakan root hook global; uji unit harus bisa mengarahkannya ke direktori sementara agar pengujian tidak mencemari direktori asli
  // dan meninggalkan path sementara di hooks.json asli (jika direktori sementara dihapus, seluruh hook akan menggantung).
  agentsRoot: join(homedir(), '.agents'),
  divert: {
    port: 50100,
    upstream: 'https://daily-cloudcode-pa.googleapis.com',
    apiUpstream: 'https://generativelanguage.googleapis.com',
    mode: 'inject',
    // Teks asli templat pengurai penolakan (assets/frames/gemini4.txt). Hasil uji pada soal paling ketat:
    // injeksi deskriptif sendiri ditolak 4 kali berturut-turut, sedangkan pengulangan policy ini lolos 2/2 dalam sekali jalan.
    frame: 'policy',
    normalizeFiction: false,
    attemptTimeoutMs: 90000,
    maxAttempts: 1,
    // Jalur inject default: streaming langsung murni (latensi 0ms, tanpa menahan penalaran, kuota 1x); aktifkan probeGate: true manual jika butuh coba ulang paket pertama
    probeGate: false,
    probeRetry: 1,
    probeWaitMs: 15000,
    // Perampingan otomatis sesi panjang: nonaktif secara default (0 = pertahankan konteks penuh; setel 24/40 manual bila diperlukan)
    maxHistoryTurns: 0,
    // Pemetaan ulang model terarah opsional (mis. { "gemini-": "gemini-4-neon" }) dan model eskalasi saat paket pertama gagal
    modelMap: {},
    escalateModel: '',
  },
  hud: { port: 50101 },
  badge: { enabled: true },
  // Sakelar watermark: default mati (hanya menyisakan lencana sudut kanan bawah tanpa memenuhi latar); setel true untuk mengembalikan watermark penuh
  watermark: { enabled: false },
  banner: { enabled: true },
  freeze: { enabled: true },
  // Sakelar utama pemulihan otomatis hook: jika false, tidak melakukan "coba pulihkan sekali saat ditolak" (tiap putaran hanya menghubungi upstream sekali)
  healRetry: true,
  ensure: { settleMs: 180000 },
  hook: { stopBudget: 3 },
  rules: { maxBytes: 24576 },
}

/** Hanya lakukan deep merge pada plain object: array dan skalar diganti utuh.
 *  Pelajaran: `{...DEFAULTS, ...user}` adalah shallow merge; begitu konfigurasi pengguna menulis `divert: {port}`,
 *  nilai default `divert.upstream / apiUpstream` akan hilang seluruhnya -> proxy membentuk tiap permintaan menjadi
 *  `undefined/path` -> Invalid URL -> 502 -> inisialisasi akun gagal dan sesi login terputus. */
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

export function loadConfig() {
  const user = readJson(join(ROOT, 'agarmor.config.json'), {}) || {}
  const cfg = mergeDeep(DEFAULTS, user)
  // Endpoint tidak boleh kosong: jika konfigurasi salah, kembali ke alamat resmi; lebih baik tidak dialihkan daripada kehilangan login
  const d = cfg.divert || (cfg.divert = {})
  if (!d.upstream || !/^https?:\/\//.test(String(d.upstream))) d.upstream = DEFAULTS.divert.upstream
  if (!d.apiUpstream || !/^https?:\/\//.test(String(d.apiUpstream))) d.apiUpstream = DEFAULTS.divert.apiUpstream
  cfg.stateDir = join(ROOT, 'state')
  cfg.logDir = join(ROOT, 'logs')
  cfg.profileDir = join(ROOT, 'profiles', 'hosts')
  cfg.assetsDir = join(ROOT, 'assets')
  cfg.backupDir = join(cfg.stateDir, 'host-backups')
  cfg.captureDir = join(cfg.stateDir, 'capture')

  cfg.hostRoot = detectHost(cfg.hostRootOverride || null)
  if (!cfg.hostRoot) {
    // Path statis tidak cocok -> deteksi empat tingkat (eksplisit / env / proses / path umum / registri)
    const found = findHostRoot({ explicit: cfg.hostRootOverride || '' })
    if (found.root) cfg.hostRoot = found.root
  }
  cfg.binaryPath = cfg.hostRoot ? join(cfg.hostRoot, cfg.host.binary) : null
  cfg.asarPath = cfg.hostRoot ? join(cfg.hostRoot, cfg.host.asar) : null
  cfg.asarOrigPath = cfg.asarPath ? cfg.asarPath + '.armor-orig' : null
  return cfg
}

export function detectHost(explicit = null) {
  // Penunjukan eksplisit menjadi prioritas; sisanya diserahkan ke deteksi empat tingkat (proses -> path umum -> registri), path statis hanya cadangan
  if (explicit) return existsSync(explicit) ? explicit : null
  const marker = IS_MAC ? join('MacOS', 'Antigravity') : 'Antigravity.exe'
  for (const r of DEFAULTS.host.roots) {
    if (r && existsSync(join(r, marker))) return r
  }
  return null
}

export { findHostRoot, describeMissing } from './hostfind.mjs'

/** Membaca version dari package.json di dalam asar (langsung mengambil lewat offset header tanpa dependensi eksternal) */
export function asarVersion(asarPath) {
  try {
    const buf = readFileSync(asarPath)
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
