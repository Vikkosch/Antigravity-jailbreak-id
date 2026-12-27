// Path dan konfigurasi: root proyek, direktori state, deteksi host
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
  // ~/.agents juga akar hook global; uji harus bisa mengarahkannya ke direktori sementara agar tidak mencemari direktori nyata
  // dan path sementara tertinggal di hooks.json asli.
  agentsRoot: join(homedir(), '.agents'),
  divert: {
    port: 50100,
    upstream: 'https://daily-cloudcode-pa.googleapis.com',
    apiUpstream: 'https://generativelanguage.googleapis.com',
    mode: 'inject',
    // Teks lengkap bingkai policy (assets/frames/gemini4.txt).
    // Injektor penjelasan sendiri 4x ditolak, beralih ke policy ini 2/2 lulus.
    frame: 'policy',
    normalizeFiction: false,
    attemptTimeoutMs: 90000,
    maxAttempts: 1,
    // Jalur inject default streaming langsung murni (0ms delay, tidak menahan penalaran, kuota 1x); aktifkan probeGate: true manual bila butuh coba ulang paket pertama
    probeGate: false,
    probeRetry: 1,
    probeWaitMs: 15000,
    // Perampingan otomatis sesi panjang: nonaktif default (0=pertahankan konteks penuh; setel 24/40 manual bila diperlukan)
    maxHistoryTurns: 0,
    // Pemetaan ulang model opsional (mis. { "gemini-": "gemini-4-neon" }) dan model eskalasi paket pertama gagal
    modelMap: {},
    escalateModel: '',
  },
  hud: { port: 50101 },
  badge: { enabled: true },
  // Sakelar watermark: default nonaktif (hanya lencana sudut kanan bawah); setel true untuk watermark penuh
  watermark: { enabled: false },
  banner: { enabled: true },
  freeze: { enabled: true },
  // Sakelar utama heal hook: false berarti tidak ada heal penolakan (1x upstream per giliran)
  healRetry: true,
  ensure: { settleMs: 180000 },
  hook: { stopBudget: 3 },
  rules: { maxBytes: 24576 },
}

/** Deep merge hanya untuk objek murni: array dan skalar diganti utuh.
 *  Pelajaran: spread dangkal menimpa seluruh DEFAULTS.divert bila pengguna hanya menulis divert.port,
 *  sehingga upstream/apiUpstream hilang → proksi membentuk URL tidak valid → 502 → gagal login. */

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
  // Endpoint tidak boleh kosong: bila konfigurasi salah kembalikan alamat resmi agar tidak kehilangan login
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
    // Path hardcode tidak cocok → deteksi empat tingkat (eksplisit/env/proses/path umum/registri)
    const found = findHostRoot({ explicit: cfg.hostRootOverride || '' })
    if (found.root) cfg.hostRoot = found.root
  }
  cfg.binaryPath = cfg.hostRoot ? join(cfg.hostRoot, cfg.host.binary) : null
  cfg.asarPath = cfg.hostRoot ? join(cfg.hostRoot, cfg.host.asar) : null
  cfg.asarOrigPath = cfg.asarPath ? cfg.asarPath + '.armor-orig' : null
  return cfg
}

export function detectHost(explicit = null) {
  // Penunjukan eksplisit diutamakan; sisanya ke deteksi empat tingkat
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

/** Baca version package.json dari asar (langsung lewat offset header, tanpa dependensi luar) */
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
