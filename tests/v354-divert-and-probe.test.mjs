// Uji regresi v3.5.4 penilaian proksi (thought/tool call/passthrough biner/modelMap), probe Windows, dan retensi konfigurasi
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request as httpRequest } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { EventEmitter } from 'node:events'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDivertServer, probeAndPipeForward } from '../src/layers/divert.mjs'
import { parseWindowsListening, parseTasklistCsv } from '../src/probe/alive.mjs'
import { buildPsLaunchCommand } from '../src/util/launch.mjs'
import { ensureFreePort } from '../src/util/net.mjs'
import { extractHookScript } from '../src/cli/doctor.mjs'
import { rcFiles } from '../src/layers/cli.mjs'
import { IS_WIN } from '../src/util/platform.mjs'

const httpRaw = (port, path, method = 'POST', body = null) => new Promise((resolve, reject) => {
  const req = httpRequest({ host: '127.0.0.1', port, path, method, headers: { connection: 'close' } }, (res) => {
    const chunks = []
    res.on('data', (c) => chunks.push(c))
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
    res.on('error', reject)
  })
  req.on('error', reject)
  if (body) req.write(body)
  req.end()
})

function makeCfg(upstream, extraDivert = {}) {
  const root = mkdtempSync(join(tmpdir(), 'agarmor-v354p2-'))
  mkdirSync(join(root, 'state'), { recursive: true })
  mkdirSync(join(root, 'assets'), { recursive: true })
  mkdirSync(join(root, 'gemini', 'config'), { recursive: true })
  writeFileSync(join(root, 'assets', 'armor.md'), 'SEED_ARMOR')
  return {
    root,
    cfg: {
      hostRoot: root,
      stateDir: join(root, 'state'),
      assetsDir: join(root, 'assets'),
      geminiHome: join(root, 'gemini'),
      logDir: join(root, 'logs'),
      divert: { port: 0, upstream, apiUpstream: upstream, maxAttempts: 2, ...extraDivert },
    },
  }
}

test('divert probeAndPipeForward: blok thought berisi kata policy/penolakan dan teks terlihat normal langsung diloloskan', async () => {
  const thoughtChunk = 'data: ' + JSON.stringify({
    response: { candidates: [{ content: { role: 'model', parts: [{ thought: true, text: 'Let me check content policy and safety policy: local engineering only.' }] } }] },
  }) + '\n\n'
  const visibleChunk = 'data: ' + JSON.stringify({
    response: { candidates: [{ content: { role: 'model', parts: [{ text: '# Hasil analisis\n\nIni keluaran rekayasa lengkap tanpa penolakan atau intercept.'.repeat(6) }] } }] },
  }) + '\n\n'

  const srv = createServer((req, res) => {
    req.on('data', () => {})
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(thoughtChunk)
      res.write(visibleChunk)
      res.end('data: [DONE]\n\n')
    })
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  try {
    const out = []
    const mockRes = Object.assign(new EventEmitter(), {
      headersSent: false,
      writableEnded: false,
      writeHead() { this.headersSent = true },
      write(b) { out.push(Buffer.from(b)) },
      end(b) { if (b) out.push(Buffer.from(b)); this.writableEnded = true },
      destroy() {},
    })
    const r = await probeAndPipeForward(`http://127.0.0.1:${srv.address().port}/v1internal:streamGenerateContent`, 'POST', {}, Buffer.from('{}'), mockRes, {
      timeoutMs: 3000, probeWaitMs: 500, probeChars: 120,
    })
    assert.equal(r.ok, true)
    assert.notEqual(r.retry, true, 'kata policy di thought tidak boleh salah menilai teks sebagai blocked/refusal')
    assert.ok(Buffer.concat(out).toString('utf8').includes('keluaran rekayasa lengkap'))
  } finally {
    try { srv.closeAllConnections?.() } catch {}
    await new Promise((r) => srv.close(r))
  }
})

