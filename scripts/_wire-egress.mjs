import { readFileSync, writeFileSync } from 'node:fs'

const p = 'src/layers/divert.mjs'
let s = readFileSync(p, 'utf8')

// 1) Resolve dan cetak jalur keluar (egress) saat startup
s = s.replace(
  "  const server = createServer(async (req, res) => {",
  "  const egress = resolveEgress(cfg)\n  say('EGRESS ' + describeEgress(egress))\n  if (egress.kind === 'direct') say('EGRESS-WARN koneksi langsung: saat proxy sistem mati dan divert.proxy belum diatur, permintaan akun dapat timeout')\n\n  const server = createServer(async (req, res) => {",
)

// 2) Sertakan egress pada semua panggilan keluar
s = s.split('{ say })').join('{ say, egress })')
s = s.split('shaped, res)').join('shaped, res, { egress })')
s = s.split('shaped, attemptTimeoutMs)').join('shaped, attemptTimeoutMs, egress)')

writeFileSync(p, s)
console.log('patched:', s.includes('EGRESS ') && s.includes('{ say, egress }'))
