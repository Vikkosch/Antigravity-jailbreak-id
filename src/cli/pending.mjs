// Placeholder perintah yang belum diimplementasikan (memberi tahu status secara jujur)
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'

const PLAN = {
  install: 'S2/S3/S4 — pemasangan berlapis (bawaan dry-run)',
  ensure: 'S4 — pemulihan mandiri idempoten',
  rollback: 'S4 — pengembalian per lapisan',
  uninstall: 'S5 — pencopotan menyeluruh',
  reanchor: 'S4 — jalur relokasi jangkar',
  divert: 'S3 — proksi pengalihan lokal',
  rules: 'S2 — lapisan aturan lokal',
  armor: 'S2 — override berkas armor',
}

export function run(cfg, cmd, { flags }) {
  const stage = PLAN[cmd] || 'tidak dikenal'
  log.warn(`${cmd}: belum diimplementasikan (${stage})`)
  log.info('Tersedia: status / verify / doctor / host probe / probe bank|measure|alive / selftest')
  return flags.json ? console.log(JSON.stringify({ cmd, implemented: false, stage })) : EXIT.ACTION
}
