import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import { audit, ruleFile, MARKER } from '../layers/rules.mjs'
import { atomicWrite, exists, readText } from '../util/fs.mjs'

export function run(cfg, { flags, rest }) {
  const sub = rest[0] || 'audit'
  if (sub === 'audit') {
    const a = audit(cfg)
    if (flags.json) { console.log(JSON.stringify(a, null, 2)); return EXIT.OK }
    log.raw(JSON.stringify(a, null, 2))
    return EXIT.OK
  }
  if (sub === 'disarm') {
    const p = ruleFile(cfg)
    if (!exists(p)) { log.warn('Berkas aturan tidak ditemukan'); return EXIT.ACTION }
    const t = readText(p)
    if (!t.startsWith(MARKER)) { log.warn('Penanda agarmor tidak ditemukan; berkas tidak diubah'); return EXIT.OK }
    log.info('Menonaktifkan ' + p + ' (berkas ditulis oleh agarmor; gunakan rollback untuk mengembalikan cadangan)')
    if (!flags.apply) { log.warn('dry-run; tambahkan --apply'); return EXIT.ACTION }
    atomicWrite(p, '')
    log.ok('Aturan dinonaktifkan')
    return EXIT.OK
  }
  log.error('rules <audit|disarm>')
  return EXIT.FATAL
}
