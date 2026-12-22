// rollback: mengembalikan satu lapisan ke berkas asli (memprioritaskan cadangan SHA-256)
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import * as baseline from '../layers/baseline.mjs'
import * as rules from '../layers/rules.mjs'
import * as hooks from '../layers/hooks.mjs'
import * as ide from '../layers/ide.mjs'
import * as binary from '../layers/binary.mjs'
import * as cli from '../layers/cli.mjs'
import { loadProfile } from '../host/profile.mjs'
import { signAppBundle } from '../util/platform.mjs'

export async function run(cfg, { opts }) {
  const layers = String(opts.layer || '').split(',').map((s) => s.trim()).filter(Boolean)
  if (!layers.length) { log.error('Gunakan --layer=baseline|rules|hooks|ide|binary|cli'); return EXIT.FATAL }
  let worst = EXIT.OK
  for (const name of layers) {
    if (name === 'baseline') {
      const r = baseline.rollback(cfg)
      log[r.restored ? 'ok' : 'warn'](`baseline: ${r.restored ? 'dikembalikan ke asli' : r.reason}`)
      if (!r.restored) worst = Math.max(worst, EXIT.ACTION)
    } else if (name === 'rules') {
      const r = rules.rollback(cfg)
      log[r.restored ? 'ok' : 'warn'](`rules: ${r.restored ? 'dikembalikan ke asli' : r.reason}`)
      if (!r.restored) worst = Math.max(worst, EXIT.ACTION)
    } else if (name === 'hooks') {
      const out = hooks.rollback(cfg)
      log.ok(`hooks: memproses ${out.length} target`)
    } else if (name === 'ide') {
      const r = ide.rollback(cfg)
      log[r.restored ? 'ok' : 'warn'](`ide: ${r.restored ? 'app.asar dikembalikan ke asli' : r.reason}`)
      if (!r.restored) worst = Math.max(worst, EXIT.ACTION)
      else log.warn('ide: mulai ulang Antigravity agar perubahan berlaku')
    } else if (name === 'cli') {
      const prof = await loadProfile(cfg)
      const r = cli.rollback(cfg, prof.ok ? prof.profile : null)
      const n = r.targets.filter((x) => x.restored).length
      log.ok(`cli: memproses ${r.targets.length} target, sudah dikembalikan ${n} biner, dibersihkan ${r.env.length} berkas rc`)
      if (r.targets.some((x) => x.restored === false)) worst = Math.max(worst, EXIT.ACTION)
    } else if (name === 'binary') {
      const prof = await loadProfile(cfg)
      const r = binary.rollback(cfg, prof.ok ? prof.profile : null)
      log[r.restored ? 'ok' : 'warn'](`binary: ${r.restored ? 'language_server.exe dikembalikan ke asli' : r.reason}`)
      if (!r.restored) worst = Math.max(worst, EXIT.ACTION)
      else log.warn('binary: mulai ulang Antigravity agar perubahan berlaku')
    } else { log.error('Lapisan tidak dikenal: ' + name); worst = Math.max(worst, EXIT.FATAL) }
  }
  if (layers.includes('ide') || layers.includes('binary')) {
    const s = signAppBundle(cfg)
    if (s.ok) log.ok('sign: tanda tangan ulang ad-hoc berhasil untuk ' + s.bundle)
    else if (!s.skipped) log.error('sign: tanda tangan ulang gagal: ' + s.err)
  }
  return worst
}
