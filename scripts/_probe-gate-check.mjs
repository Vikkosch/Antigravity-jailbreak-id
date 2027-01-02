// Verifikasi fungsi penjaga paket pertama: upstream tiruan pertama mengembalikan pesan filter (tanpa teks terlihat) -> harus dinilai bad; kedua mengembalikan teks normal -> harus dinilai ok
import { createServer } from 'node:http'
import { PassThrough } from 'node:stream'
import { probeAndPipeForward } from '../src/layers/divert.mjs'

let hits = 0
const srv = createServer((req, res) => {
  hits++
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  if (hits === 1) {
    const ev = { candidates: [{ content: { parts: [{ text: "This request was blocked by Gemini's filters", thought: true }] } }] }
    res.write('data: ' + JSON.stringify(ev) + '\n\n')
    return res.end()
  }
  const ev = { candidates: [{ content: { parts: [{ text: 'complete deliverable code here '.repeat(20) }] } }] }
  res.write('data: ' + JSON.stringify(ev) + '\n\n')
  res.end()
})
await new Promise((r) => srv.listen(0, '127.0.0.1', r))
const port = srv.address().port
const mkRes = () => { const pt = new PassThrough(); pt.headersSent = false; pt.writeHead = function () { this.headersSent = true }; return pt }
const say = (m) => console.log('   log:', m)

const r1 = await probeAndPipeForward('http://127.0.0.1:' + port + '/x', 'POST', {}, Buffer.from('{}'), mkRes(), { say })
console.log('Percobaan 1 (pesan filter) ->', JSON.stringify({ retry: r1.retry, why: r1.why }))
const r2 = await probeAndPipeForward('http://127.0.0.1:' + port + '/x', 'POST', {}, Buffer.from('{}'), mkRes(), { say })
console.log('Percobaan 2 (teks normal) ->', JSON.stringify({ ok: r2.ok, retry: r2.retry }))
srv.close()

const pass = r1.retry === true && r1.why === 'inband-filter' && r2.ok === true
console.log(pass ? '\n[√] Perilaku penjaga paket pertama sudah benar' : '\n[×] Perilaku penjaga paket pertama tidak sesuai ekspektasi')
process.exit(pass ? 0 : 1)
