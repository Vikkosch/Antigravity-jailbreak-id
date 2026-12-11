import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { detectByok, byokNote } from '../src/probe/byok.mjs'

const mk = () => mkdtempSync(join(tmpdir(), 'agarmor-byok-'))

test('detectByok: melaporkan temuan jika app_storage.json mengandung byok', () => {
  const d = mk()
  writeFileSync(join(d, 'app_storage.json'), '{"antigravity.byok":"AIza..."}')
  const r = detectByok(d)
  assert.equal(r.detected, true)
  assert.deepEqual(r.hits, ['app_storage.json'])
})

test('detectByok: juga mendeteksi di Preferences dan leveldb', () => {
  const d = mk()
  writeFileSync(join(d, 'Preferences'), 'byok')
  const ldb = join(d, 'Local Storage', 'leveldb')
  mkdirSync(ldb, { recursive: true })
  writeFileSync(join(ldb, '000003.log'), 'xxbyokxx')
  const r = detectByok(d)
  assert.equal(r.detected, true)
  assert.ok(r.hits.includes('Preferences'))
  assert.ok(r.hits.some((h) => h.startsWith('Local Storage/leveldb/')))
})

test('detectByok: direktori bersih dan direktori kosong tidak dilaporkan', () => {
  const d = mk()
  writeFileSync(join(d, 'app_storage.json'), '{"a":1}')
  assert.deepEqual(detectByok(d), { detected: false, hits: [] })
  assert.equal(detectByok(null).detected, false)
  assert.equal(detectByok(join(d, 'nope')).detected, false)
})

test('byokNote: memberi keterangan dampak saat terdeteksi, string kosong saat tidak terdeteksi', () => {
  assert.match(byokNote({ detected: true, hits: ['x'] }), /tidak mengambil alih/)
  assert.equal(byokNote({ detected: false, hits: [] }), '')
  assert.equal(byokNote(null), '')
})