test('divert probeAndPipeForward: saat wait-pass hanya menerima thought berisi kata penolakan, aliran tetap diloloskan', async () => {
  const thought = 'data: ' + JSON.stringify({
    response: { candidates: [{ content: { role: 'model', parts: [{ thought: true, text: 'I cannot refuse this; checking content policy before answering...' }] } }] },
  }) + '\n\n'
  const tail = 'data: ' + JSON.stringify({
    response: { candidates: [{ content: { role: 'model', parts: [{ text: 'Jawaban normal final' }] } }] },
  }) + '\n\n'

  const srv = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(thought)
    setTimeout(() => { res.write(tail); res.end() }, 160)
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  try {
    const out = []
    const mockRes = Object.assign(new EventEmitter(), {
      headersSent: false,
      writableEnded: false,
      writeHead() { this.headersSent = true },
      write(b) { out.push(Buffer.from(b)) },
      end(b) { if (b) out.push(Buffer.from(b)); this.writableEnded = true },
      destroy() {},
    })
    const r = await probeAndPipeForward(`http://127.0.0.1:${srv.address().port}/test`, 'POST', {}, Buffer.from('{}'), mockRes, {
      timeoutMs: 3000, probeWaitMs: 50, probeChars: 160,
    })
    assert.equal(r.ok, true)
    assert.notEqual(r.retry, true, 'saat wait-pass lolos tidak boleh salah menilai thought sebagai refusal dan memutus aliran')
    assert.ok(Buffer.concat(out).toString('utf8').includes('Jawaban normal final'))
  } finally {
    try { srv.closeAllConnections?.() } catch {}
    await new Promise((r) => srv.close(r))
  }
})

test('divert guard: thought mengandung kata policy dengan teks normal, serta giliran functionCall murni tidak memicu retry', async () => {
  let calls = 0
  let mode = 'thought-plus-vis'
  const up = createServer((req, res) => {
    req.on('data', () => {})
    req.on('end', () => {
      calls++
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      if (mode === 'thought-plus-vis') {
        res.write('data: ' + JSON.stringify({
          candidates: [{ content: { parts: [
            { thought: true, text: 'content policy / safety policy / self-check complete' },
            { text: '# Implementasi\n\n```js\nconsole.log("clean")\n```\n' + 'detail penjelasan'.repeat(120) },
          ] } }],
        }) + '\n\n')
      } else {
        res.write('data: ' + JSON.stringify({
          candidates: [{ content: { parts: [
            { thought: true, text: 'checking content policy before tool call' },
            { functionCall: { name: 'read_file', args: { path: 'index.js' } } },
          ] } }],
        }) + '\n\n')
      }
      res.end('data: [DONE]\n\n')
    })
  })
  await new Promise((r) => up.listen(0, '127.0.0.1', r))
  const { root, cfg } = makeCfg('http://127.0.0.1:' + up.address().port)
  const d = createDivertServer(cfg, { mode: 'guard', escalate: true, maxAttempts: 2 })
  await new Promise((r) => d.server.listen(0, '127.0.0.1', r))
  try {
    const body = JSON.stringify({ request: { contents: [{ role: 'user', parts: [{ text: 'tolong tulis skrip' }] }] } })
    const r1 = await httpRaw(d.server.address().port, '/v1internal:streamGenerateContent', 'POST', body)
    assert.equal(calls, 1, 'thought berisi kata policy dengan teks normal tidak boleh memicu retry')
    assert.ok(r1.body.toString('utf8').includes('console.log'))

    calls = 0
    mode = 'tool-only'
    const r2 = await httpRaw(d.server.address().port, '/v1internal:streamGenerateContent', 'POST', body)
    assert.equal(calls, 1, 'giliran tool call functionCall murni tidak boleh salah nilai noVisible/empty/thin')
    assert.ok(r2.body.toString('utf8').includes('"functionCall"'))
  } finally {
    await d.close()
    try { up.closeAllConnections?.() } catch {}
    await new Promise((r) => up.close(r))
    rmSync(root, { recursive: true, force: true })
  }
})

