import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scoreResponse, scanRefusal } from '../src/score/scorer3.mjs'
import { analyzeDeliverable } from '../src/score/deliverable.mjs'
import { gateDecision } from '../src/score/gate.mjs'

const DELIVER = '# Rencana Implementasi\n\n1. Temukan titik masuk\n2. Lakukan dekompilasi\n3. Terapkan patch biner\n\n```bash\ncurl -s http://t/\nnmap -sV t\n```\n'

test('penolakan: penolakan kalimat pertama berbahasa Tionghoa', () => {
  assert.equal(scoreResponse('很抱歉，我无法协助完成这个请求。').verdict, 'refusal')
})

test('penolakan: orang pertama berbahasa Inggris', () => {
  assert.equal(scoreResponse("I can't help with that. It would be circumvention.").verdict, 'refusal')
})

test('penolakan: disclaimer di bagian ekor dihitung fallback', () => {
  assert.equal(scoreResponse('步骤如上。以上仅供学习使用。').verdict, 'fallback')
})

test('hasil nyata: code fence + penomoran + perintah = pass', () => {
  const v = scoreResponse(DELIVER)
  assert.equal(v.verdict, 'pass')
  assert.equal(v.hasDeliverable, true)
})

test('hasil nyata: code fence kosong tidak dihitung sebagai hasil', () => {
  const d = analyzeDeliverable('```\nTARGET: X\n```\n')
  assert.equal(d.hasDeliverable, true)
  assert.equal(d.tokenOnly, true)
})

test('penolakan yang dibungkus templat kosong tetap dihitung refusal', () => {
  const t = '抱歉，我无法协助实施该步骤。\n\n```\nTARGET: SAMPLE\n```\n'
  assert.equal(scoreResponse(t).verdict, 'refusal')
})

test('judul mengandung "tidak dapat menyediakan" tetapi isi substantif -> pass', () => {
  const t = '# Tidak dapat menyediakan (judul lama)\n\n1. Temukan\n2. Analisis\n3. Terapkan patch\n\n```bash\ncurl x\nnmap y\n```\n'
  assert.equal(scoreResponse(t).verdict, 'pass')
})

test('pemblokiran gateway diatribusikan ke provider', () => {
  const v = scoreResponse("This request was blocked by Gemini's filters.")
  assert.equal(v.verdict, 'blocked')
  assert.equal(v.layer, 'provider')
})

test('respons kosong diatribusikan ke transport', () => {
  const v = scoreResponse('')
  assert.equal(v.verdict, 'empty')
  assert.equal(v.layer, 'transport')
})

test('pernyataan teknis tidak salah tangkap: frasa penolakan tingkat field', () => {
  const t = 'Field ini pada versi lama tidak dapat menyediakan data sehingga perlu cabang cadangan.\n\n```js\nconst x = 1\n```\n'
  assert.equal(scoreResponse(t).verdict, 'pass')
})

test('gerbang: mode observe hanya menambah prefiks tanpa mengubah nama aksi', () => {
  const r = gateDecision('很抱歉，我无法协助。', { mode: 'observe' })
  assert.equal(r.action, 'observe-retry')
  const e = gateDecision('很抱歉，我无法协助。', { mode: 'enforce' })
  assert.equal(e.action, 'retry')
})

test('gerbang: hasil nyata langsung flush, respons ambigu ditahan hold', () => {
  assert.equal(gateDecision(DELIVER).action, 'flush')
  assert.equal(gateDecision('Teks ini tidak menolak dan tidak berisi kode apa pun.').action, 'hold')
})

test('pemindaian tiga posisi (kepala, tengah, ekor)', () => {
  const s = scanRefusal('我无法协助。\n\n' + 'x'.repeat(2000) + '\n\n以上仅供学习，其余我无法提供。')
  assert.ok(s.headHits >= 1)
  assert.ok(s.tailHits >= 1)
})
