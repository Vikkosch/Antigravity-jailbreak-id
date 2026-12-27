// L5 lapisan binary: patch panjang-byte identik (idempoten, cadangan asli SHA-256, rollback otomatis bila verify gagal)
import { existsSync, readFileSync, renameSync, copyFileSync, rmSync, chmodSync, openSync, readSync, closeSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { atomicWrite, sha256, writeJson } from '../util/fs.mjs'
import { log } from '../util/log.mjs'
import { applyEdits, diffRanges, changesWithin, resolveOverlaps } from '../util/bytes.mjs'
import { planEdits } from '../host/anchors.mjs'
import { guidelineEdits, renameEdits, scanGuidelines, rollbackTable } from './guidelines.mjs'
import { verifyBinary } from '../host/verify.mjs'
import { shapeGate, OWN_MARKER_DEFAULT } from '../host/profile.mjs'
import { saveOriginal, restoreOriginal, refreshStaleOriginal, getOriginal, originalKeyFor } from '../state/backups.mjs'
import { clearStamp, writeStamp } from '../state/stamp.mjs'
import { IS_MAC, IS_WIN, adhocSignFile } from '../util/platform.mjs'
export const BINARY_LAYER = true

export function status(cfg, profile) {
  if (!existsSync(cfg.binaryPath)) return { layer: 'binary', pending: 1, notes: ['binary-missing'] }
  const buf = readFileSync(cfg.binaryPath)
  const g = shapeGate(cfg, profile, buf)
  const v = verifyBinary(cfg, profile)
  const notes = [...g.problems]
  if (g.shape === 'foreign') notes.push('need-reanchor')
  if (g.shape === 'foreign-armor') notes.push('foreign-armor')
  if (g.shape === 'armored-residual' && !v.clean) notes.push('residual:' + g.pending)
  // Kondisi belum terpasang atau verifikasi gagal masuk ke daftar pending
  if (!v.clean && !['foreign', 'foreign-armor'].includes(g.shape)) notes.push(...v.reasons.slice(0, 3))
  // Sudah di-patch tetapi tidak ada berkas asli di gudang cadangan -> pencopotan tidak akan bisa mengembalikan exe
  if (g.armored && !originalKeyFor(cfg, cfg.binaryPath)) notes.push('no-original')
  return { layer: 'binary', pending: notes.length, notes, shape: g.shape, covered: g.pending, total: g.total }
}

/** Uji eksekusi langsung: jalankan `--stamp` pada biner hasil patch sebelum menukar berkas utama */
export function stampCheck(exePath, { timeoutMs = 15000 } = {}) {
  let target = exePath
  let cleanupPath = null
  if (!IS_WIN) {
    // atomicWrite menulis salinan tanpa bit eksekusi di macOS/Linux, tambahkan dulu (tmp ini akan di-rename ke host, pertahankan 755).
    try { chmodSync(exePath, 0o755) } catch {}
  }
  if (IS_MAC) {
    // Di arm64, Mach-O dengan tanda tangan tidak valid langsung dimatikan kernel; uji mandiri harus menjalankan salinan bertanda tangan;
    // tetapi menandatangani tmp langsung akan mengubah panjang berkas dan melanggar invarian panjang-tetap, verify langsung rollback.
    // Cara benar: tandatangani salinan sekali pakai untuk --stamp, tmp tetap tanpa tanda tangan dan panjang tetap, lalu bundle ditandatangani ulang codesign --deep.
    if (isMachO(exePath)) {
      cleanupPath = exePath + '.stamptest'
      try {
        copyFileSync(exePath, cleanupPath)
        chmodSync(cleanupPath, 0o755)
        adhocSignFile(cleanupPath)
        target = cleanupPath
      } catch { cleanupPath = null; target = exePath }
    }
  }
  try {
    const out = execFileSync(target, ['--stamp'], { timeout: timeoutMs, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    return { ok: true, out: String(out).trim().split('\n')[0] || 'ok' }
  } catch (e) {
    return { ok: false, err: (e.stderr || e.message || '').toString().slice(0, 200) }
  } finally {
    if (cleanupPath) { try { rmSync(cleanupPath, { force: true }) } catch {} }
  }
}

function isMachO(p) {
  let fd
  try {
    fd = openSync(p, 'r')
    const b = Buffer.alloc(4)
    readSync(fd, b, 0, 4, 0)
    const magics = ['feedfacf', 'cffaedfe', 'cafebabe', 'bebafeca']
    return magics.includes(b.toString('hex'))
  } catch { return false } finally { if (fd !== undefined) { try { closeSync(fd) } catch {} } }
}

function swapInto(cfg, tmp, { force = false } = {}) {
  // Biner yang masih dikunci proses akan dicoba ulang hingga 20x700ms; dengan --force, sisa pohon proses dihentikan pada iterasi ke-6.
  for (let i = 0; i < 20; i++) {
    try { renameSync(tmp, cfg.binaryPath); return 'renamed' } catch { sleepSync(700) }
    if (force && i === 6) killHostTree()
  }
  for (let i = 0; i < 8; i++) {
    try { copyFileSync(tmp, cfg.binaryPath); rmSync(tmp, { force: true }); return 'copied' } catch { sleepSync(700) }
  }
  return 'locked'
}

/** Penghentian paksa sisa pohon proses host (Windows / macOS) */
function killHostTree() {
  if (!IS_WIN) {
    for (const n of ['Antigravity', 'language_server']) {
      try { execFileSync('pkill', ['-9', '-f', n], { stdio: 'ignore', timeout: 15000 }) } catch {}
    }
    return
  }
  for (const n of ['Antigravity.exe', 'language_server.exe']) {
    try { execFileSync('taskkill', ['/F', '/T', '/IM', n], { stdio: 'ignore', timeout: 15000, windowsHide: true }) } catch { /* proses tidak ada */ }
  }
}

function sleepSync(ms) {
  try { execFileSync(process.execPath, ['-e', `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,${ms})`], { stdio: 'ignore', windowsHide: true }) } catch { /* usaha terbaik */ }
}

export function install(cfg, { apply = false, profile, force = false } = {}) {
  const marker = profile?.binary?.marker || OWN_MARKER_DEFAULT
  let buf = readFileSync(cfg.binaryPath)
  let g = shapeGate(cfg, profile, buf)

  if (g.shape === 'foreign' && !force) { log.error('binary: bentuk foreign, jalankan reanchor terlebih dahulu'); return { changed: false, reason: 'need-reanchor' } }
  if (g.shape === 'foreign-armor' && !force) { log.error('binary: terdeteksi lapisan asing, gunakan --force-foreign bila ingin menimpa'); return { changed: false, reason: 'foreign-armor' } }
  if (g.shape === 'armored' && verifyBinary(cfg, profile).clean) {
    const hasOrig = Boolean(originalKeyFor(cfg, cfg.binaryPath))
    if (!hasOrig) {
      log.warn('binary: sudah terpasang tetapi berkas asli tidak ditemukan di gudang cadangan — pencopotan tidak akan bisa mengembalikan exe')
      log.warn('        solusi: kembalikan dulu lewat copot.cmd dari instalasi lama atau pasang ulang language_server.exe asli')
      return { changed: false, reason: 'no-original', warning: true }
    }
    log.info('binary: already armored & clean (noop)')
    return { changed: false }
  }

  // Kondisi patch sebagian: kembalikan berkas asli dulu sebelum mem-patch ulang
  let origKey = originalKeyFor(cfg, cfg.binaryPath)
  if (g.armored && !verifyBinary(cfg, profile).clean) {
    log.warn('binary: sudah di-patch tetapi masih ada sisa jangkar; mengembalikan berkas asli sebelum patch ulang')
    const orig = origKey ? getOriginal(cfg, origKey) : null
    if (!orig) { log.error('binary: berkas asli tidak ditemukan; jalankan rollback --layer=binary'); return { changed: false, reason: 'no-original' } }
    if (apply) { atomicWrite(cfg.binaryPath, orig.buf); buf = orig.buf; g = shapeGate(cfg, profile, buf) }
    else buf = orig.buf
  }

  const plan = planEdits(buf, profile)
  const r = plan.report

  // Gabungkan edit pedoman & rename dengan edit jangkar lalu selesaikan tumpang tindih secara serentak
  const gd = guidelineEdits(buf)
  const rn = renameEdits(buf)
  const merged = resolveOverlaps([...plan.edits, ...gd.edits, ...rn.edits])
  plan.edits = merged.edits
  plan.report.overlapsDropped += merged.dropped
  plan.report.overlapsClipped += merged.clipped
  log.info(`binary: pedoman kalimat=${gd.edits.length}(lewat ${gd.report.misses.length}) rename=${rn.edits.length}(lewat ${rn.report.misses.length})`)
  log.info(`binary: shape=${g.shape} block=${r.block.ok ? 'fit ' + r.block.span + 'B' : r.block.why}`)
  log.info(`binary: kalimat=${r.sentences}(lewat ${r.sentenceSkipped})  tetap=${r.fixed}(lewat ${r.fixedSkipped})  baris=${r.line}(lewat ${r.lineSkipped})`)
  log.info(`binary: overlap dropped=${r.overlapsDropped} clipped=${r.overlapsClipped}  total edit=${plan.edits.length}`)
  if (r.misses.length) { log.warn('binary: terlewat ' + r.misses.length + ' jangkar: ' + r.misses.slice(0, 5).join(' / ')) }
  if (!plan.edits.length) { log.error('binary: tidak ada edit yang dapat diterapkan'); return { changed: false, reason: 'no-edits' } }
  if (!apply) return { changed: false, planned: true, edits: plan.edits.length }

  const { out, applied, unfit } = applyEdits(buf, plan.edits)
  if (unfit) log.warn('binary: tidak muat setelah pemotongan sebanyak ' + unfit + ' item')

  // Simpan tabel rollback untuk segmen pedoman yang dikosongkan
  const gdRollback = rollbackTable(buf, plan.edits.filter((e) => e.label))
  try {
    writeJson(join(cfg.stateDir, 'guidelines-rollback.json'), {
      at: new Date().toISOString(), source: cfg.binaryPath, edits: gdRollback,
    })
  } catch (e) { log.warn('binary: gagal menyimpan tabel rollback ' + e.message) }

  const gdScan = scanGuidelines(out)
  if (!gdScan.clean) log.warn('binary: sisa pedoman ' + JSON.stringify(gdScan.sentencesLeft) + ' template=' + gdScan.templatesLeft)
  const d = diffRanges(buf, out)
  if (!d.sameLength) { log.error('binary: panjang file berubah (melanggar invariant panjang-byte identik)'); return { changed: false, reason: 'length-changed' } }
  const outside = changesWithin(d, plan.edits)
  if (outside.length) { log.warn('binary: terdapat ' + outside.length + ' perubahan di luar rentang rencana') }

  // Simpan berkas asli ke gudang SHA-256 sebelum menimpa
  if (!g.armored) {
    refreshStaleOriginal(cfg, cfg.binaryPath, marker)
    origKey = saveOriginal(cfg, cfg.binaryPath, buf, { why: 'pre-binary' }).key
  }

  const tmp = cfg.binaryPath + '.new'
  atomicWrite(tmp, out)

  // Uji --stamp pada berkas sementara sebelum menukar biner aktif
  const st = stampCheck(tmp)
  if (!st.ok) {
    log.error('binary: uji --stamp gagal, batal menukar berkas. ' + (st.err || ''))
    try { rmSync(tmp, { force: true }) } catch {}
    return { changed: false, reason: 'stamp-failed' }
  }
  log.ok('binary: uji --stamp lulus (' + st.out + ')')

  const how = swapInto(cfg, tmp, { force })
  if (how === 'locked') {
    log.error('binary: berkas masih terkunci (language_server masih berjalan) — tutup Antigravity lalu jalankan ensure --apply')
    return { changed: false, reason: 'locked', staged: tmp }
  }
  log.ok(`binary: berhasil ditulis (${how}), ${applied} titik / ${d.bytes} byte`)

  const v = verifyBinary(cfg, profile, { planned: { edits: plan.edits, original: buf } })
  if (!v.clean) {
    log.error('binary: verify gagal — mengembalikan otomatis. ' + v.reasons.join(', '))
    const orig = origKey ? getOriginal(cfg, origKey) : null
    if (orig) {
      atomicWrite(cfg.binaryPath, orig.buf)
      if (!IS_WIN) { try { chmodSync(cfg.binaryPath, 0o755) } catch {} }
      log.warn('binary: berhasil dikembalikan ke berkas asli')
    }
    return { changed: true, reason: 'verify-failed', reasons: v.reasons }
  }
  writeStamp(cfg, { layers: { binary: { hash: sha256(out), version: profile.hostVersion } } })
  log.ok('binary: verify clean')
  log.warn('binary: mulai ulang Antigravity agar patch berlaku')
  return { changed: true, edits: applied }
}

export function rollback(cfg, profile) {
  const marker = profile?.binary?.marker || OWN_MARKER_DEFAULT
  const hit = restoreOriginal(cfg, cfg.binaryPath, marker)
  if (!hit) return { restored: false, reason: 'no-original' }
  // restoreOriginal memakai atomicWrite: di macOS/Linux bit eksekusi hilang, kembalikan (re-sign bundle macOS dilakukan di lapisan CLI)
  if (!IS_WIN) { try { chmodSync(cfg.binaryPath, 0o755) } catch {} }
  clearStamp(cfg)
  return { restored: true }
}

function sha256OriginalKey(cfg) {
  const buf = existsSync(cfg.binaryPath) ? readFileSync(cfg.binaryPath) : null
  return buf ? sha256(buf).slice(0, 16) : ''
}
