// uninstall: pengembalian dengan urutan tetap — binary -> agy-cli -> asar -> rules -> hooks -> baseline -> hentikan proksi -> bersihkan penanda
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import { clearStamp } from '../state/stamp.mjs'
import { loadProfile } from '../host/profile.mjs'
import { isRunning } from '../util/launch.mjs'
import * as baseline from '../layers/baseline.mjs'
import * as rules from '../layers/rules.mjs'
import * as hooks from '../layers/hooks.mjs'
import * as ide from '../layers/ide.mjs'
import * as binary from '../layers/binary.mjs'
import * as cli from '../layers/cli.mjs'
import { stopDivert } from './divert.mjs'
import { signAppBundle } from '../util/platform.mjs'

export async function run(cfg, { flags }) {
  const prof = await loadProfile(cfg)
  const plan = ['binary', 'agy-cli', 'asar', 'rules', 'hooks', 'baseline', 'hentikan proksi', 'bersihkan penanda']
  log.info('Urutan pencopotan: ' + plan.join(' -> '))
  if (!flags.apply) { log.warn('dry-run; tambahkan --apply untuk menjalankan'); return EXIT.ACTION }

  const appRunning = isRunning()
  if (appRunning) {
    log.warn('Aplikasi masih berjalan: lapisan binary mungkin terkunci dan gagal dikembalikan')
  }

  const b = binary.rollback(cfg, prof.ok ? prof.profile : null)
  log[b.restored ? 'ok' : 'warn']('binary: ' + (b.restored ? 'dikembalikan ke asli' : b.reason))

  const c = cli.rollback(cfg, prof.ok ? prof.profile : null)
  log.ok('agy-cli: dikembalikan ' + c.targets.filter((x) => x.restored).length + ' biner, dibersihkan env ' + c.env.length + ' berkas rc')

  const a = ide.rollback(cfg)
  log[a.restored ? 'ok' : 'warn']('asar: ' + (a.restored ? 'dikembalikan ke asli' : a.reason))

  const r = rules.rollback(cfg)
  log[r.restored ? 'ok' : 'warn']('rules: ' + (r.restored ? 'dikembalikan ke asli' : r.reason))

  const h = hooks.rollback(cfg)
  log.ok('hooks: memproses ' + h.length + ' target')

  const bl = baseline.rollback(cfg)
  log[bl.restored ? 'ok' : 'warn']('baseline: ' + (bl.restored ? 'dikembalikan ke asli' : bl.reason))

  await stopDivert(cfg)
  log.ok('divert: dihentikan')

  // macOS: mengembalikan byte tidak mengembalikan tanda tangan resmi; wajib tanda tangan ulang ad-hoc agar bisa dibuka
  const s = signAppBundle(cfg)
  if (s.ok) log.ok('sign: tanda tangan ulang ad-hoc berhasil untuk ' + s.bundle)
  else if (!s.skipped) log.error('sign: tanda tangan ulang gagal: ' + s.err)

  clearStamp(cfg)
  log.ok('Penanda dibersihkan')
  log.warn('Mulai ulang Antigravity agar seluruh perubahan pencopotan berlaku')
  return EXIT.OK
}
