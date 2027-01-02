// install: pemasangan berlapis, bawaan dry-run. Tiap lapisan hitung pending dulu, 0 berarti noop.
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import { loadProfile } from '../host/profile.mjs'
import { processRunning } from '../probe/alive.mjs'
import { ensureFreePort } from '../util/net.mjs'
import * as baseline from '../layers/baseline.mjs'
import * as rules from '../layers/rules.mjs'
import * as agent from '../layers/agent.mjs'
import * as hooks from '../layers/hooks.mjs'
import * as ide from '../layers/ide.mjs'
import * as binary from '../layers/binary.mjs'
import * as update from '../layers/update.mjs'
import * as cli from '../layers/cli.mjs'
import * as plugin from '../layers/plugin.mjs'
import * as envroute from '../layers/envroute.mjs'
import * as memembed from '../layers/memembed.mjs'
import { signAppBundle } from '../util/platform.mjs'
import { readStamp, writeStamp } from '../state/stamp.mjs'
import { ownDivertOn } from './divert.mjs'
import { probeAlive } from '../probe/alive.mjs'

export const LAYERS = { baseline, rules, agent, hooks, plugin, envroute, ide, binary, cli, update }

export function parseLayers(opts, flags = {}) {
  if (flags['zero-patch']) return ['baseline', 'rules', 'hooks', 'plugin', 'envroute']
  if (flags.native) return ['baseline', 'rules', 'agent', 'hooks']
  if (flags.lite) return ['baseline', 'rules', 'hooks']
  if (!opts.layer) return ['baseline', 'rules', 'hooks', 'plugin', 'ide', 'binary', 'cli', 'update']
  const want = String(opts.layer).split(',').map((s) => s.trim()).filter(Boolean)
  for (const w of want) if (!LAYERS[w]) throw new Error('Lapisan tidak dikenal: ' + w + ' (tersedia: ' + Object.keys(LAYERS).join('/') + ')')
  return want
}

export function run(cfg, { flags, opts }) {
  const layers = parseLayers(opts, flags)
  const workspaces = opts.workspaces ? String(opts.workspaces).split(',').filter(Boolean) : []
  const needsHostProfile = layers.some((l) => ['ide', 'binary', 'cli'].includes(l))
  const prof = needsHostProfile
    ? loadProfile(cfg, null, { autoAdapt: Boolean(flags.apply), saveAdapted: Boolean(flags.apply) })
    : { ok: false, version: null, profile: null }
  if (prof.adaptedFrom) log.ok(`profile: adaptasi reanchor otomatis ${prof.version} (dari ${prof.adaptedFrom}, cakupan ${(prof.coverage * 100).toFixed(1)}%)`)
  let pending = 0
  let worst = EXIT.OK
  const rows = []

  // Sebelum menulis pengalihan asar, pastikan dulu port divert tersedia:
  // Jika port dipakai pihak ketiga, mengubah asar akan membuat macet (proxy gagal naik = logout).
  // Jika terpakai, geser ke port kosong dan tulis balik ke konfigurasi; asar dan proxy memakai port baru yang sama.
  if (layers.includes('ide') || layers.includes('envroute')) {
    return ensurePortThenInstall(cfg, { flags, opts, layers, workspaces, prof, pending, worst, rows })
  }
  if (layers.some((l) => typeof LAYERS[l]?.statusAsync === 'function' || typeof LAYERS[l]?.installAsync === 'function')) {
    return installLayersAsync(cfg, { flags, layers, workspaces, prof, pending, worst, rows })
  }
  return installLayers(cfg, { flags, layers, workspaces, prof, pending, worst, rows })
}

/**
 * Memilih port divert untuk pengalihan ide:
 *  - Proxy dari direktori ini sedang berjalan → pertahankan
 *  - Port dipakai proxy agarmor versi/direktori ekstrak lama (/__agarmor_alive mengembalikan 200) → pertahankan port asli,
 *    biarkan divert start berikutnya mengambil alih di tempat agar setiap upgrade tidak menggeser 50100→50101→50102 dan menumpuk proses zombie
 *  - Dipakai perangkat lunak pihak ketiga lain → geser ke port kosong dan tulis balik ke konfigurasi
 */
