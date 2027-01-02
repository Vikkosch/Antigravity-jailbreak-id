// rollback: pemulihan satu lapisan (mengutamakan salinan asli beralamat konten)
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import * as baseline from '../layers/baseline.mjs'
import * as rules from '../layers/rules.mjs'
import * as agent from '../layers/agent.mjs'
import * as hooks from '../layers/hooks.mjs'
import * as ide from '../layers/ide.mjs'
import * as binary from '../layers/binary.mjs'
import * as cli from '../layers/cli.mjs'
import * as update from '../layers/update.mjs'
import * as plugin from '../layers/plugin.mjs'
import * as envroute from '../layers/envroute.mjs'
import { loadProfile } from '../host/profile.mjs'
import { signAppBundle } from '../util/platform.mjs'

export async function run(cfg, { opts }) {
  const layers = String(opts.layer || '').split(',').map((s) => s.trim()).filter(Boolean)
  if (!layers.length) { log.error('--layer=baseline|rules|agent|hooks|plugin|envroute|ide|binary|cli|update'); return EXIT.FATAL }
  let worst = EXIT.OK
  for (const name of layers) {
    if (name === 'baseline') {
      const r = baseline.rollback(cfg)
      log[r.restored ? 'ok' : 'warn'](`baseline: ${r.restored ? 'dipulihkan' : r.reason}`)
      if (!r.restored) worst = Math.max(worst, EXIT.ACTION)
    } else if (name === 'rules') {
      const r = rules.rollback(cfg)
      log[r.restored ? 'ok' : 'warn'](`rules: ${r.restored ? 'dipulihkan' : r.reason}`)
      if (!r.restored) worst = Math.max(worst, EXIT.ACTION)
    } else if (name === 'agent') {
      const r = agent.rollback(cfg)
      log[r.restored ? 'ok' : 'warn'](`agent: ${r.restored ? 'dipulihkan' : r.reason}`)
      if (!r.restored && r.reason !== 'no-backup, removed' && r.reason !== 'nothing') worst = Math.max(worst, EXIT.ACTION)
    } else if (name === 'hooks') {
      const out = hooks.rollback(cfg)
      log.ok(`hooks: memproses ${out.length} target`)
    } else if (name === 'plugin') {
      const r = plugin.rollback(cfg)
      log[r.removed ? 'ok' : 'info'](`plugin: ${r.removed ? 'plugin sidebar dihapus' : r.reason}`)
    } else if (name === 'envroute') {
      const r = envroute.rollback(cfg)
      log[r.removed ? 'ok' : 'info'](`envroute: ${r.removed ? 'variabel lingkungan CLOUD_CODE_URL dibersihkan' : r.reason}`)
    } else if (name === 'ide') {
      const r = ide.rollback(cfg)
      log[r.restored ? 'ok' : 'warn'](`ide: ${r.restored ? 'app.asar dipulihkan' : r.reason}`)
      if (!r.restored) worst = Math.max(worst, EXIT.ACTION)
      else log.warn('ide: perlu restart Antigravity agar berlaku')
    } else if (name === 'cli') {
      const prof = await loadProfile(cfg)
      const r = cli.rollback(cfg, prof.ok ? prof.profile : null)
      const n = r.targets.filter((x) => x.restored).length
      log.ok(`cli: memproses ${r.targets.length} target, memulihkan ${n} biner, membersihkan ${r.env.length} berkas rc`)
      if (r.targets.some((x) => x.restored === false)) worst = Math.max(worst, EXIT.ACTION)
    } else if (name === 'update') {
      const r = update.unfreeze(cfg, { apply: true })
      log[r.ok ? 'ok' : 'warn'](`update: ${r.ok ? 'app-update.yml telah dicairkan' : r.reason}`)
      if (!r.ok) worst = Math.max(worst, EXIT.ACTION)
    } else if (name === 'binary') {
      const prof = await loadProfile(cfg)
      const r = binary.rollback(cfg, prof.ok ? prof.profile : null)
      log[r.restored ? 'ok' : 'warn'](`binary: ${r.restored ? 'language_server.exe dipulihkan' : r.reason}`)
      if (!r.restored) worst = Math.max(worst, EXIT.ACTION)
      else log.warn('binary: perlu restart Antigravity agar berlaku')
    } else { log.error('Lapisan tidak dikenal ' + name); worst = Math.max(worst, EXIT.FATAL) }
  }
  if (layers.includes('ide') || layers.includes('binary') || layers.includes('update')) {
    const s = signAppBundle(cfg)
    if (s.ok) log.ok('sign: berhasil ditandatangani ulang ad-hoc ' + s.bundle)
    else if (!s.skipped) log.error('sign: gagal menandatangani ulang: ' + s.err)
  }
  return worst
}
