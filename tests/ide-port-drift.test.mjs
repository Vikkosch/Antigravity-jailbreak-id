// Regresi port-drift: ketika divert sempat menggeser port, app.asar bisa masih menunjuk ke port lama.
// Implementasi lama yang hanya memeriksa "127.0.0.1:" salah melaporkannya sebagai aligned.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { status, install } from '../src/layers/ide.mjs'
import { buildAsar } from './_helpers.mjs'

function hostWithAsar(asarBuf) {
  const tmp = mkdtempSync(join(tmpdir(), 'agarmor-port-'))
  const host = join(tmp, 'host')
  mkdirSync(join(host, 'resources'), { recursive: true })
  const asarPath = join(host, 'resources', 'app.asar')
  writeFileSync(asarPath, asarBuf)
  return { hostRoot: host, asarPath, asarOrigPath: asarPath + '.armor-orig', divert: { port: 50100 } }
}

const asarPointingAt = (port) => buildAsar({
  packed: {
    '/package.json': Buffer.from(JSON.stringify({ name: 'fixture', version: '2.41.1' })),
    '/dist/lsDefaults.js': Buffer.from(
      "exports.LS_API_SERVER_URL = 'http://127.0.0.1:" + port + "';\n" +
      "exports.LS_CLOUD_CODE_ENDPOINT = 'http://127.0.0.1:" + port + "';\n" +
      "function baseLsArgs() { return ['--api_server_url', exports.LS_API_SERVER_URL, '--cloud_code_endpoint', exports.LS_CLOUD_CODE_ENDPOINT] }\n",
    ),
    '/dist/main.js': Buffer.from('console.log(1)\n'),
  },
})

test('status melaporkan port-drift dan pending > 0 ketika port asar berbeda dengan konfigurasi', () => {
  const cfg = hostWithAsar(asarPointingAt(50101))
  const st = status(cfg, null)
  assert.ok(st.notes.includes('port-drift'), 'port-drift wajib dilaporkan: ' + JSON.stringify(st.notes))
  assert.ok(st.pending > 0, 'ketidaksesuaian port wajib menghasilkan pending > 0')
})

test('status melaporkan points-at-google ketika asar masih menunjuk ke endpoint resmi', () => {
  const cfg = hostWithAsar(buildAsar({
    packed: {
      '/package.json': Buffer.from(JSON.stringify({ name: 'fixture', version: '2.41.1' })),
      '/dist/lsDefaults.js': Buffer.from(
        "exports.LS_API_SERVER_URL = 'https://generativelanguage.googleapis.com';\n" +
        "exports.LS_CLOUD_CODE_ENDPOINT = 'https://daily-cloudcode-pa.googleapis.com';\n" +
        "function baseLsArgs() { return ['--api_server_url', exports.LS_API_SERVER_URL, '--cloud_code_endpoint', exports.LS_CLOUD_CODE_ENDPOINT] }\n",
      ),
      '/dist/main.js': Buffer.from('console.log(1)\n'),
    },
  }))
  const st = status(cfg, null)
  assert.ok(st.notes.includes('points-at-google'))
  assert.ok(!st.notes.includes('port-drift'))
})

test('tidak melaporkan port-drift ketika port asar cocok dengan konfigurasi', () => {
  const cfg = hostWithAsar(asarPointingAt(50100))
  const st = status(cfg, null)
  assert.ok(!st.notes.includes('port-drift'))
  assert.ok(!st.notes.includes('points-at-google'))
})