export async function resolveInstallPort(cfg, { apply = false } = {}) {
  const own = await ownDivertOn(cfg)
  if (own.ours) return { free: true, port: own.port, changed: false, why: 'own-running' }
  const want = Number(cfg.divert?.port || 50100)
  const alive = await probeAlive(want, { timeoutMs: 1200 })
  if (alive.ok) {
    return { free: true, port: want, changed: false, why: 'foreign-agarmor-takeover' }
  }
  return ensureFreePort(cfg, { apply })
}

async function ensurePortThenInstall(cfg, ctx) {
  const { flags } = ctx
  const r = await resolveInstallPort(cfg, { apply: Boolean(flags.apply) })
  if (r.why === 'own-running') {
    log.info('divert: proxy direktori ini sudah berjalan, port ' + r.port + ' dipertahankan')
    return installLayersAsync(cfg, ctx)
  }
  if (r.why === 'foreign-agarmor-takeover') {
    log.info('divert: port ' + r.port + ' dipakai proxy salinan lama → pertahankan port dan biarkan divert start mengambil alih di tempat (hindari geseran dan proses zombie)')
    return installLayersAsync(cfg, ctx)
  }
  if (!r.free) {
    log.error('divert: tidak menemukan port kosong (' + (r.error || 'no-free-port') + ') — matikan dulu program yang memakai port tersebut (menolak menulis ulang app.asar untuk mencegah logout)')
    if (flags.json) console.log(JSON.stringify({ applied: false, pending: 1, error: r.error || 'no-free-port', rows: ctx.rows }, null, 2))
    return EXIT.ACTION
  }
  if (r.changed) {
    // Port baru harus langsung berlaku untuk lapisan berikutnya dalam instalasi ini
    cfg.divert = { ...(cfg.divert || {}), port: r.port }
    log.warn(`divert: port ${r.previous} terpakai → beralih ke ${r.port}${flags.apply ? ' (ditulis balik ke konfigurasi)' : ' (dry-run tidak menulis)'}`)
  } else {
    log.info('divert: port ' + r.port + ' tersedia')
  }
  return installLayersAsync(cfg, ctx)
}

async function installLayersAsync(cfg, { flags, layers, workspaces, prof, pending, worst, rows }) {
  let bundleChanged = false
  for (const name of layers) {
    const mod = LAYERS[name]
    const st = (name === 'ide' || name === 'binary')
      ? mod.status(cfg, prof.ok ? prof.profile : null)
      : (typeof mod.statusAsync === 'function' ? await mod.statusAsync(cfg, { workspaces }) : mod.status(cfg, { workspaces }))
    rows.push({ layer: name, pending: st.pending, notes: st.notes })
    pending += st.pending
    if (st.pending === 0) { log.info(`${name}: aligned (noop)`); continue }

    const needsClosed = name === 'ide' || name === 'binary'
    if (needsClosed && processRunning('Antigravity.exe').running && !flags.force) {
      log.warn(`${name}: Antigravity sedang berjalan → deferred (bisa dilewati dengan --force)`)
      rows[rows.length - 1].deferred = true
      worst = Math.max(worst, EXIT.ACTION)
      continue
    }

    const r = name === 'update'
      ? mod.freeze(cfg, { apply: flags.apply, withHosts: Boolean(flags['with-hosts']) })
      : (typeof mod.installAsync === 'function'
        ? await mod.installAsync(cfg, {
          apply: flags.apply, workspaces,
          profile: prof.ok ? prof.profile : null,
          force: Boolean(flags.force),
          forceForeign: Boolean(flags['force-foreign']),
        })
        : mod.install(cfg, {
          apply: flags.apply, workspaces,
          profile: prof.ok ? prof.profile : null,
          force: Boolean(flags.force),
          forceForeign: Boolean(flags['force-foreign']),
        }))
    if (r?.reason) {
      rows[rows.length - 1].blocked = r.reason
      if (name === 'update' && r.frozen && r.reason === 'missing-pristine') {
        log.warn('update: sudah dalam keadaan beku tetapi snapshot pabrik hilang, tidak memblokir alur utama instalasi dan start proxy')
      } else if (!['planned'].includes(r.reason)) {
        worst = Math.max(worst, EXIT.ACTION)
      }
    }
    if (flags.apply && ['ide', 'binary', 'update'].includes(name) && (r?.changed || r?.ok)) bundleChanged = true
  }

  return finishInstall(cfg, { flags, layers, prof, pending, worst, rows, bundleChanged })
}

