// ensure：幂等自愈。分支表见架构 §7，一字不许改。
import { existsSync, readFileSync } from 'node:fs'
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import { loadProfile } from '../host/profile.mjs'
import { processRunning } from '../probe/alive.mjs'
import * as binary from '../layers/binary.mjs'
import * as update from '../layers/update.mjs'
import * as scrub from '../layers/scrub.mjs'
import { cooling, remainingMs } from '../state/settle.mjs'
import * as baseline from '../layers/baseline.mjs'
import * as rules from '../layers/rules.mjs'
import * as agent from '../layers/agent.mjs'
import * as hooks from '../layers/hooks.mjs'
import * as ide from '../layers/ide.mjs'
import * as cli from '../layers/cli.mjs'
import * as plugin from '../layers/plugin.mjs'
import * as envroute from '../layers/envroute.mjs'
import * as memembed from '../layers/memembed.mjs'
import { signAppBundle } from '../util/platform.mjs'

const SOFT = { baseline, rules, hooks, cli }

export function run(cfg, { flags }) {
  const zeroPatch = Boolean(flags['zero-patch'] || (!flags.lite && !flags.native && cfg?.routing?.mode === 'env'))
  const liteOnly = Boolean(flags.lite || flags.native || zeroPatch)
  const prof = liteOnly
    ? { ok: false, version: null, profile: null }
    : loadProfile(cfg, null, { autoAdapt: Boolean(flags.apply), saveAdapted: Boolean(flags.apply) })
  if (prof.adaptedFrom) log.ok(`profile: adaptasi ulang otomatis ${prof.version} (dari ${prof.adaptedFrom}, cakupan ${(prof.coverage * 100).toFixed(1)}%)`)
  let worst = EXIT.OK
  let bundleChanged = false
  const rows = []

  if (cooling(cfg) && !flags.force) {
    const left = Math.ceil(remainingMs(cfg) / 1000)
    log.warn(`冷却窗内还剩 ${left}s（--force 可越过）`)
    if (flags.json) console.log(JSON.stringify({ applied: false, skipped: 'cooling', remainingMs: remainingMs(cfg), remainingSec: left, rows }, null, 2))
    return EXIT.SKIP
  }

  // Pemeriksaan lapisan binary（--lite / --native 零宿主修改模式跳过）
  if (!liteOnly) {
  if (!prof.ok) {
    log.error('Profil tidak tersedia: ' + prof.error)
    worst = Math.max(worst, EXIT.ACTION)
    rows.push({ layer: 'binary', state: 'blocked:no-profile' })
  } else {
    const st = binary.status(cfg, prof.profile)
    rows.push({ layer: 'binary', state: st.pending ? 'pending:' + st.notes.join(',') : 'aligned' })
    if (st.notes.includes('need-reanchor')) { log.error('blocked: need-reanchor (bentuk foreign, tidak memaksa patch)'); worst = Math.max(worst, EXIT.ACTION) }
    else if (st.notes.includes('foreign-armor')) { log.error('blocked: foreign-armor'); worst = Math.max(worst, EXIT.ACTION) }
    else if (st.pending) {
      if (processRunning('language_server.exe').running && !flags.force) {
        log.warn('binary: deferred (language_server masih mengunci exe; tutup aplikasi lalu jalankan ulang)')
        worst = Math.max(worst, EXIT.ACTION)
      } else if (!flags.apply) { log.warn('binary: dry-run (tertunda ' + st.pending + ')'); worst = Math.max(worst, EXIT.ACTION) }
      else {
        const r = binary.install(cfg, { apply: true, profile: prof.profile, force: Boolean(flags.force) })
        if (r.changed) { log.ok('binary: berhasil dipulihkan'); bundleChanged = true } else { log.error('binary: ' + (r.reason || 'tidak ada perubahan')); worst = Math.max(worst, EXIT.ACTION) }
      }
    }
  }

  // Lapisan ide (app.asar)
  {
    const st = ide.status(cfg, prof.ok ? prof.profile : null)
    rows.push({ layer: 'ide', state: st.pending ? 'pending:' + st.notes.join(',') : 'aligned' })
    if (st.pending) {
      if (processRunning('Antigravity.exe').running && !flags.force) {
        log.warn('ide: deferred (aplikasi sedang berjalan; gunakan --force untuk melewati)')
        worst = Math.max(worst, EXIT.ACTION)
      } else if (!flags.apply) {
        log.warn('ide: tertunda ' + st.notes.join(',') + ' (dry-run)')
        worst = Math.max(worst, EXIT.ACTION)
      } else {
        const r = ide.install(cfg, { apply: true, profile: prof.ok ? prof.profile : null })
        if (r.changed) { log.ok('ide: berhasil dipulihkan'); bundleChanged = true } else { log.error('ide: ' + (r.reason || 'tidak ada perubahan')); worst = Math.max(worst, EXIT.ACTION) }
      }
    }
  }

  // Pembekuan pembaru otomatis
  {
    const st = update.status(cfg)
    rows.push({ layer: 'update', state: st.pending ? 'pending:' + st.notes.join(',') : 'aligned' })
    if (st.pending) {
      if (!flags.apply) { log.warn('update: perlu dibekukan (dry-run)'); worst = Math.max(worst, EXIT.ACTION) }
      else {
        const r = update.freeze(cfg, { apply: true })
        if (r.ok) { log.ok('update: berhasil dibekukan'); bundleChanged = true }
        else { log.error('update: ' + r.reason); worst = Math.max(worst, EXIT.ACTION) }
      }
    }
  }
  }

  // Pembersihan sisa lapisan asing
  {
    const st = scrub.scan(cfg)
    rows.push({ layer: 'scrub', state: st.pending ? 'pending:' + st.pending : 'aligned' })
    if (st.pending) {
      if (!flags.apply) { log.warn('scrub: perlu dibersihkan ' + st.pending + ' item (dry-run)'); worst = Math.max(worst, EXIT.ACTION) }
      else {
        const r = scrub.install(cfg, { apply: true })
        if (r.ok) log.ok('scrub: berhasil membersihkan ' + st.pending + ' item')
        else { log.error('scrub: pembersihan gagal'); worst = Math.max(worst, EXIT.ACTION) }
      }
    }
  }

  // Lapisan lunak: pasang ulang bila pending；若启用了 --native 或本机已装 agarmor.md 则同步纳管 agent 层
  const softTargets = { ...SOFT }
  if (liteOnly) delete softTargets.cli
  if (flags.native || existsSync(agent.agentFile(cfg))) softTargets.agent = agent
  if (zeroPatch || existsSync(plugin.pluginDir(cfg))) softTargets.plugin = plugin
  if (zeroPatch) {
    softTargets.envroute = envroute
  }
  for (const [name, mod] of Object.entries(softTargets)) {
    const st = mod.status(cfg, {})
    rows.push({ layer: name, state: st.pending ? 'pending:' + st.pending : 'aligned' })
    if (st.pending === 0) continue
    if (!flags.apply) { log.warn(`${name}: tertunda ${st.pending} (dry-run)`); worst = Math.max(worst, EXIT.ACTION); continue }
    mod.install(cfg, { apply: true })
    const after = mod.status(cfg, {})
    if (after.pending) { log.error(`${name}: masih tertunda ${after.pending} setelah dipasang ulang`); worst = Math.max(worst, EXIT.ACTION) }
    else log.ok(`${name}: berhasil dipulihkan`)
  }
  if (flags.apply && zeroPatch && cfg.memembed?.enabled !== false) {
    try { memembed.apply(cfg) } catch {}
  }

  if (flags.apply && bundleChanged) {
    const s = signAppBundle(cfg)
    if (s.ok) log.ok('sign: tanda tangan ulang ad-hoc berhasil untuk ' + s.bundle)
    else if (!s.skipped) { log.error('sign: 重签失败（应用将无法启动）：' + s.err); worst = Math.max(worst, EXIT.ACTION) }
  }

  if (flags.json) console.log(JSON.stringify({ applied: Boolean(flags.apply), rows }, null, 2))
  return worst
}