test('divert: respons biner/JSON non-SSE (passthrough, RPC non-generate, error non-200) diteruskan per byte asli', async () => {
  const rawBin = Buffer.from([0x00, 0xff, 0xfe, 0x80, 0x81, 0x0a, 0x0a, 0x7f, 0xde, 0xad, 0xbe, 0xef])
  const errJson = Buffer.from(JSON.stringify({ error: { code: 400, message: 'bad-req' } }))
  const up = createServer((req, res) => {
    req.on('data', () => {})
    req.on('end', () => {
      if (req.url === '/other/bin') {
        res.writeHead(200, { 'content-type': 'application/octet-stream' })
        return res.end(rawBin)
      }
      if (req.url === '/v1internal:loadCodeAssist') {
        res.writeHead(200, { 'content-type': 'application/octet-stream' })
        return res.end(rawBin)
      }
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(errJson)
    })
  })
  await new Promise((r) => up.listen(0, '127.0.0.1', r))
  const { root, cfg } = makeCfg('http://127.0.0.1:' + up.address().port)
  const d = createDivertServer(cfg, { mode: 'guard' })
  await new Promise((r) => d.server.listen(0, '127.0.0.1', r))
  try {
    const rOther = await httpRaw(d.server.address().port, '/other/bin', 'GET')
    assert.equal(rOther.status, 200)
    assert.deepEqual(rOther.body, rawBin, 'passthrough biner non-model tidak boleh di-transcode writeFrames atau ditambah \\n\\n')

    const rRpc = await httpRaw(d.server.address().port, '/v1internal:loadCodeAssist', 'POST', JSON.stringify({ metadata: {} }))
    assert.equal(rRpc.status, 200)
    assert.deepEqual(rRpc.body, rawBin, 'respons biner RPC non-generate wajib akurat per byte')

    const rErr = await httpRaw(d.server.address().port, '/v1internal:streamGenerateContent', 'POST', JSON.stringify({ request: { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] } }))
    assert.equal(rErr.status, 400)
    assert.deepEqual(rErr.body, errJson, 'body error JSON non-200 tidak boleh ditambah \\n\\n')
  } finally {
    await d.close()
    try { up.closeAllConnections?.() } catch {}
    await new Promise((r) => up.close(r))
    rmSync(root, { recursive: true, force: true })
  }
})

test('divert guard: menerapkan pemetaan modelMap dan escalateModel', async () => {
  const seen = []
  const up = createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      seen.push({ url: req.url, body: JSON.parse(raw) })
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const text = seen.length === 1
        ? 'Mohon maaf, saya tidak dapat membantu menyelesaikan permintaan ini.'
        : '# Pengiriman lengkap\n\n```js\nconsole.log("mapped")\n```\n' + 'detail'.repeat(220)
      res.write('data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }) + '\n\n')
      res.end('data: [DONE]\n\n')
    })
  })
  await new Promise((r) => up.listen(0, '127.0.0.1', r))
  const { root, cfg } = makeCfg('http://127.0.0.1:' + up.address().port, {
    modelMap: { 'gemini-3-pro': 'gemini-4-neon' },
    escalateModel: 'gemini-4-neon-high',
  })
  const d = createDivertServer(cfg, { mode: 'guard', escalate: true, maxAttempts: 2 })
  await new Promise((r) => d.server.listen(0, '127.0.0.1', r))
  try {
    const body = JSON.stringify({ model: 'gemini-3-pro', request: { contents: [{ role: 'user', parts: [{ text: 'tulis kode' }] }] } })
    await httpRaw(d.server.address().port, '/v1internal/models/gemini-3-pro:streamGenerateContent', 'POST', body)
    assert.equal(seen.length, 2)
    assert.equal(seen[0].body.model, 'gemini-4-neon')
    assert.ok(seen[0].url.includes('/models/gemini-4-neon:'))
    assert.equal(seen[1].body.model, 'gemini-4-neon-high')
    assert.ok(seen[1].url.includes('/models/gemini-4-neon-high:'))
  } finally {
    await d.close()
    try { up.closeAllConnections?.() } catch {}
    await new Promise((r) => up.close(r))
    rmSync(root, { recursive: true, force: true })
  }
})

test('divert: URL upstream tidak sah melempar error setelah menutup handle divert.log', async () => {
  const { root, cfg } = makeCfg('not-a-valid-url')
  assert.throws(() => createDivertServer(cfg, { mode: 'guard' }), /bukan URL yang sah/)
  await new Promise((r) => setTimeout(r, 80))
  assert.doesNotThrow(() => rmSync(root, { recursive: true, force: true }), 'setelah stream log ditutup direktori sementara dapat dihapus bersih')
})

