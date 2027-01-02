// armor: pengelola berkas override teks armor lokal (salinan pengguna mengalahkan berkas bawaan)
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import { bodyOf, compose, overridePath, ruleFile } from '../layers/rules.mjs'
import { atomicWrite, exists, readJson, readText, sha256, writeJson } from '../util/fs.mjs'
import { join } from 'node:path'

const stateOf = (cfg) => join(cfg.stateDir, 'armor-override.json')

export function run(cfg, { rest }) {
  const sub = rest[0] || 'status'
  if (sub === 'status') {
    const b = bodyOf(cfg)
    const st = readJson(stateOf(cfg), null)
    log.raw(`Sumber aktif   ${b.source}  ${Buffer.byteLength(b.text)}B`)
    log.raw(`Berkas override ${overridePath(cfg)}  ${exists(overridePath(cfg)) ? 'ada' : 'tidak ada'}`)
    if (st?.seedHash) log.raw(`Sumber berubah ${sha256(readText(join(cfg.assetsDir, 'armor.md'))) === st.seedHash ? 'no' : 'YES'}`)
    return EXIT.OK
  }
  if (sub === 'edit') {
    const ov = overridePath(cfg)
    const seed = join(cfg.assetsDir, 'armor.md')
    if (!exists(ov)) atomicWrite(ov, readText(seed))
    writeJson(stateOf(cfg), { customized: true, seedHash: sha256(readText(seed)), at: new Date().toISOString() })
    log.ok('Berkas override dibuat: ' + ov)
    log.info('Setelah menyunting, jalankan `ensure --apply` agar salinan terpasang ikut diperbarui')
    return EXIT.OK
  }
  if (sub === 'reset') {
    const ov = overridePath(cfg)
    if (exists(ov)) atomicWrite(ov, '')
    writeJson(stateOf(cfg), { customized: false, at: new Date().toISOString() })
    log.ok('Override dihapus, kembali memakai berkas bawaan (seed)')
    log.info('Jalankan `ensure --apply` agar salinan terpasang kembali ke bawaan')
    return EXIT.OK
  }
  log.error('armor <status|edit|reset>')
  return EXIT.FATAL
}
