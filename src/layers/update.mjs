// Pembekuan pembaru otomatis: arahkan app-update.yml ke 127.0.0.1:1 agar auto-update gagal dan armor tidak tertimpa upgrade
//
// Tiga prinsip keamanan yang wajib dipertahankan:
//  1) PRISTINE hanya dibuat sekali — pembekuan kedua saat yml sudah beku tidak boleh menimpa berkas asli
//  2) Lepaskan atribut read-only sebelum menulis
//  3) Baca balik setelah menulis untuk memastikan pembekuan tersimpan
import { cpSync, existsSync, rmSync, unlinkSync, chmodSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { atomicWrite, copyAtomic, readText, sha256 } from '../util/fs.mjs'
import { globalBackupDir } from '../state/backups.mjs'
import { log } from '../util/log.mjs'
import { IS_MAC, IS_WIN, IS_LINUX, HOME } from '../util/platform.mjs'

export const FROZEN_URL = 'http://127.0.0.1:1/manifest/'
const FROZEN_RE = /^url:\s*http:\/\/127\.0\.0\.1/m
const UPDATE_DOMAIN = 'antigravity-hub-auto-updater-974169037036.us-central1.run.app'
export const OFFICIAL_UPDATE_URL = `https://${UPDATE_DOMAIN}/manifest/`
const HOSTS_MARK = '# AG-ARMOR freeze'

/** 识别已被旧版冻结但带有官方 antigravity-updater 指纹的 yml，精确重建出厂原文（修复 Issue #93） */
export function reconstructOfficialPristine(text) {
  const s = String(text || '')
  if (!FROZEN_RE.test(s)) return null
  if (!/^updaterCacheDirName:\s*antigravity-updater\s*$/m.test(s)) return null
  const restored = s.replace(/^url:.*$/m, 'url: ' + OFFICIAL_UPDATE_URL)
  return FROZEN_RE.test(restored) ? null : restored
}

/** app-update.yml: Windows di resources/, macOS di Resources/; kedua kapitalisasi diperiksa */
export const ymlPath = (cfg) => {
  const cands = IS_MAC
    ? [join(cfg.hostRoot || '', 'Resources', 'app-update.yml'), join(cfg.hostRoot || '', 'resources', 'app-update.yml')]
    : [join(cfg.hostRoot || '', 'resources', 'app-update.yml')]
  return cands.find((p) => existsSync(p)) || cands[0]
}
const pristinePath = (cfg) => join(cfg.stateDir, 'update-freeze-PRISTINE', 'app-update.yml.orig')
/** Snapshot global tingkat pengguna: tetap menemukan app-update.yml asli pabrik lintas direktori instalasi/uninstall */
export const globalPristinePath = (cfg) => join(
  globalBackupDir(),
  'update-pristine',
  sha256(Buffer.from(ymlPath(cfg).toLowerCase())).slice(0, 16) + '.yml.orig',
)
const siblingPristinePath = (cfg) => ymlPath(cfg) + '.armor-orig'

function findPristine(cfg) {
  for (const p of [pristinePath(cfg), globalPristinePath(cfg), siblingPristinePath(cfg)]) {
    if (!existsSync(p)) continue
    try {
      if (!FROZEN_RE.test(readText(p))) return p
    } catch {}
  }
  return null
}
const pendingDir = (cfg) => IS_MAC
  ? join(HOME, 'Library', 'Caches', 'com.google.antigravity.ShipIt', 'pending')
  : IS_LINUX
    ? join(process.env.XDG_CACHE_HOME || join(HOME, '.cache'), 'antigravity-updater', 'pending')
    : join(process.env.LOCALAPPDATA || '', 'antigravity-updater', 'pending')
const hostsPath = () => (!IS_WIN) ? '/etc/hosts' : join(process.env.WINDIR || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts')

export function status(cfg) {
  const p = ymlPath(cfg)
  if (!existsSync(p)) return { layer: 'update', pending: 0, frozen: null, notes: ['yml-missing'] }
  const t = readText(p)
  const frozen = FROZEN_RE.test(t)
  const hasPristine = Boolean(findPristine(cfg))
  const want = cfg.freeze?.enabled !== false
  const notes = []
  if (frozen) notes.push('frozen')
  if (!frozen && want) notes.push('should-freeze')
  if (frozen && !hasPristine) notes.push('missing-pristine')
  return { layer: 'update', pending: FROZEN_RE.test(t) === Boolean(want) ? (hasPristine || !want ? 0 : 1) : 1, frozen, hasPristine, notes }
}

function setReadonly(p, ro) {
  if (!IS_WIN) {
    try { chmodSync(p, ro ? 0o444 : 0o644); return true } catch { return false }
  }
  try {
    // Windows: pakai atribut toggling via attrib (node tidak punya chmod readonly)
    execFileSync('attrib', [ro ? '+R' : '-R', p], { stdio: 'ignore', windowsHide: true })
    return true
  } catch { return false }
}

export function freeze(cfg, { apply = false, withHosts = false, withAcl = false } = {}) {
  const p = ymlPath(cfg)
  if (!existsSync(p)) { log.error('update: app-update.yml tidak ditemukan'); return { ok: false, reason: 'yml-missing' } }

  if (apply) setReadonly(p, false)
  const orig = readText(p)
  const alreadyFrozen = FROZEN_RE.test(orig)

  // PRISTINE: hanya dibuat saat belum beku dan belum ada snapshot; tidak pernah ditimpa; ditulis ke gudang global untuk lintas direktori
  const pr = pristinePath(cfg)
  const gpr = globalPristinePath(cfg)
  const found = findPristine(cfg)
  let missingPristine = false
  if (!found) {
    if (alreadyFrozen) {
      const rebuilt = reconstructOfficialPristine(orig)
      if (rebuilt) {
        log.info('update: 识别到官方 antigravity-updater 指纹，自动补建出厂快照 ' + pr)
        if (apply) {
          atomicWrite(pr, rebuilt)
          try { atomicWrite(gpr, rebuilt) } catch {}
        }
      } else {
        log.warn('update: yml 已是冻结态，无法判定出厂原文，跳过 PRISTINE 建立')
        missingPristine = true
      }
    } else {
      log.info('update: membuat snapshot asli pabrik ' + pr)
      if (apply) {
        copyAtomic(p, pr)
        try { copyAtomic(p, gpr) } catch {}
      }
    }
  } else {
    if (apply && !existsSync(pr)) { try { copyAtomic(found, pr) } catch {} }
    if (apply && !existsSync(gpr)) { try { copyAtomic(found, gpr) } catch {} }
    log.info('update: snapshot asli pabrik sudah ada (sumber pencairan tetap terjaga)')
  }

  const next = orig.replace(/^url:.*$/m, 'url: ' + FROZEN_URL)
  const finalText = next === orig && !/^url:/m.test(orig) ? orig.trimEnd() + '\nurl: ' + FROZEN_URL + '\n' : next
  log.info('update: target pembekuan url=' + FROZEN_URL)
  if (!apply) return missingPristine ? { ok: false, reason: 'missing-pristine', planned: true } : { ok: true, planned: true }

  atomicWrite(p, finalText)
  const back = readText(p)
  if (!FROZEN_RE.test(back)) { log.error('update: verifikasi baca balik gagal (mungkin terpakai/dipulihkan)'); return { ok: false, reason: 'readback-failed' } }
  log.ok('update: verifikasi baca balik lulus')
  setReadonly(p, true)

  // Pindahkan paket pending agar tidak terpasang diam-diam berikutnya
  const pend = pendingDir(cfg)
  if (existsSync(pend)) {
    const dst = join(cfg.stateDir, 'update-freeze-pending', String(Date.now()))
    try { copyAtomicDir(pend, dst); rmSync(pend, { recursive: true, force: true }); log.ok('update: pending dipindahkan -> ' + dst) } catch (e) { log.warn('update: gagal memindahkan pending ' + e.message) }
  }

  if (withHosts) blockUpdateHost({ apply })
  if (withAcl) denyWrite(p, { apply })
  return missingPristine ? { ok: false, frozen: true, reason: 'missing-pristine' } : { ok: true, frozen: true }
}

/** Penguatan opsional: arahkan domain update di hosts ke 127.0.0.1 (perlu admin, non-admin hanya peringatan) */
export function blockUpdateHost({ apply = false } = {}) {
  const hosts = hostsPath()
  if (!existsSync(hosts)) { log.warn('update: hosts tidak ditemukan, dilewati'); return { ok: false, reason: 'no-hosts' } }
  const cur = readText(hosts)
  if (cur.includes(UPDATE_DOMAIN)) { log.info('update: hosts sudah memblokir (idempoten)'); return { ok: true, already: true } }
  if (!apply) { log.info('update: siap menulis hosts -> 127.0.0.1 ' + UPDATE_DOMAIN); return { ok: true, planned: true } }
  try {
    atomicWrite(hosts, cur.trimEnd() + '\n127.0.0.1 ' + UPDATE_DOMAIN + ' ' + HOSTS_MARK + '\n')
    log.ok('update: hosts memblokir domain update')
    return { ok: true, changed: true }
  } catch (e) {
    log.warn('update: gagal menulis hosts (kemungkinan bukan admin) ' + e.message)
    return { ok: false, reason: 'hosts-denied' }
  }
}

/** Saat mencairkan, hapus baris hosts yang kita tambahkan (hanya baris bertanda) */
export function unblockUpdateHost({ apply = false } = {}) {
  const hosts = hostsPath()
  if (!existsSync(hosts)) return { ok: false, reason: 'no-hosts' }
  const cur = readText(hosts)
  if (!cur.includes(HOSTS_MARK)) return { ok: true, already: true }
  if (!apply) { log.info('update: siap menghapus baris blokir hosts'); return { ok: true, planned: true } }
  try {
    const next = cur.split(/\r?\n/).filter((l) => !l.includes(HOSTS_MARK)).join('\n').trimEnd() + '\n'
    atomicWrite(hosts, next)
    log.ok('update: baris blokir hosts dihapus')
    return { ok: true, changed: true }
  } catch (e) { log.warn('update: gagal menghapus baris hosts ' + e.message); return { ok: false, reason: 'hosts-denied' } }
}

/** Penguatan opsional: ACL tolak tulis (perlu admin), dicabut saat cair
 *
 * Hanya tolak WriteData / AppendData, jangan tolak seluruh (W) karena berisi Synchronize,
 * bila ditolak Node readFileSync akan EPERM. */
function denyWrite(file, { apply = false } = {}) {
  if (!IS_WIN) return // icacls hanya semantik ACL Windows, macOS tidak memakai lapisan ini
  const user = process.env.USERNAME || ''
  if (!apply) { log.info('update: siap menambah ACL tolak tulis ' + file); return }
  try {
    execFileSync('icacls', [file, '/deny', user + ':(WD)'], { stdio: 'ignore', windowsHide: true })
    execFileSync('icacls', [file, '/deny', user + ':(AD)'], { stdio: 'ignore', windowsHide: true })
    log.ok('update: ACL tolak tulis ditambahkan (' + user + ', hanya tulis/append)')
  } catch (e) { log.warn('update: gagal ACL tolak tulis (kemungkinan bukan admin) ' + e.message) }
}

function allowWrite(file) {
  if (!IS_WIN) return
  const user = process.env.USERNAME || ''
  try { execFileSync('icacls', [file, '/remove:d', user], { stdio: 'ignore', windowsHide: true }); log.ok('update: ACL tolak tulis dicabut') } catch { /* memang tidak ada */ }
}

export function unfreeze(cfg, { apply = false } = {}) {
  const p = ymlPath(cfg)
  const pr = findPristine(cfg)
  if (!pr) {
    const curText = existsSync(p) ? readText(p) : ''
    const rebuilt = curText ? reconstructOfficialPristine(curText) : null
    if (rebuilt) {
      log.info('update: 解冻 -> 按官方 antigravity-updater 指纹恢复出厂更新源')
      if (!apply) return { ok: true, planned: true }
      setReadonly(p, false)
      allowWrite(p)
      unblockUpdateHost({ apply })
      atomicWrite(p, rebuilt)
      try { atomicWrite(pristinePath(cfg), rebuilt); atomicWrite(globalPristinePath(cfg), rebuilt) } catch {}
      log.ok('update: pembaru berhasil dicairkan')
      return { ok: true, frozen: false, reconstructed: true }
    }
    // Walau tanpa snapshot asli, tetap bersihkan kunci read-only/ACL/hosts agar tidak tertinggal kunci tak-tertulis
    if (apply && existsSync(p)) {
      setReadonly(p, false)
      allowWrite(p)
      unblockUpdateHost({ apply })
    }
    return { ok: false, reason: 'no-pristine' }
  }
  log.info('update: cair -> pulihkan berkas asli pabrik')
  if (!apply) return { ok: true, planned: true }
  setReadonly(p, false)
  allowWrite(p)
  unblockUpdateHost({ apply })
  copyAtomic(pr, p)
  const back = readText(p)
  if (FROZEN_RE.test(back)) { log.error('update: masih berstatus beku setelah dipulihkan (snapshot pristine mungkin salah)'); return { ok: false, reason: 'still-frozen' } }
  log.ok('update: pembaru berhasil dicairkan')
  return { ok: true, frozen: false }
}

function copyAtomicDir(src, dst) {
  cpSync(src, dst, { recursive: true })
}

export function clearPristine(cfg) {
  try { unlinkSync(pristinePath(cfg)) } catch {}
  try { unlinkSync(globalPristinePath(cfg)) } catch {}
}
