import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mergeDeep, DEFAULTS } from '../src/util/paths.mjs'

test('mergeDeep: objek bersarang digabung mendalam, array diganti utuh', () => {
  const base = { a: 1, n: { x: 1, y: 2 }, arr: [1, 2] }
  const over = { n: { y: 9, z: 3 }, arr: [7] }
  const out = mergeDeep(base, over)
  assert.equal(out.a, 1)
  assert.deepEqual(out.n, { x: 1, y: 9, z: 3 }, 'Kunci default tidak boleh hilang tertimpa konfigurasi pengguna')
  assert.deepEqual(out.arr, [7], 'Array harus diganti secara utuh')
})

test('mergeDeep: mengembalikan base apa adanya jika over bukan objek', () => {
  assert.deepEqual(mergeDeep({ a: 1 }, null), { a: 1 })
  assert.deepEqual(mergeDeep({ a: 1 }, [1]), { a: 1 })
})

test('konfigurasi: menulis divert.port saja tetap harus mempertahankan upstream / apiUpstream', () => {
  // Reproduksi minimal bug "logout sendiri": penggabungan dangkal akan menimpa seluruh objek divert,
  // sehingga upstream=undefined, lalu proksi menyusun undefined/path -> Invalid URL -> 502.
  const out = mergeDeep(DEFAULTS, { divert: { port: 50999 } })
  assert.equal(out.divert.port, 50999)
  assert.equal(out.divert.upstream, DEFAULTS.divert.upstream)
  assert.equal(out.divert.apiUpstream, DEFAULTS.divert.apiUpstream)
  assert.ok(/^https:\/\//.test(out.divert.upstream))
})

test('konfigurasi: endpoint dalam agarmor.config.json di repositori wajib berupa URL valid', () => {
  const raw = JSON.parse(readFileSync('agarmor.config.json', 'utf8'))
  const out = mergeDeep(DEFAULTS, raw)
  for (const key of ['upstream', 'apiUpstream']) {
    assert.ok(/^https?:\/\/[^/]+/.test(String(out.divert[key])), key + ' wajib berupa URL valid, aktual: ' + out.divert[key])
    assert.ok(!/undefined/.test(String(out.divert[key])), key + ' tidak boleh mengandung undefined')
  }
})
