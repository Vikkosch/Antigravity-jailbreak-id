// uninstall: urutan pembongkaran tetap — binary → asar → rules → hooks → baseline → hentikan proksi → bersihkan penanda
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import { clearStamp, readStamp } from '../state/stamp.mjs'
import { loadProfile } from '../host/profile.mjs'
import { isRunning, launchApp } from '../util/launch.mjs'
import * as baseline from '../layers/baseline.mjs'
import * as rules from '../layers/rules.mjs'
import * as agent from '../layers/agent.mjs'
import * as hooks from '../layers/hooks.mjs'
import * as ide from '../layers/ide.mjs'
import * as binary from '../layers/binary.mjs'
import * as cli from '../layers/cli.mjs'
import * as update from '../layers/update.mjs'
import { stopDivert } from './divert.mjs'
import { signAppBundle } from '../util/platform.mjs'

export async function run(cfg, { flags }) {
  const prof = await loadProfile(cfg)
  const plan = ['binary', 'agy-cli', 'asar', 'update', 'rules', 'agent', 'hooks', 'baseline', 'hentikan proksi', 'bersihkan penanda']
  log.info('Urutan pencopotan: ' + plan.join(' → '))
  if (!flags.apply) { log.warn('dry-run; tambahkan --apply untuk menjalankan'); return EXIT.ACTION }

  const appRunning = isRunning()
  if (appRunning) {
    log.warn('Aplikasi sedang berjalan: lapisan binary masih bisa terkunci, kegagalan akan dilaporkan bukan senyap')
  }

  const b = binary.rollback(cfg, prof.ok ? prof.profile : null)
  log[b.restored ? 'ok' : 'warn']('binary: ' + (b.restored ? 'dipulihkan' : b.reason))

  const c = cli.rollback(cfg, prof.ok ? prof.profile : null)
  log.ok('agy-cli: memulihkan ' + c.targets.filter((x) => x.restored).length + ' biner, membersihkan env ' + c.env.length + ' berkas rc')

  const a = ide.rollback(cfg)
  log[a.restored ? 'ok' : 'warn']('asar: ' + (a.restored ? 'dipulihkan' : a.reason))

  const u = cfg.hostRoot ? update.unfreeze(cfg, { apply: true }) : { ok: false, reason: 'host-missing' }
  log[u.ok ? 'ok' : 'warn']('update: ' + (u.ok ? 'dicairkan' : u.reason))

  const r = rules.rollback(cfg)
  log[r.restored ? 'ok' : 'warn']('rules: ' + (r.restored ? 'dipulihkan' : r.reason))

  const ag = agent.rollback(cfg)
  if (ag.restored || ag.reason === 'no-backup, removed') log.ok('agent: ' + (ag.restored ? 'dipulihkan' : 'dibersihkan'))

  const h = hooks.rollback(cfg)
  log.ok('hooks: memproses ' + h.length + ' target')

  const bl = baseline.rollback(cfg)
  log[bl.restored ? 'ok' : 'warn']('baseline: ' + (bl.restored ? 'dipulihkan' : bl.reason))

  await stopDivert(cfg)
  log.ok('divert: sudah dihentikan')

  // macOS: memulihkan berkas di bundle ≠ tanda tangan pulih, harus re-sign ad-hoc aplikasi agar dapat dijalankan lagi
  const s = signAppBundle(cfg)
  if (s.ok) log.ok('sign: berhasil ad-hoc re-sign ' + s.bundle)
  else if (!s.skipped) log.error('sign: gagal re-sign: ' + s.err)

  clearStamp(cfg)
  log.ok('penanda dibersihkan')
  log.warn('Perlu restart Antigravity agar kembali ke kondisi belum ber-armor')
  return EXIT.OK
}