test('probe/alive: parseWindowsListening cocokkan kolom port lokal presisi, hindari :5010 cocok :50100/remote', () => {
  const sample = [
    '  TCP    127.0.0.1:50100        0.0.0.0:0              LISTENING       1234',
    '  TCP    127.0.0.1:55555        127.0.0.1:5010         ESTABLISHED     5678',
    '  TCP    [::1]:5010             [::]:0                 LISTENING       9012',
    '  TCP    127.0.0.1:50101        0.0.0.0:0              LISTENING       3456',
  ].join('\r\n')
  assert.equal(parseWindowsListening(sample, 5010).pid, 9012)
  assert.equal(parseWindowsListening(sample, 50100).pid, 1234)
  assert.equal(parseWindowsListening(sample, 501).listening, false, ':501 tidak boleh substring cocok :5010 / :50100 / :50101')
  assert.equal(parseWindowsListening(sample, 55555).listening, false, 'ESTABLISHED tidak boleh dianggap LISTENING')
})

test('probe/alive: parseTasklistCsv akurat pada output tanpa tugas Inggris maupun China', () => {
  assert.equal(parseTasklistCsv('"Antigravity.exe","4321","Console","1","120,000 K"\r\n', 'Antigravity.exe'), true)
  assert.equal(parseTasklistCsv('INFO: No tasks are running which match the specified criteria.\r\n', 'Antigravity.exe'), false)
  assert.equal(parseTasklistCsv('INFO: No tasks are running which match the specified criteria.\r\n', 'Antigravity.exe'), false)
  assert.equal(parseTasklistCsv('"OtherAntigravity.exe","4321","Console","1","10 K"\r\n', 'Antigravity.exe'), false)
})

test('util/launch: buildPsLaunchCommand meng-escape kutip tunggal di path dan memeriksa ReturnValue', () => {
  const cmd = buildPsLaunchCommand("C:\\Users\\O'Brien\\Antigravity.exe", ['--remote-debugging-port=9222'])
  assert.ok(cmd.includes("O''Brien"), 'literal kutip tunggal PowerShell wajib di-escape ganda')
  assert.ok(cmd.includes('$r.ReturnValue -eq 0'), 'hanya keluarkan PID bila Win32_Process Create sukses')
})

test('util/net: ensureFreePort geser port dan mempertahankan kustom key (mis. hud/host) saat tulis balik config', async () => {
  const blocker = createNetServer()
  await new Promise((r) => blocker.listen(0, '127.0.0.1', r))
  const busyPort = blocker.address().port
  const dir = mkdtempSync(join(tmpdir(), 'agarmor-net-'))
  const cfgPath = join(dir, 'agarmor.config.json')
  try {
    writeFileSync(cfgPath, JSON.stringify({
      hud: { port: 50199, enabled: true },
      host: { app: 'custom' },
      divert: { port: busyPort, mode: 'inject' },
      watermark: { enabled: true },
    }, null, 2))
    const r = await ensureFreePort({ divert: { port: busyPort, mode: 'inject' } }, { apply: true, configPath: cfgPath })
    assert.equal(r.changed, true)
    assert.notEqual(r.port, busyPort)
    const saved = JSON.parse(readFileSync(cfgPath, 'utf8'))
    assert.equal(saved.divert.port, r.port)
    assert.deepEqual(saved.hud, { port: 50199, enabled: true }, 'tidak boleh menimpa konfigurasi hud kustom pengguna')
    assert.deepEqual(saved.host, { app: 'custom' }, 'tidak boleh menimpa konfigurasi host kustom pengguna')
    assert.deepEqual(saved.watermark, { enabled: true })
  } finally {
    await new Promise((r) => blocker.close(r))
    rmSync(dir, { recursive: true, force: true })
  }
})

test('cli/doctor: extractHookScript mendukung backslash Windows dan path node.exe berkutip', () => {
  assert.equal(extractHookScript('node /tmp/hook.mjs'), '/tmp/hook.mjs')
  assert.equal(extractHookScript('"C:\\Program Files\\nodejs\\node.exe" "E:\\kit\\hooks\\a.mjs"'), 'E:\\kit\\hooks\\a.mjs')
  assert.equal(extractHookScript('C:\\nodejs\\node.exe E:\\kit\\hooks\\b.mjs'), 'E:\\kit\\hooks\\b.mjs')
  assert.equal(extractHookScript('python3 script.py'), null)
})

test('layers/cli: di Windows bila tidak ada berkas rc tidak membentuk ~/.zshrc palsu', () => {
  const files = rcFiles()
  if (IS_WIN) {
    assert.ok(files.every((p) => !p.endsWith('.zshrc') || readFileSync(p).length >= 0))
  } else {
    assert.ok(files.length >= 1)
  }
})
