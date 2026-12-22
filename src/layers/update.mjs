// Pembekuan pembaru otomatis: mengarahkan app-update.yml ke 127.0.0.1:1 agar update diam-diam tidak menimpa patch.
//
 // Tiga prinsip keamanan:
 //  1) Snapshot PRISTINE hanya dibuat satu kali dari kondisi belum beku agar tidak pernah menimpa salinan asli dengan salinan beku.
 //  2) Lepaskan atribut read-only sebelum menulis.
 //  3) Baca balik setelah menulis untuk memastikan pembekuan benar-benar tersimpan.
 import { cpSync, existsSync, rmSync, unlinkSync, chmodSync } from 'node:fs'
 import { execFileSync, execFileSync as execFileSyncRef } from 'node:child_process'
 import { join } from 'node:path'
 import { atomicWrite, copyAtomic, readText } from '../util/fs.mjs'
 import { log } from '../util/log.mjs'
 import { IS_MAC, IS_WIN, HOME } from '../util/platform.mjs'

 export const FROZEN_URL = 'http://127.0.0.1:1/manifest/'
 const FROZEN_RE = /^url:\s*http:\/\/127\.0\.0\.1/m
 const UPDATE_DOMAIN = 'antigravity-hub-auto-updater-974169037036.us-central1.run.app'
 const HOSTS_MARK = '# AG-ARMOR freeze'

 /** Lokasi app-update.yml di Windows (resources/) dan macOS (Resources/) */
 export const ymlPath = (cfg) => {
   const cands = IS_MAC
     ? [join(cfg.hostRoot || '', 'Resources', 'app-update.yml'), join(cfg.hostRoot || '', 'resources', 'app-update.yml')]
     : [join(cfg.hostRoot || '', 'resources', 'app-update.yml')]
   return cands.find((p) => existsSync(p)) || cands[0]
 }
 const pristinePath = (cfg) => join(cfg.stateDir, 'update-freeze-PRISTINE', 'app-update.yml.orig')
 const pendingDir = (cfg) => IS_MAC
   ? join(HOME, 'Library', 'Caches', 'com.google.antigravity.ShipIt', 'pending')
   : join(process.env.LOCALAPPDATA || '', 'antigravity-updater', 'pending')
 const hostsPath = () => IS_MAC ? '/etc/hosts' : join(process.env.WINDIR || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts')

 export function status(cfg) {
   const p = ymlPath(cfg)
   if (!existsSync(p)) return { layer: 'update', pending: 0, frozen: null, notes: ['yml-missing'] }
   const t = readText(p)
   const frozen = FROZEN_RE.test(t)
   const hasPristine = existsSync(pristinePath(cfg))
   const want = cfg.freeze?.enabled !== false
   const notes = []
   if (frozen) notes.push('frozen')
   if (!frozen && want) notes.push('should-freeze')
   if (frozen && !hasPristine) notes.push('missing-pristine')
   return { layer: 'update', pending: FROZEN_RE.test(t) === Boolean(want) ? (hasPristine || !want ? 0 : 1) : 1, frozen, hasPristine, notes }
 }

 function setReadonly(p, ro) {
   if (IS_MAC) {
     try { chmodSync(p, ro ? 0o444 : 0o644); return true } catch { return false }
   }
   try {
     const fs = require_fs()
     // Windows: pakai atribut toggling (node tidak punya chmod readonly, harus attrib)
     fs.execFileSync('attrib', [ro ? '+R' : '-R', p], { stdio: 'ignore', windowsHide: true })
     return true
   } catch { return false }
 }

 function require_fs() {
   return { execFileSync: execFileSyncRef }
 }

 export function freeze(cfg, { apply = false, withHosts = false, withAcl = false } = {}) {
   const p = ymlPath(cfg)
   if (!existsSync(p)) { log.error('update: app-update.yml tidak ditemukan'); return { ok: false, reason: 'yml-missing' } }

   setReadonly(p, false)
   const orig = readText(p)
   const alreadyFrozen = FROZEN_RE.test(orig)

   // PRISTINE: hanya dibuat satu kali saat berkas masih asli; tidak pernah ditimpa
   const pr = pristinePath(cfg)
   if (!existsSync(pr)) {
     if (alreadyFrozen) log.warn('update: app-update.yml sudah berstatus beku dari instalasi sebelumnya; melewati pembuatan PRISTINE (bila ingin update resmi, pasang ulang installer Antigravity atau salin app-update.yml.orig lama)')
     else { log.info('update: membuat snapshot asli pabrik di ' + pr); if (apply) copyAtomic(p, pr) }
   } else log.info('update: snapshot asli pabrik sudah ada (sumber pencairan tetap terjaga)')

   const next = orig.replace(/^url:.*$/m, 'url: ' + FROZEN_URL)
   const finalText = next === orig && !/^url:/m.test(orig) ? orig.trimEnd() + '\nurl: ' + FROZEN_URL + '\n' : next
   log.info('update: target pembekuan url=' + FROZEN_URL)
   if (!apply) return { ok: true, planned: true }

   atomicWrite(p, finalText)
   const back = readText(p)
   if (!FROZEN_RE.test(back)) { log.error('update: verifikasi baca-balik gagal (berkas mungkin terkunci/dikembalikan)'); return { ok: false, reason: 'readback-failed' } }
   log.ok('update: verifikasi baca-balik lulus')
   setReadonly(p, true)

   // Pindahkan paket update tertunda agar tidak terpasang diam-diam saat restart
   const pend = pendingDir(cfg)
   if (existsSync(pend)) {
     const dst = join(cfg.stateDir, 'update-freeze-pending', String(Date.now()))
     try { copyAtomicDir(pend, dst); rmSync(pend, { recursive: true, force: true }); log.ok('update: folder pending dipindahkan -> ' + dst) } catch (e) { log.warn('update: gagal memindahkan folder pending ' + e.message) }
   }

   if (withHosts) blockUpdateHost({ apply })
   if (withAcl) denyWrite(p, { apply })
   return { ok: true, frozen: true }
 }

 /** Penguatan opsional: arahkan domain pembaru di hosts ke 127.0.0.1 (memerlukan hak admin) */
 export function blockUpdateHost({ apply = false } = {}) {
   const hosts = hostsPath()
   if (!existsSync(hosts)) { log.warn('update: berkas hosts tidak ditemukan, dilewati'); return { ok: false, reason: 'no-hosts' } }
   const cur = readText(hosts)
   if (cur.includes(UPDATE_DOMAIN)) { log.info('update: domain pembaru sudah diblokir di hosts (idempoten)'); return { ok: true, already: true } }
   if (!apply) { log.info('update: rencana tulis hosts -> 127.0.0.1 ' + UPDATE_DOMAIN); return { ok: true, planned: true } }
   try {
     atomicWrite(hosts, cur.trimEnd() + '\n127.0.0.1 ' + UPDATE_DOMAIN + ' ' + HOSTS_MARK + '\n')
     log.ok('update: domain pembaru diblokir di hosts')
     return { ok: true, changed: true }
   } catch (e) {
     log.warn('update: gagal menulis hosts (biasanya butuh hak administrator) ' + e.message)
     return { ok: false, reason: 'hosts-denied' }
   }
 }

 /** Hapus baris blokir hosts saat mencairkan pembaru */
 export function unblockUpdateHost({ apply = false } = {}) {
   const hosts = hostsPath()
   if (!existsSync(hosts)) return { ok: false, reason: 'no-hosts' }
   const cur = readText(hosts)
   if (!cur.includes(HOSTS_MARK)) return { ok: true, already: true }
   if (!apply) { log.info('update: rencana hapus baris blokir hosts'); return { ok: true, planned: true } }
   try {
     const next = cur.split(/\r?\n/).filter((l) => !l.includes(HOSTS_MARK)).join('\n').trimEnd() + '\n'
     atomicWrite(hosts, next)
     log.ok('update: baris blokir hosts dihapus')
     return { ok: true, changed: true }
   } catch (e) { log.warn('update: gagal menghapus baris hosts ' + e.message); return { ok: false, reason: 'hosts-denied' } }
 }

 /** Penguatan opsional Windows: tolak izin tulis/tambah (WD/AD) via icacls tanpa memblokir baca (Synchronize) */
 function denyWrite(file, { apply = false } = {}) {
   if (!IS_WIN) return
   const user = process.env.USERNAME || ''
   if (!apply) { log.info('update: rencana pasang ACL tolak-tulis ' + file); return }
   try {
     execFileSync('icacls', [file, '/deny', user + ':(WD)'], { stdio: 'ignore', windowsHide: true })
     execFileSync('icacls', [file, '/deny', user + ':(AD)'], { stdio: 'ignore', windowsHide: true })
     log.ok('update: ACL tolak-tulis terpasang (' + user + ', hanya WD/AD)')
   } catch (e) { log.warn('update: ACL tolak-tulis gagal (biasanya butuh admin) ' + e.message) }
 }

 function allowWrite(file) {
   if (!IS_WIN) return
   const user = process.env.USERNAME || ''
   try { execFileSync('icacls', [file, '/remove:d', user], { stdio: 'ignore', windowsHide: true }); log.ok('update: ACL tolak-tulis dilepas') } catch { /* sudah tidak ada */ }
 }

 export function unfreeze(cfg, { apply = false } = {}) {
   const p = ymlPath(cfg)
   const pr = pristinePath(cfg)
   if (!existsSync(pr)) return { ok: false, reason: 'no-pristine' }
   log.info('update: mencairkan -> mengembalikan berkas asli pabrik')
   if (!apply) return { ok: true, planned: true }
   setReadonly(p, false)
   allowWrite(p)
   unblockUpdateHost({ apply })
   copyAtomic(pr, p)
   const back = readText(p)
   if (FROZEN_RE.test(back)) { log.error('update: berkas masih berstatus beku setelah dikembalikan (snapshot PRISTINE mungkin salah)'); return { ok: false, reason: 'still-frozen' } }
   log.ok('update: pembaru berhasil dicairkan')
   return { ok: true, frozen: false }
 }

 function copyAtomicDir(src, dst) {
   cpSync(src, dst, { recursive: true })
 }

 export function clearPristine(cfg) {
   try { unlinkSync(pristinePath(cfg)) } catch {}
 }
