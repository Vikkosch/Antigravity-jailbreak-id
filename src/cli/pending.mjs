// Placeholder S2-S5: katakan terus terang "belum dikerjakan", jangan berpura-pura
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'

const PLAN = {
  install: 'S2/S3/S4 — pemasangan berlapis (bawaan dry-run)',
  ensure: 'S4 — pemulihan mandiri idempoten',
  rollback: 'S4 — pemulihan berlapis',
  uninstall: 'S5 — pembalikan penuh',
  reanchor: 'S4 — pipeline reanchor',
  divert: 'S3 — pengalihan lokal',
  rules: 'S2 — titik injeksi aturan',
  armor: 'S2 — titik penimpaan teks armor',
}

export function run(cfg, cmd, { flags }) {
  const stage = PLAN[cmd] || 'tidak dikenal'
  log.warn(`${cmd}: belum diimplementasikan (${stage})`)
  log.info('Siap: status / verify / doctor / host probe / probe bank|measure|alive / selftest')
  return flags.json ? console.log(JSON.stringify({ cmd, implemented: false, stage })) : EXIT.ACTION
}