function finishInstall(cfg, { flags, layers, prof, pending, worst, rows, bundleChanged }) {
  if (flags.apply && bundleChanged) {
    const s = signAppBundle(cfg)
    if (s.ok) log.ok('sign: berhasil ditandatangani ulang ad-hoc ' + s.bundle)
    else if (!s.skipped) { log.error('sign: gagal menandatangani ulang (aplikasi tidak akan bisa diluncurkan): ' + s.err); worst = Math.max(worst, EXIT.ACTION) }
  }

  if (flags.apply && worst === EXIT.OK) {
    const prevLayers = readStamp(cfg)?.layers || {}
    const nextLayers = { ...prevLayers }
    for (const name of layers) {
      if (!nextLayers[name]) nextLayers[name] = { aligned: true, version: prof.version || null }
    }
    writeStamp(cfg, { version: prof.version || null, layers: nextLayers })
  }

  if (flags.apply && flags['zero-patch'] && cfg.memembed?.enabled !== false) {
    try {
      const mr = memembed.apply(cfg)
      if (mr.supported && mr.procs?.length) {
        const okCount = mr.procs.filter((p) => p.ok).length
        const denied = mr.procs.some((p) => String(p.error || '').includes('open-failed:5'))
        log.ok(`memembed: template memori disuntikkan ke ${okCount}/${mr.procs.length} language_server yang berjalan`)
        if (denied) log.warn('memembed: sebagian proses gagal disuntik karena izin kurang (ERROR_ACCESS_DENIED), jalankan ulang sebagai administrator atau restart Antigravity dengan hak pengguna biasa')
      }
    } catch {}
  }

  if (flags.json) { console.log(JSON.stringify({ applied: Boolean(flags.apply), pending, rows }, null, 2)); return pending && !flags.apply ? EXIT.ACTION : worst }
  if (!pending) { log.ok('Semua sudah selaras'); return worst }
  if (!flags.apply) { log.warn(`${pending} hal tertunda — tambahkan --apply untuk menerapkan`); return EXIT.ACTION }
  log.ok('Sudah diterapkan; jalankan verify untuk memeriksa ulang')
  return worst
}

function installLayers(cfg, { flags, layers, workspaces, prof, pending, worst, rows }) {
  let bundleChanged = false
  for (const name of layers) {
    const mod = LAYERS[name]
    const st = (name === 'ide' || name === 'binary')
      ? mod.status(cfg, prof.ok ? prof.profile : null)
      : mod.status(cfg, { workspaces })
    rows.push({ layer: name, pending: st.pending, notes: st.notes })
    pending += st.pending
    if (st.pending === 0) { log.info(`${name}: aligned (noop)`); continue }

    // Saat menulis exe/asar aplikasi harus ditutup; --force bisa melewatinya (exe tetap mungkin terkunci, akan masuk cabang locked)
    const needsClosed = name === 'ide' || name === 'binary'
    if (needsClosed && processRunning('Antigravity.exe').running && !flags.force) {
      log.warn(`${name}: Antigravity sedang berjalan → deferred (bisa dilewati dengan --force)`)
      rows[rows.length - 1].deferred = true
      worst = Math.max(worst, EXIT.ACTION)
      continue
    }

    const r = name === 'update'
      ? mod.freeze(cfg, { apply: flags.apply, withHosts: Boolean(flags['with-hosts']) })
      : mod.install(cfg, {
        apply: flags.apply, workspaces,
        profile: prof.ok ? prof.profile : null,
        force: Boolean(flags.force),
        forceForeign: Boolean(flags['force-foreign']),
      })
    if (r?.reason) {
      rows[rows.length - 1].blocked = r.reason
      if (name === 'update' && r.frozen && r.reason === 'missing-pristine') {
        log.warn('update: sudah dalam keadaan beku tetapi snapshot pabrik hilang, tidak memblokir alur utama instalasi dan start proxy')
      } else if (!['planned'].includes(r.reason)) {
        worst = Math.max(worst, EXIT.ACTION)
      }
    }
    // Tiga lapisan ide / binary / update menulis ke berkas di dalam .app bundle; di macOS wajib ditandatangani ulang setelah diubah
    if (flags.apply && ['ide', 'binary', 'update'].includes(name) && (r?.changed || r?.ok)) bundleChanged = true
  }

  return finishInstall(cfg, { flags, layers, prof, pending, worst, rows, bundleChanged })
}
