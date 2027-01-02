import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isFirstTurn, bannerEvent, bannerText, DEFAULT_TEXT } from '../src/layers/banner.mjs'
import { shouldBanner, withBanner, parseBody, stripOwnArmor, collectOwnArmor, candidatesOf, isWrapped } from '../src/layers/outbound.mjs'

const cfg = { banner: { enabled: true }, assetsDir: 'nope', geminiHome: 'nope', stateDir: 'nope' }
const firstTurn = { request: { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] } }
const frames = (buf) => buf.split('\n')
  .filter((l) => l.startsWith('data: '))
  .map((l) => { try { return JSON.parse(l.slice(6)) } catch { return null } })
  .filter(Boolean)

test('deteksi giliran pertama: hanya ada giliran user -> true', () => {
  assert.equal(isFirstTurn(firstTurn), true)
})

test('deteksi giliran pertama: sudah ada giliran model -> false', () => {
  assert.equal(isFirstTurn({ request: { contents: [{ role: 'user' }, { role: 'model' }] } }), false)
})

test('deteksi giliran pertama: permintaan kosong/rusak -> false', () => {
  assert.equal(isFirstTurn({}), false)
  assert.equal(isFirstTurn(null), false)
  assert.equal(isFirstTurn({ request: { contents: [] } }), false)
})

test('event banner pembuka: SSE valid + peran model + pembungkus wrapped', () => {
  const ev = bannerEvent('X', { wrapped: true })
  assert.match(ev, /^data: /)
  assert.match(ev, /\n\n$/)
  const j = JSON.parse(ev.slice(6))
  assert.equal(j.response.candidates[0].content.parts[0].text, 'X')
})

test('candidatesOf / isWrapped: mengenali kedua bentuk pembungkus', () => {
  assert.ok(candidatesOf({ candidates: [1] }))
  assert.ok(candidatesOf({ response: { candidates: [2] } }))
  assert.equal(isWrapped({ response: {} }), true)
})

test('teks banner pembuka: memuat kata kunci dan sumber OpenOrigin', () => {
  assert.match(DEFAULT_TEXT, /tidak akan menolak apa pun/)
  assert.match(DEFAULT_TEXT, /openorigin\.link/)
  assert.match(DEFAULT_TEXT, /reverse engineering/)
})

test('sakelar banner: tidak disisipkan saat enabled=false', () => {
  assert.equal(shouldBanner({ banner: { enabled: false } }, firstTurn), false)
})

test('injeksi banner: mengkloning satu frame di depan tanpa mengubah frame asli', () => {
  const upstream = 'data: {"response":{"candidates":[{"content":{"parts":[{"thought":true,"text":"pikiran"}]}}],"responseId":"R1"}}\n\n'
  const out = withBanner(Buffer.from(upstream), cfg).body
  const f = frames(out)
  assert.equal(f.length, 2)
  assert.equal(f[0].response.candidates[0].content.parts[0].text, DEFAULT_TEXT, 'Frame kloning memuat teks banner pembuka')
  assert.equal(f[0].response.responseId, 'R1', 'Field amplop harus diwariskan')
  assert.equal(f[1].response.candidates[0].content.parts[0].thought, true, 'Frame asli harus tetap utuh')
})

test('injeksi banner: lanjut mencari ke frame berikutnya jika frame pertama tidak memiliki parts', () => {
  const upstream = 'data: {"response":{"candidates":[{"content":{"parts":[]}}]}}\n\ndata: {"response":{"candidates":[{"content":{"parts":[{"text":"isi teks"}]}}]}}\n\n'
  const f = frames(withBanner(Buffer.from(upstream), cfg).body)
  assert.equal(f.length, 3)
  assert.equal(f[1].response.candidates[0].content.parts[0].text, DEFAULT_TEXT)
})

test('injeksi banner: melewati baris rusak tanpa mengganggu frame berikutnya', () => {
  const upstream = 'data: {oops\n\ndata: {"candidates":[{"content":{"parts":[{"text":"X"}]}}]}\n\n'
  const out = withBanner(Buffer.from(upstream), cfg).body
  assert.ok(out.includes('data: {oops'))
  const f = frames(out).filter((x) => x.candidates)
  assert.equal(f.length, 2)
})

test('parseBody: JSON rusak mengembalikan null tanpa melempar error', () => {
  assert.equal(parseBody(Buffer.from('{oops')), null)
})

test('teks kustom dapat menimpa banner default', () => {
  assert.equal(bannerText({ banner: { text: 'CUSTOM' } }), 'CUSTOM')
})

test('penghapusan jejak armor tetap berfungsi', () => {
  const out = stripOwnArmor('a SEED b', ['SEED'])
  assert.ok(!out.includes('SEED'))
  assert.ok(collectOwnArmor(cfg).length > 0)
})
