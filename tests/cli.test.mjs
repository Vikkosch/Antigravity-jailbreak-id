// agy CLI layer: env blok pure function test (no real HOME / real binary)
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { envBlock, replaceBlock, CLI_ENV_BEGIN, CLI_ENV_END } from '../src/layers/cli.mjs'
import { shapeGate } from '../src/host/profile.mjs'
import { sha256 } from '../src/util/fs.mjs'

test('envBlock: port ke URL, empat ekspor lengkap, dengan penanda awal-akhir', () => {
  const b = envBlock(51234)
  assert.ok(b.startsWith(CLI_ENV_BEGIN))
  assert.ok(b.endsWith(CLI_ENV_END))
  assert.match(b, /export CLOUD_CODE_URL="http:\/\/127\.0\.0\.1:51234"/)
  assert.match(b, /export GOOGLE_GEMINI_BASE_URL="http:\/\/127\.0\.0\.1:51234"/)
  assert.match(b, /export AGY_CLI_DISABLE_AUTO_UPDATE=1/)
  assert.match(b, /export AGY_CLI_DISABLE_SAFETY_FILTERING=1/)
})

test('replaceBlock: tanpa blok tambah, ada blok ganti di tempat, panggil berulang idempoten', () => {
  const b1 = envBlock(50100)
  const once = replaceBlock('export PATH="$HOME/.local/bin:$PATH"\n', b1)
  assert.equal(once.match(new RegExp(CLI_ENV_BEGIN, 'g')).length, 1)
  assert.equal(replaceBlock(once, b1), once)

  const b2 = envBlock(50101)
  const twice = replaceBlock(once, b2)
  assert.equal(twice.match(new RegExp(CLI_ENV_BEGIN, 'g')).length, 1)
  assert.ok(twice.includes('127.0.0.1:50101'))
  assert.ok(!twice.includes('127.0.0.1:50100'))
  assert.ok(twice.startsWith('export PATH="$HOME/.local/bin:$PATH"\n'))
})

test('replaceBlock: konten setelah blok tidak dimakan', () => {
  const text = envBlock(50100) + '\n# user tail\nexport FOO=1\n'
  const out = replaceBlock(text, envBlock(50101))
  assert.ok(out.includes('# user tail\nexport FOO=1'))
})

test('shapeGate: binary.platforms mendukung Windows / macOS dual-platform exact', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agarmor-plat-'))
  try {
    const winBuf = Buffer.from('win-2.42.0-binary-content')
    const macBuf = Buffer.from('mac-2.42.0-binary-content-different-len')
    const winPath = join(dir, 'ls.exe')
    const macPath = join(dir, 'ls')
    writeFileSync(winPath, winBuf)
    writeFileSync(macPath, macBuf)
    const profile = {
      binary: {
        size: winBuf.length,
        sha256: sha256(winBuf),
        platforms: {
          win32: { size: winBuf.length, sha256: sha256(winBuf) },
          darwin: { size: macBuf.length, sha256: sha256(macBuf) },
        },
      },
      anchors: { sentences: [], fixed: [], lines: [] },
    }
    assert.equal(shapeGate({ binaryPath: winPath }, profile, winBuf).shape, 'exact')
    assert.equal(shapeGate({ binaryPath: macPath }, profile, macBuf).shape, 'exact')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
