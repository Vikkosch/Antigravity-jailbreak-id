import { readFileSync, writeFileSync } from 'node:fs'

const p = 'docs/12-tinjauan-integrasi.md'
let s = readFileSync(p, 'utf8')
s = s.split('aktif di tiga bagian').join('aktif di tiga titik')
s = s.split('"paket-eksternal:armor-status"').join('"susu:armor-status"')
s = s.split('paket-eksternal:armor-status').join('susu:armor-status')
writeFileSync(p, s)
console.log('ok')
