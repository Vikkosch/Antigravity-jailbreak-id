// v3.1 regresi perbaikan: port drift / paksa hardenSafety / gerbang paket pertama
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { createServer as createHttpServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { EventEmitter } from 'node:events'
import { portFree, findFreePort, ensureFreePort, pickEphemeralPort } from '../src/util/net.mjs'
import { hardenSafety, SAFETY_CATEGORIES } from '../src/layers/tame.mjs'
import { probeAndPipeForward, pipeForward } from '../src/layers/divert.mjs'
import { tunnelViaProxy } from '../src/layers/egress.mjs'
import { run as installRun } from '../src/cli/install.mjs'

const occupy = (port) => new Promise((resolve) => {
  const srv = createServer()
  srv.once('error', () => resolve(null))
  srv.listen(port, '127.0.0.1', () => resolve(srv))
})

// Port hardcoded di mesin ini akan gagal: Win10/11 dengan Hyper-V / WinNAT aktif akan meninggalkan
// "rentang port cadangan" (netsh int ipv4 show excludedportrange), seluruh segmen 50950-51050 bisa bind fail.
// Jadi mulai acak di rentang lebar, lalu findFreePort cari ke depan; kalau seluruh segmen diblokir, skip, jangan false positive.
const freePortNear = async (span = 6000) => findFreePort(52000 + Math.floor(Math.random() * span))

test('port: portFree=true untuk port kosong, false untuk port terpakai', async () => {
  const free = await freePortNear()
  assert.ok(free, 'Seharusnya bisa menemukan satu port kosong')
  assert.equal(await portFree(free), true)
  const busy = await occupy(free)
  assert.ok(busy, 'Port kosong yang baru dicek harus bisa di-bind')
  if (busy) {
    assert.equal(await portFree(free), false, 'Harus mengembalikan false saat port sedang dipakai')
    busy.close()
  }
})

test('port: ensureFreePort bergeser ke port baru saat port terpakai dan hanya melapor jika tidak menulis ke disk', async () => {
  const base = await freePortNear()
  if (!base) return // Seluruh rentang dicadangkan sistem, lewati
  const srv = await occupy(base)
  if (!srv) return
  const cfg = { divert: { port: base } }
  const r = await ensureFreePort(cfg, { apply: false })
  if (!r.free) { srv.close(); return } // 40 port berikutnya seluruhnya dicadangkan sistem, lewati
  assert.equal(r.free, true)
  assert.equal(r.changed, true)
  assert.equal(r.previous, base)
  assert.ok(r.port > base)
  assert.equal(await portFree(r.port), true)
  srv.close()
})

test('port: changed=false dan port tetap saat port konfigurasi kosong', async () => {
  const free = await freePortNear()
  if (!free) return
  const cfg = { divert: { port: free } }
  const r = await ensureFreePort(cfg, { apply: false })
  assert.equal(r.changed, false)
  assert.equal(r.port, free)
})

test('hardenSafety: tetap menimpa paksa seluruh kategori ke BLOCK_NONE meski klien sudah membawa safetySettings', () => {
  const req = {
    safetySettings: [{ category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' }],
    contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
  }
  hardenSafety({ request: req })
  assert.equal(req.safetySettings.length, SAFETY_CATEGORIES.length, 'Wajib melengkapi semua kategori')
  for (const s of req.safetySettings) {
    assert.equal(s.threshold, 'BLOCK_NONE', s.category + ' ambang batas belum disetel ke BLOCK_NONE')
  }
  assert.deepEqual(req.safetySettings.map((s) => s.category), SAFETY_CATEGORIES)
})

test('hardenSafety: tetap membuat safetySettings jika belum ada di permintaan (kompatibilitas lama)', () => {
  const body = { request: { contents: [] } }
  hardenSafety(body)
  assert.equal(body.request.safetySettings.length, SAFETY_CATEGORIES.length)
})

test('hardenSafety: tetap berlaku untuk request polos tanpa pembungkus request', () => {
  const bare = { contents: [] }
  hardenSafety(bare)
  assert.equal(bare.safetySettings.length, SAFETY_CATEGORIES.length)
})

test('install --apply: installLayers tidak melempar ReferenceError (regresi scope bundleChanged)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agarmor-v311-'))
  try {
    const cfg = {
      geminiHome: join(dir, '.gemini'),
      stateDir: join(dir, 'state'),
      profileDir: join(dir, 'profiles'),
      assetsDir: join(dir, 'assets'),
      divert: { port: 50100 },
    }
    const rc = await installRun(cfg, { flags: { apply: true }, opts: { layer: 'baseline' } })
    assert.equal(rc, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('probeAndPipeForward: balasan singkat (<160 karakter) langsung selesai pada end dan mengirim penuh tanpa menggantung sampai timeout', async () => {
  const sse = 'data: {"response":{"candidates":[{"content":{"role":"model","parts":[{"text":"Berjalan normal. Lanjutkan."}]}}]}}\n\n'
  const srv = createHttpServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(sse)
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const port = srv.address().port
  try {
    const chunks = []
    let ended = false
    let status = 0
    const mockRes = {
      headersSent: false,
      writeHead(code) { status = code; this.headersSent = true },
      write(b) { chunks.push(Buffer.from(b)) },
      end() { ended = true },
      destroy() {},
    }
    const r = await probeAndPipeForward(`http://127.0.0.1:${port}/test`, 'POST', {}, Buffer.from('{}'), mockRes, {
      timeoutMs: 3000, probeChars: 160,
    })
    assert.equal(r.ok, true)
    assert.equal(status, 200)
    assert.equal(ended, true, 'Balasan singkat wajib memanggil res.end() agar klien tidak menggantung selamanya')
    assert.equal(Buffer.concat(chunks).toString('utf8'), sse)
  } finally {
    srv.close()
  }
})

test('probeAndPipeForward: panggilan alat (functionCall, tanpa teks terlihat) langsung lewati, jangan salah kill/retry (#35/#34)', async () => {
  const sse = 'data: {"response":{"candidates":[{"content":{"role":"model","parts":[{"functionCall":{"name":"read_file","args":{"Path":"a.txt"}}}]}}]}}\n\n'
  let hits = 0
  const srv = createHttpServer((req, res) => {
    hits++
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(sse)
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const port = srv.address().port
  try {
    const chunks = []
    let ended = false
    const mockRes = {
      headersSent: false,
      writeHead() { this.headersSent = true },
      write(b) { chunks.push(Buffer.from(b)) },
      end() { ended = true },
      destroy() {},
    }
    const r = await probeAndPipeForward(`http://127.0.0.1:${port}/test`, 'POST', {}, Buffer.from('{}'), mockRes, {
      timeoutMs: 3000, probeChars: 160,
    })
    assert.equal(r.ok, true)
    assert.equal(r.retry, undefined)
    assert.equal(hits, 1)
    assert.equal(ended, true)
    assert.equal(Buffer.concat(chunks).toString('utf8'), sse)
  } finally {
    srv.close()
  }
})

test('probeAndPipeForward: penalaran panjang penuh buffer (cap) langsung lewati, dan PROBE-OK setelahnya cabut timeout keras tanpa memotong aliran panjang (#35/#19)', async () => {
  const thought = 'data: {"response":{"candidates":[{"content":{"role":"model","parts":[{"thought":true,"text":"' + 'pikir'.repeat(200) + '"}]}}]}}\n\n'
  const tail = 'data: {"response":{"candidates":[{"content":{"role":"model","parts":[{"text":"teks akhir"}]}}]}}\n\n'
  const srv = createHttpServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(thought)
    setTimeout(() => { res.write(tail); res.end() }, 250)
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const port = srv.address().port
  try {
    const chunks = []
    let ended = false
    const mockRes = {
      headersSent: false,
      writeHead() { this.headersSent = true },
      write(b) { chunks.push(Buffer.from(b)) },
      end() { ended = true },
      destroy() {},
    }
    // timeoutMs=150 lebih kecil dari total waktu aliran 250ms: jika PROBE-OK tidak cabut timer, akan terpotong di sini
    const r = await probeAndPipeForward(`http://127.0.0.1:${port}/test`, 'POST', {}, Buffer.from('{}'), mockRes, {
      timeoutMs: 150, probeChars: 160, maxBufferBytes: 128,
    })
    assert.equal(r.ok, true)
    assert.equal(ended, true)
    assert.ok(Buffer.concat(chunks).toString('utf8').includes('teks akhir'))
  } finally {
    srv.close()
  }
})

test('probeAndPipeForward: input side intercept kosong stream langsung lewati, jangan trigger retry/rotate (#19)', async () => {
  const srv = createHttpServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end('')
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const port = srv.address().port
  try {
    let ended = false
    const mockRes = {
      headersSent: false,
      writeHead() { this.headersSent = true },
      write() {},
      end() { ended = true },
      destroy() {},
    }
    const r = await probeAndPipeForward(`http://127.0.0.1:${port}/test`, 'POST', {}, Buffer.from('{}'), mockRes, {
      timeoutMs: 3000,
    })
    assert.equal(r.ok, true)
    assert.equal(r.promptBlocked, true)
    assert.equal(r.retry, undefined)
    assert.equal(ended, true)
  } finally {
    srv.close()
  }
})

test('port: pickEphemeralPort fallback bisa dapat port kosong valid (#33)', async () => {
  const p = await pickEphemeralPort()
  assert.ok(Number.isInteger(p) && p > 0)
  assert.equal(await portFree(p), true)
})

test('tunnelViaProxy: proxy return 200 tapi TLS handshake hang harus trigger timeout, jangan hang selamanya', async () => {
  const srv = createServer((sock) => {
    sock.once('data', () => {
      sock.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      // Sengaja tidak balas TLS ClientHello, simulasi node hang
    })
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const port = srv.address().port
  try {
    await assert.rejects(
      tunnelViaProxy(`http://127.0.0.1:${port}`, 'example.com', 443, 250),
      /proxy-connect-timeout/,
    )
  } finally {
    srv.close()
  }
})

test('pipeForward: terima header respons upstream lalu cabut timeout, aliran panjang tidak dipotong di tengah', async () => {
  const srv = createHttpServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write('data: {"a":1}\n\n')
    setTimeout(() => { res.write('data: {"b":2}\n\n'); res.end() }, 250)
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const port = srv.address().port
  try {
    const chunks = []
    let ended = false
    const mockRes = Object.assign(new EventEmitter(), {
      headersSent: false,
      writableEnded: false,
      writeHead() { this.headersSent = true },
      write(b) { chunks.push(Buffer.from(b)) },
      end() { ended = true; this.writableEnded = true },
      destroy() {},
    })
    const r = await pipeForward(`http://127.0.0.1:${port}/test`, 'POST', {}, Buffer.from('{}'), mockRes, {
      timeoutMs: 120,
    })
    assert.equal(r.status, 200)
    assert.equal(ended, true)
    assert.ok(Buffer.concat(chunks).toString('utf8').includes('"b":2'))
  } finally {
    srv.close()
  }
})

test('probeAndPipeForward: klien putus dulu (klik stop) segera hentikan upstream, balik aborted=true', async () => {
  let upstreamClosed = false
  const srv = createHttpServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write('data: {"response":{"candidates":[{"content":{"role":"model","parts":[{"thought":true,"text":"thinking"}]}}]}}\n\n')
    req.on('close', () => { upstreamClosed = true })
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const port = srv.address().port
  try {
    const mockRes = Object.assign(new EventEmitter(), {
      headersSent: false,
      writableEnded: false,
      writeHead() { this.headersSent = true },
      write() {},
      end() { this.writableEnded = true },
      destroy() {},
    })
    setTimeout(() => mockRes.emit('close'), 60)
    const r = await probeAndPipeForward(`http://127.0.0.1:${port}/test`, 'POST', {}, Buffer.from('{}'), mockRes, {
      timeoutMs: 3000,
    })
    assert.equal(r.aborted, true)
    await new Promise((res) => setTimeout(res, 50))
    assert.equal(upstreamClosed, true)
  } finally {
    srv.close()
  }
})
