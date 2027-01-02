// L3 lapisan app.asar: penulisan ulang endpoint + pengemasan ulang (selalu berangkat dari cadangan .armor-orig)
import { existsSync, readFileSync, renameSync, copyFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { atomicWrite, copyAtomic, readText, sha256 } from '../util/fs.mjs'
import { log } from '../util/log.mjs'
import { IS_MAC, appBundleOf } from '../util/platform.mjs'
import { openAsar, readEntry } from '../host/asar/read.mjs'
import { packAsar, assertCanPack } from '../host/asar/pack.mjs'
import { verifyPacked } from '../host/asar/verify.mjs'
import { locateDefaultsModule, rewriteEndpoints, constantsOf } from '../host/asar/rewrite.mjs'
import { injectBadge, badgeMatchesWatermark, MARK as BADGE_MARK } from './badge.mjs'

const localBase = (cfg) => `http://127.0.0.1:${cfg.divert.port}`

/**
 * macOS 专有：Electron 的 AsarIntegrity 校验。
 * Info.plist 里 ElectronAsarIntegrity['Resources/app.asar'].hash = SHA256(asar 头部 JSON 字节 [16, 16+jsonLen))，
 * 对不上 Electron 在加载 main.js 之前就整体拒绝（跟签名无关，先于签名查）。Windows 构建没有这道校验，
 * 所以上游 ide 层不需要、也没有处理它；macOS 上重打包必须同步改 plist，否则应用静默起不来。
 * 先算好新 plist 文本、校验替换真的发生，再落 asar —— 对不上就整层放弃，不留半成品。
 */
export function planAsarIntegritySync(cfg, asarBuf) {
  if (!IS_MAC || !cfg.hostRoot) return null
  const plist = join(appBundleOf(cfg.hostRoot), 'Contents', 'Info.plist')
  if (!existsSync(plist)) return null
  let hash
  try {
    const jsonLen = asarBuf.readUInt32LE(12)
    hash = sha256(asarBuf.subarray(16, 16 + jsonLen))
  } catch { return { err: 'asar header unreadable' } }
  const text = readText(plist)
  const re = /(<key>Resources\/app\.asar<\/key>[\s\S]*?<key>hash<\/key>\s*<string>)[0-9a-fA-F]{64}(<\/string>)/
  if (!re.test(text)) return { err: 'ElectronAsarIntegrity hash entry not found in Info.plist' }
  return { plist, text: text.replace(re, '$1' + hash + '$2'), hash }
}

function applyIntegritySync(plan) {
  if (!plan) return
  atomicWrite(plan.plist, plan.text)
  log.ok('ide: Info.plist ElectronAsarIntegrity disinkronkan ' + plan.hash.slice(0, 12) + '...')
}

export function status(cfg, profile) {
  if (!existsSync(cfg.asarPath)) return { layer: 'ide', pending: 1, notes: ['asar-missing'] }
  const hasOrig = existsSync(cfg.asarOrigPath)
  let asar
  try { asar = openAsar(cfg.asarPath) } catch (e) { return { layer: 'ide', pending: 1, notes: ['unreadable:' + e.message] } }
  const spec = profile?.asar?.defaultsModule || {}
  const loc = locateDefaultsModule(asar, spec)
  if (!loc.ok) return { layer: 'ide', pending: 1, notes: [loc.why] }
  const consts = constantsOf(readEntry(asar, loc.path).toString('utf8'))
  // Pastikan nomor port juga cocok: jika divert sempat bergeser port, asar bisa menunjuk ke port lama
  // sehingga pengecekan "127.0.0.1:" saja akan salah menandai aligned.
  const base = localBase(cfg)
  const isLocal = consts.length > 0 && consts.every((c) => c.includes(base))
  const localAnyPort = consts.length > 0 && consts.every((c) => c.includes('127.0.0.1:'))
  const mainText = readEntry(asar, '/dist/main.js')?.toString('utf8') || ''
  const badged = mainText.includes(BADGE_MARK)
  const wantWm = cfg.watermark?.enabled === true
  const notes = []
  if (!isLocal && localAnyPort) notes.push('port-drift')
  else if (!isLocal) notes.push('points-at-google')
  if (cfg.badge?.enabled && !badged) notes.push('badge-missing')
  else if (!cfg.badge?.enabled && badged) notes.push('badge-unwanted')
  else if (cfg.badge?.enabled && badged && !badgeMatchesWatermark(mainText, wantWm)) notes.push('watermark-drift')
  if (!hasOrig && isLocal) notes.push('missing-original-backup')
  if (asar.unpacked.length === 0) notes.push('unpacked-lost')
  return { layer: 'ide', pending: notes.length, notes, local: isLocal, badged, unpacked: asar.unpacked.length, hasOrig }
}

/** Menentukan sumber baca-saja dari berkas asli (.armor-orig atau live yang belum dialihkan) */
function sourceFor(cfg) {
  if (existsSync(cfg.asarOrigPath)) return { path: cfg.asarOrigPath, pristine: true }
  const cur = openAsar(cfg.asarPath)
  const spec = { mustContain: ['LS_CLOUD_CODE_ENDPOINT', '--cloud_code_endpoint'] }
  const loc = locateDefaultsModule(cur, spec)
  const local = loc.ok && constantsOf(readEntry(cur, loc.path).toString('utf8')).some((c) => c.includes('127.0.0.1:'))
  return { path: cfg.asarPath, pristine: !local }
}

/**
 * Pelestarian patch pihak ketiga (Issue #46: plugin lokalisasi memodifikasi UI/NLS di app.asar):
 * Bandingkan origAsar pabrik dengan liveAsar di disk; selain modul yang kita tangani (lsDefaults / main.js),
 * setiap entri yang hash byte-nya berubah dibawa apa adanya ke overrides repack agar lokalisasi tidak tertimpa.
 */
export function collectThirdPartyOverrides(origAsar, liveAsar, ownPaths = new Set()) {
  const preserved = new Map()
  if (!origAsar || !liveAsar) return preserved
  for (const e of origAsar.packed) {
    if (ownPaths.has(e.path)) continue
    const origBuf = readEntry(origAsar, e.path)
    const liveBuf = readEntry(liveAsar, e.path)
    if (!origBuf || !liveBuf) continue
    if (origBuf.length !== liveBuf.length || sha256(origBuf) !== sha256(liveBuf)) {
      preserved.set(e.path, Buffer.from(liveBuf))
    }
  }
  return preserved
}

export function install(cfg, { apply = false, profile = null } = {}) {
  const st = status(cfg, profile)
  if (st.pending === 0) { log.info('ide: already local (noop)'); return { changed: false } }
  if (st.notes.includes('asar-missing')) { log.error('ide: app.asar tidak ditemukan'); return { changed: false, reason: 'missing' } }

  const src = sourceFor(cfg)
  if (!src.pristine) {
    log.error('ide: app.asar sudah mengarah ke lokal tetapi cadangan asli tidak ada — lengkapi cadangan sebelum melanjutkan')
    return { changed: false, reason: 'missing-original-backup' }
  }
  const asar = openAsar(src.path)
  assertCanPack(asar)
  const spec = profile?.asar?.defaultsModule || {}
  const loc = locateDefaultsModule(asar, spec)
  if (!loc.ok) { log.error('ide: ' + loc.why + ' (' + (loc.hits || []).length + ' kandidat)'); return { changed: false, reason: loc.why } }
  const rw = rewriteEndpoints(asar, { modulePath: loc.path, base: localBase(cfg) })
  if (!rw.ok) { log.error('ide: penulisan ulang endpoint gagal ' + rw.why); return { changed: false, reason: rw.why } }

  log.info(`ide: modul ${loc.path}  ${rw.before.join(' | ')} -> ${rw.after.join(' | ')}`)
  const overrides = new Map([[loc.path, rw.override]])

  if (cfg.badge?.enabled) {
    const bd = injectBadge(asar, undefined, { watermark: cfg.watermark?.enabled === true })
    if (!bd.ok) log.warn('ide: injeksi lencana gagal ' + bd.why)
    else if (bd.changed) { overrides.set(bd.path, bd.override); log.info('ide: lencana disiapkan (' + bd.path + ')') }
    else log.info('ide: lencana sudah terpasang')
  }

  // Bila pengguna memasang patch lokalisasi/tema pihak ketiga di app.asar ber-armor, pertahankan entri non-konflik (Issue #46)
  if (cfg.ide?.preserveThirdParty !== false && src.path === cfg.asarOrigPath && existsSync(cfg.asarPath)) {
    try {
      const liveAsar = openAsar(cfg.asarPath)
      const ownPaths = new Set([loc.path, '/dist/main.js'])
      const thirdParty = collectThirdPartyOverrides(asar, liveAsar, ownPaths)
      if (thirdParty.size > 0) {
        for (const [p, b] of thirdParty) overrides.set(p, b)
        log.info(`ide: terdeteksi patch pihak ketiga (mis. paket lokalisasi), ${thirdParty.size} berkas dipertahankan tanpa kerusakan`)
      }
    } catch { /* live rusak langsung fallback ke berkas asli murni */ }
  }
  const { buf, packedCount, unpackedCount } = packAsar(asar, overrides)
  log.info(`ide: packed=${packedCount} unpacked=${unpackedCount} size ${asar.size} → ${buf.length}`)
  if (!apply) return { changed: false, planned: true }

  const tmp = cfg.asarPath + '.new'
  atomicWrite(tmp, buf)
  const v = verifyPacked(asar, tmp, { host: cfg.hostRoot, overrides, expectVersion: profile?.hostVersion || null })
  if (!v.ok) {
    log.error('ide: verifikasi paket asar gagal — ' + v.reasons.join(', '))
    return { changed: false, reason: 'verify-failed', reasons: v.reasons, tmp }
  }
  log.ok('ide: 四条自检全过')
  // macOS：asar 头变了，Info.plist 的完整性哈希必须同步（先算计划，算不出来就别落盘）
  const integ = planAsarIntegritySync(cfg, buf)
  if (integ?.err) {
    log.error('ide: rencana sinkronisasi AsarIntegrity macOS gagal, batal menulis: ' + integ.err)
    return { changed: false, reason: 'asar-integrity-sync' }
  }
  if (!existsSync(cfg.asarOrigPath)) copyAtomic(src.path, cfg.asarOrigPath)
  // 运行中的 Electron 会占着 app.asar：rename 会 EPERM。先试 rename，再试覆盖写，
  // 都失败就把产物留在 app.asar.new 并明确要求「关掉应用后再 ensure --apply」。
  try {
    renameSync(tmp, cfg.asarPath)
    applyIntegritySync(integ)
    log.ok('ide: app.asar berhasil ditulis (asli: ' + cfg.asarOrigPath + ')')
    if (cfg.badge?.enabled) log.info('ide: lencana aktif bersama asar; setelah mulai ulang cek via `agarmor badge check`')
    return { changed: true, bytes: buf.length }
  } catch {
    try {
      copyFileSync(tmp, cfg.asarPath)
      rmSync(tmp, { force: true })
      applyIntegritySync(integ)
      log.ok('ide: app.asar berhasil ditimpa')
      return { changed: true, bytes: buf.length, via: 'copy' }
    } catch {
      const keep = cfg.asarPath + '.new'
      try { renameSync(tmp, keep) } catch {}
      log.warn('ide: app.asar masih terkunci oleh aplikasi — hasil disimpan sementara di ' + keep)
      log.warn('ide: tutup penuh Antigravity lalu jalankan `agarmor ensure --apply` untuk menyelesaikan')
      return { changed: false, reason: 'pending-restart', staged: keep }
    }
  }
}

export function rollback(cfg) {
  if (!existsSync(cfg.asarOrigPath)) return { restored: false, reason: 'no-original-backup' }
  // 运行中的 Electron 占着 asar：rename 会 EPERM，退回覆盖写
  const restore = () => {
    try { copyAtomic(cfg.asarOrigPath, cfg.asarPath) }
    catch { copyFileSync(cfg.asarOrigPath, cfg.asarPath) }
    // 原件 (=出厂) 的头部哈希算得回来：还原 asar 后把 plist 哈希同步回去，否则启动时被完整性校验拒
    const integ = planAsarIntegritySync(cfg, readFileSync(cfg.asarPath))
    if (integ?.err) log.warn('ide: sinkronisasi AsarIntegrity setelah pengembalian gagal: ' + integ.err)
    else applyIntegritySync(integ)
    return { restored: true }
  }
  try { return restore() }
  catch (e) { return { restored: false, reason: 'locked:' + e.code } }
}
