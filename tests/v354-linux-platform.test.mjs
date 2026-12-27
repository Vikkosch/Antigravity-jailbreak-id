// Uji regresi v3.5.4 abstraksi platform Linux, deteksi path host, proksi GNOME/env, dan skrip instalasi
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { IS_WIN, IS_MAC, IS_LINUX, IS_POSIX } from '../src/util/platform.mjs'
import { linuxCommonRoots } from '../src/util/hostfind.mjs'
import { parseGnomeProxy, resolveEgress } from '../src/layers/egress.mjs'

test('platform: konstanta IS_LINUX dan IS_POSIX konsisten dengan process.platform', () => {
  assert.equal(IS_LINUX, process.platform === 'linux')
  assert.equal(IS_POSIX, !IS_WIN)
  assert.equal([IS_WIN, IS_MAC, IS_LINUX].filter(Boolean).length <= 1, true)
})

test('hostfind: linuxCommonRoots mencakup path instalasi desktop dan direktori pengguna umum', () => {
  const roots = linuxCommonRoots('/home/tester')
  assert.ok(roots.includes('/opt/Antigravity'))
  assert.ok(roots.includes('/usr/share/antigravity'))
  assert.ok(roots.some((r) => r.replace(/\\/g, '/').includes('/home/tester/.local/share/antigravity')))
})

test('egress: parseGnomeProxy hanya mengembalikan proksi HTTP valid pada mode manual', () => {
  assert.deepEqual(parseGnomeProxy("'manual'", "'127.0.0.1'", '7890'), { kind: 'http', url: 'http://127.0.0.1:7890' })
  assert.equal(parseGnomeProxy("'none'", "'127.0.0.1'", '7890'), null)
  assert.equal(parseGnomeProxy("'auto'", "'127.0.0.1'", '7890'), null)
  assert.equal(parseGnomeProxy("'manual'", "''", '0'), null)
})

test('egress: resolveEgress mendukung ALL_PROXY Linux (hanya HTTP/HTTPS), menolak socks jadi langsung', () => {
  const r1 = resolveEgress({ divert: {} }, { ALL_PROXY: 'http://127.0.0.1:7897' }, { run: () => '' })
  assert.equal(r1.kind, 'http')
  assert.equal(r1.url, 'http://127.0.0.1:7897')
  assert.equal(r1.why, 'env')

  const r2 = resolveEgress({ divert: {} }, { ALL_PROXY: 'socks5://127.0.0.1:7891' }, { run: () => '' })
  assert.equal(r2.kind, 'direct')
})

test('linux scripts: .gitattributes mengunci *.sh ke LF, skrip pasang/copot mencakup --cli-only / systemd / nohup', () => {
  const attrs = readFileSync('.gitattributes', 'utf8')
  assert.match(attrs, /^\*\.sh\s+text\s+eol=lf$/m, '.gitattributes wajib mengunci *.sh ke LF agar checkout Windows tidak menjadi CRLF')
  for (const name of ['install-linux.sh', 'uninstall-linux.sh']) {
    const raw = readFileSync(name, 'utf8')
    assert.ok(raw.startsWith('#!/usr/bin/env bash\n'), `${name} harus dibuka shebang LF`)
    assert.equal(raw.includes('\r'), false, `${name} dilarang mengandung CRLF (di Linux memicu /usr/bin/env: bash\\r: No such file)`)
  }
  const inst = readFileSync('install-linux.sh', 'utf8')
  assert.match(inst, /--cli-only/)
  assert.match(inst, /systemd\/user/)
  assert.match(inst, /nohup/)
  assert.match(inst, /__agarmor_alive/)
})
