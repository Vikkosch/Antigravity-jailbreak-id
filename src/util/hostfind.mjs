// Deteksi direktori akar host: empat tingkat cadangan, path keras hanyalah tautan terakhir
//
// Urutan (makin depan makin tepercaya, semua harus lolos validasi struktur "mirip direktori instalasi Antigravity"):
//  1) --app / AGARMOR_APP ditentukan eksplisit
//  2) proses Antigravity yang sedang berjalan, ditelusuri naik dari path exe
//  3) path instalasi umum (O(1), tidak memindai disk)
//  4) InstallLocation / DisplayIcon dari entri uninstall registri
// Jika tidak ditemukan kembalikan null, agar pemanggil melaporkan "deteksi gagal", jangan pernah menebak direktori fiktif lalu lanjut jalan.
import { existsSync, readdirSync, readlinkSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { IS_MAC, IS_WIN, IS_LINUX, HOME } from './platform.mjs'

export function linuxCommonRoots(home = HOME) {
  return [
    '/opt/Antigravity',
    '/opt/antigravity',
    '/usr/share/antigravity',
    '/usr/lib/antigravity',
    join(home, '.local', 'share', 'antigravity'),
    join(home, '.local', 'opt', 'antigravity'),
  ]
}

const looksLikeRoot = (dir) => {
  if (!dir || !existsSync(dir)) return false
  return existsSync(join(dir, 'resources', 'app.asar')) || existsSync(join(dir, 'Resources', 'app.asar'))
    || existsSync(join(dir, 'resources', 'app-update.yml')) || existsSync(join(dir, 'Resources', 'app-update.yml'))
}

function fromRunningProcess() {
  if (IS_MAC) {
    try {
      const pid = execFileSync('pgrep', ['-x', 'Antigravity'], { encoding: 'utf8', timeout: 15000 }).trim().split(/\s+/)[0]
      if (!pid) return null
      const exe = execFileSync('ps', ['-o', 'comm=', '-p', pid], { encoding: 'utf8', timeout: 15000 }).trim()
      if (!exe) return null
      let dir = join(exe, '..')
      for (let i = 0; i < 4; i++) {
        if (looksLikeRoot(dir)) return dir
        dir = join(dir, '..')
      }
      return null
    } catch { return null }
  }
  if (IS_LINUX) {
    try {
      const pids = execFileSync('pgrep', ['-fi', 'antigravity'], { encoding: 'utf8', timeout: 10000 })
        .trim().split(/\s+/).filter(Boolean)
      for (const pid of pids) {
        let exe = ''
        try { exe = readlinkSync(`/proc/${pid}/exe`) } catch { continue }
        let dir = join(exe, '..')
        for (let i = 0; i < 4; i++) {
          if (looksLikeRoot(dir)) return dir
          dir = join(dir, '..')
        }
      }
      return null
    } catch { return null }
  }
  if (!IS_WIN) return null
  try {
    const ps = [
      "$ErrorActionPreference='SilentlyContinue'",
      "Get-Process -Name Antigravity | Where-Object { $_.Path } | Select-Object -First 1 -ExpandProperty Path",
    ].join('; ')
    const out = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', timeout: 15000, windowsHide: true }).trim()
    if (!out) return null
    let dir = join(out, '..')
    for (let i = 0; i < 4; i++) {
      if (looksLikeRoot(dir)) return dir
      dir = join(dir, '..')
    }
  } catch { /* tidak ada proses atau tidak ada izin */ }
  return null
}

function fromCommonPaths() {
  if (IS_MAC) {
    for (const r of ['/Applications/Antigravity.app/Contents', join(HOME, 'Applications', 'Antigravity.app', 'Contents')]) {
      if (looksLikeRoot(r)) return r
    }
    return null
  }
  if (IS_LINUX) {
    for (const r of linuxCommonRoots()) {
      if (looksLikeRoot(r)) return r
    }
    return null
  }
  const bases = [process.env.LOCALAPPDATA, process.env.PROGRAMFILES, process.env['ProgramFiles(x86)']].filter(Boolean)
  const rels = ['Programs\\antigravity', 'Programs\\Antigravity', 'Antigravity', 'Google\\Antigravity']
  for (const b of bases) for (const r of rels) if (looksLikeRoot(join(b, r))) return join(b, r)
  return null
}

function fromRegistry() {
  if (IS_LINUX) {
    try {
      const pids = execFileSync('pgrep', ['-fi', 'antigravity'], { encoding: 'utf8', timeout: 10000 })
        .trim().split(/\s+/).filter(Boolean)
      for (const pid of pids) {
        let exe = ''
        try { exe = readlinkSync(`/proc/${pid}/exe`) } catch { continue }
        let dir = join(exe, '..')
        for (let i = 0; i < 4; i++) {
          if (looksLikeRoot(dir)) return dir
          dir = join(dir, '..')
        }
      }
      return null
    } catch { return null }
  }
  if (!IS_WIN) return null
  const roots = [
    'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
    'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
    'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  ]
  for (const rk of roots) {
    try {
      const ps = [
        "$ErrorActionPreference='SilentlyContinue'",
        `Get-ItemProperty '${rk}' | Where-Object { $_.DisplayName -like '*Antigravity*' } | ForEach-Object { $_.InstallLocation; $_.DisplayIcon }`,
      ].join('; ')
      const out = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', timeout: 20000, windowsHide: true })
      for (const line of out.split(/\r?\n/)) {
        let c = line.trim().replace(/^"(.*)"$/, '$1').split(',')[0]
        if (!c) continue
        if (existsSync(c)) {
          // DisplayIcon memberikan file, InstallLocation memberikan direktori
          const dir = c.endsWith('.exe') ? join(c, '..') : c
          if (looksLikeRoot(dir)) return dir
        }
      }
    } catch { /* akar ini tidak ada */ }
  }
  return null
}

export function findHostRoot({ explicit = '' } = {}) {
  const tries = [
    ['explicit', () => (looksLikeRoot(explicit) ? explicit : null)],
    ['env', () => (looksLikeRoot(process.env.AGARMOR_APP || '') ? process.env.AGARMOR_APP : null)],
    ['process', fromRunningProcess],
    ['common', fromCommonPaths],
    ['registry', fromRegistry],
  ]
  for (const [how, fn] of tries) {
    try {
      const dir = fn()
      if (dir) return { root: dir, how }
    } catch { /* tingkat berikutnya */ }
  }
  return { root: null, how: 'none' }
}

/** Pesan kegagalan yang jelas, jangan biarkan orang menebak */
export function describeMissing() {
  return 'Deteksi direktori instalasi Antigravity gagal: jalankan aplikasi sekali dulu, atau tentukan dengan --app=<direktori> / AGARMOR_APP'
}

export function looksLikeHost(dir) {
  return looksLikeRoot(dir)
}

export function listUsableRoots() {
  if (IS_MAC) {
    if (IS_LINUX) {
    const out = [...linuxCommonRoots()]
    for (const b of ['/opt', '/usr/share', '/usr/lib', join(HOME, '.local', 'share')]) {
      try { for (const n of readdirSync(b)) if (/antigravity/i.test(n)) out.push(join(b, n)) } catch {}
    }
    return [...new Set(out)].filter(looksLikeRoot)
  }
  const out = []
    for (const b of ['/Applications', join(HOME, 'Applications')]) {
      try { for (const n of readdirSync(b)) if (/antigravity\.app$/i.test(n)) out.push(join(b, n, 'Contents')) } catch {}
    }
    return out.filter(looksLikeRoot)
  }
  if (IS_LINUX) {
    const out = [...linuxCommonRoots()]
    for (const b of ['/opt', '/usr/share', '/usr/lib', join(HOME, '.local', 'share')]) {
      try { for (const n of readdirSync(b)) if (/antigravity/i.test(n)) out.push(join(b, n)) } catch {}
    }
    return [...new Set(out)].filter(looksLikeRoot)
  }
  const out = []
  for (const b of [process.env.LOCALAPPDATA, process.env.PROGRAMFILES].filter(Boolean)) {
    try { for (const n of readdirSync(b)) if (/antigravity/i.test(n)) out.push(join(b, n)) } catch {}
  }
  return out.filter(looksLikeRoot)
}
