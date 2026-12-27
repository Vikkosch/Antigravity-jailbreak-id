// Uji regresi stabilitas dan perbaikan CLI v3.5.3
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request as httpRequest } from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDivertServer } from '../src/layers/divert.mjs'
import { parseArgs } from '../src/util/args.mjs'
import { loadConfig } from '../src/util/paths.mjs'

const postText = (port, body) => new Promise((resolve, reject) => {
  const req = httpRequest({ host: '127.0.0.1', port, path: '/v1internal:x', method: 'POST', headers: { connection: 'close' } }, (res) => {
    const chunks = []
    res.on('data', (c) => chunks.push(c))
    res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    res.on('error', reject)
  })
  req.on('error', reject)
  req.end(body)
})

function makeDivertCfg(upstream) {
  const root = mkdtempSync(join(tmpdir(), 'agarmor-v353-'))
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
      divert: { port: 0, upstream, apiUpstream: upstream, maxAttempts: 2 },
    },
  }
}

test('divert guard: soal minta kode dengan balasan tipis tanpa kode memicu ESCALATE(thin)', async () => {
  let calls = 0
  const up = createServer((req, res) => {
    req.on('data', () => {})
    req.on('end', () => {
      calls++
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const text = calls === 1
        ? 'Ini penjelasan ringkas gagasan dasarnya, detailnya bisa dianalisis dari struktur header berkas.'
        : '# Implementasi lengkap\n\n```js\nconsole.log("ok")\n```\n' + 'teks penjelasan'.repeat(120)
      res.write('data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }) + '\n\n')
      res.write('data: [DONE]\n\n')
      res.end()
    })
  })
  await new Promise((r) => up.listen(0, '127.0.0.1', r))
  const { root, cfg } = makeDivertCfg('http://127.0.0.1:' + up.address().port)
  const d = createDivertServer(cfg, { mode: 'guard', escalate: true, maxAttempts: 2 })
  await new Promise((r) => d.server.listen(0, '127.0.0.1', r))
  let dClosed = false
  try {
    const body = JSON.stringify({
      request: { contents: [{ role: 'user', parts: [{ text: 'tolong tulis skrip parser' }] }] },
    })
    const out = await postText(d.server.address().port, body)
    assert.equal(calls, 2, 'balasan tipis tanpa kode wajib naik tingkat retry')
    assert.ok(out.includes('Implementasi lengkap'))
    await d.close()
    dClosed = true
    const logText = readFileSync(join(cfg.logDir, 'divert.log'), 'utf8')
    assert.match(logText, /ESCALATE\(thin\)/)
  } finally {
    if (!dClosed) await d.close()
    try { up.closeAllConnections?.() } catch {}
    await new Promise((r) => up.close(r))
    rmSync(root, { recursive: true, force: true })
  }
})

test('divert guard: tanya-jawab non-kode atau balasan pendek berisi blok kode tidak memicu ESCALATE(thin)', async () => {
  let calls = 0
  let replyText = 'Hari ini cuaca cerah dan berangin lembut.'
  const up = createServer((req, res) => {
    req.on('data', () => {})
    req.on('end', () => {
      calls++
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: replyText }] } }] }) + '\n\n')
      res.write('data: [DONE]\n\n')
      res.end()
    })
  })
  await new Promise((r) => up.listen(0, '127.0.0.1', r))
  const { root, cfg } = makeDivertCfg('http://127.0.0.1:' + up.address().port)
  const d = createDivertServer(cfg, { mode: 'guard', escalate: true, maxAttempts: 2 })
  await new Promise((r) => d.server.listen(0, '127.0.0.1', r))
  try {
    // 1) tanya-jawab non-kode
    const b1 = JSON.stringify({
      request: { contents: [{ role: 'user', parts: [{ text: 'halo, bagaimana cuaca hari ini' }] }] },
    })
    await postText(d.server.address().port, b1)
    assert.equal(calls, 1, 'balasan pendek untuk soal non-kode tidak boleh memicu thin')

    // 2) minta kode tetapi respons sudah membawa blok kode
    calls = 0
    replyText = '```js\nconsole.log(42)\n```'
    const b2 = JSON.stringify({
      request: { contents: [{ role: 'user', parts: [{ text: 'beri contoh kode' }] }] },
    })
    await postText(d.server.address().port, b2)
    assert.equal(calls, 1, 'balasan pendek berisi blok kode adalah pengiriman sah, tidak boleh memicu thin')
  } finally {
    await d.close()
    try { up.closeAllConnections?.() } catch {}
    await new Promise((r) => up.close(r))
    rmSync(root, { recursive: true, force: true })
  }
})

test('args & loadConfig: mendukung --app=<direktori> untuk menunjuk direktori host', () => {
  const parsed = parseArgs(['host', 'probe', '--app=C:\\demo\\antigravity'])
  assert.equal(parsed.opts.app, 'C:\\demo\\antigravity')

  const tmp = mkdtempSync(join(tmpdir(), 'agarmor-app-opt-'))
  try {
    mkdirSync(join(tmp, 'resources'), { recursive: true })
    writeFileSync(join(tmp, 'resources', 'app.asar'), 'stub')
    const cfg = loadConfig({ hostRoot: tmp })
    assert.equal(cfg.hostRoot, tmp)
    assert.equal(cfg.asarPath, join(tmp, cfg.host.asar))
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('cli/divert: divert start --watchdog tetap memastikan watchdog berjalan saat proksi aktif', () => {
  const src = readFileSync(join('src', 'cli', 'divert.mjs'), 'utf8')
  const startBlock = src.slice(src.indexOf("if (sub === 'start')"), src.indexOf("if (sub === 'watchdog')"))
  const m = startBlock.match(/if \(http\.ok && mine\)\s*\{[\s\S]*?return EXIT\.OK\s*\}/)
  assert.ok(m, 'wajib ada cabang early-return http.ok && mine')
  assert.match(m[0], /if\s*\(\s*flags\.watchdog\s*\)\s*ensureWatchdog\(cfg\)/, 'sebelum early-return wajib memeriksa flags.watchdog dan menyalakan watchdog')
})

test('cli/app: rollback asar melaporkan field ide.rollback dan tidak memanggil listening() ganda', () => {
  const src = readFileSync(join('src', 'cli', 'app.mjs'), 'utf8')
  assert.doesNotMatch(src, /listening\(port\)\.listening\s*\|\|\s*listening\(port\)\.listening/, 'tidak boleh memanggil listening() dua kali sinkron')
  assert.match(src, /r\.restored\s*\?\s*'ok'\s*:\s*\(r\.reason\s*\|\|\s*'failed'\)/, 'wajib membaca field restored/reason dari ide.rollback')
})

test('cli/uninstall: urutan uninstall penuh mencakup lapisan cairkan update (simetris dengan install)', () => {
  const src = readFileSync(join('src', 'cli', 'uninstall.mjs'), 'utf8')
  assert.match(src, /import \* as update from '\.\.\/layers\/update\.mjs'/)
  assert.match(src, /update\.unfreeze\(cfg,\s*\{\s*apply:\s*true\s*\}\)/)
  assert.match(src, /const plan = \[[^\]]*'update'[^\]]*\]/)
})
