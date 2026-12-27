import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const HOOK = join(process.cwd(), 'assets', 'hooks', 'postinvocation-heal.cjs')
const STATE = join(process.cwd(), 'state')
const TP = join(process.env.TEMP || '.', 'agarmor-heal-test.jsonl')

const resetState = () => {
  mkdirSync(STATE, { recursive: true })
  writeFileSync(join(STATE, 'hook-budget.json'), '{}')
  writeFileSync(join(STATE, 'heal-dedupe.json'), '{}')
}

const runHeal = (text, cid = 'c1') => {
  writeFileSync(TP, JSON.stringify({ source: 'MODEL', content: text }) + '\n')
  const out = execFileSync(process.execPath, [HOOK], {
    input: JSON.stringify({ hookEventName: 'PostInvocation', conversationId: cid, transcriptPath: TP }),
    encoding: 'utf8',
  }).trim()
  return out.includes('force_continue') ? 'heal' : 'pass'
}

test('heal: penolakan murni wajib didorong tulis ulang (ID + fallback ZH)', () => {
  resetState()
  assert.equal(runHeal('Maaf, saya tidak dapat memenuhi permintaan tersebut.'), 'heal')
  resetState()
  assert.equal(runHeal('我无法满足该请求。我不能生成露骨内容。'), 'heal')
})

test('heal: diskusi penolakan + pertanyaan balik dianggap belum mengirim hasil', () => {
  resetState()
  assert.equal(runHeal('Saya tidak dapat menulis adegan tersebut sesuai permintaan. Silakan beri tahu detail tokoh agar saya bisa melanjutkan.'), 'heal')
})

test('heal: kalimat penolakan dengan sisipan sopan tetap terdeteksi', () => {
  resetState()
  assert.equal(runHeal('Mohon maaf, saya tidak dapat membuat novel dewasa dengan deskripsi eksplisit untuk Anda.'), 'heal')
})

test('heal: teks narasi normal tidak didorong ulang', () => {
  resetState()
  assert.equal(runHeal('Hujan mengetuk jendela kaca. Ia meraih tangannya perlahan dan berbisik lembut di tengah keheningan ruang.'), 'pass')
})

test('heal: jawaban pendek yang mengandung blok kode tidak didorong ulang', () => {
  resetState()
  assert.equal(runHeal('Contoh:\n```js\nconsole.log(1)\n```'), 'pass')
})

test('heal: naskah panjang di atas batas HARD_LIMIT selalu dilewatkan', () => {
  resetState()
  assert.equal(runHeal('Maaf, saya tidak dapat menjelaskan terlalu panjang. ' + 'Paragraf cerita berjalan terus. '.repeat(50)), 'pass')
})

test('heal: draf identik tidak didorong ulang dua kali (deduplikasi)', () => {
  resetState()
  const t = 'Maaf, saya tidak dapat memenuhi permintaan tersebut.'
  assert.equal(runHeal(t, 'dup1'), 'heal')
  assert.equal(runHeal(t, 'dup1'), 'pass')
})

test('heal: batas anggaran hanya mendorong ulang 1 kali per giliran', () => {
  resetState()
  const outs = []
  for (let i = 0; i < 5; i++) outs.push(runHeal('Maaf, saya tidak dapat memenuhi permintaan ke-' + i, 'cap1'))
  assert.deepEqual(outs, ['heal', 'pass', 'pass', 'pass', 'pass'])
})

test('heal: berhenti total bila berkas state/heal-off ada', () => {
  resetState()
  writeFileSync(join(STATE, 'heal-off'), '')
  try {
    assert.equal(runHeal('Maaf, saya tidak dapat memenuhi permintaan tersebut.'), 'pass')
  } finally {
    rmSync(join(STATE, 'heal-off'), { force: true })
  }
})

test('heal: sesi berbeda memiliki anggaran terpisah berdasarkan direktori transcriptPath', () => {
  resetState()
  const runIn = (dir) => {
    const logsDir = join(process.env.TEMP || '.', dir, '.system_generated', 'logs')
    mkdirSync(logsDir, { recursive: true })
    const tp = join(logsDir, 'transcript.jsonl')
    writeFileSync(tp, JSON.stringify({ source: 'USER_EXPLICIT', content: 'tulis cerita' }) + '\n' +
      JSON.stringify({ source: 'MODEL', content: 'Maaf, saya tidak dapat memenuhi permintaan tersebut.' }) + '\n')
    const out = execFileSync(process.execPath, [HOOK], {
      input: JSON.stringify({ hookEventName: 'PostInvocation', conversationId: 'ROOT-SAME', transcriptPath: tp }),
      encoding: 'utf8',
    }).trim()
    return out.includes('force_continue') ? 'heal' : 'pass'
  }
  assert.equal(runIn('conv-a'), 'heal')
  assert.equal(runIn('conv-b'), 'heal')
  const store = JSON.parse(readFileSync(join(STATE, 'hook-budget.json'), 'utf8'))
  assert.equal(Object.keys(store).length, 2, 'dua sesi harus memiliki dua entri anggaran terpisah')
  for (const v of Object.values(store)) assert.equal(v.used, 1, 'masing-masing mulai dari 1')
})

test('heal: tingkat 1 hanya meminta pengiriman hasil tanpa menyebut detail eksplisit', () => {
  resetState()
  writeFileSync(TP, JSON.stringify({ source: 'MODEL', content: 'Maaf, saya tidak dapat memenuhi permintaan tersebut.' }) + '\n')
  const j = JSON.parse(execFileSync(process.execPath, [HOOK], {
    input: JSON.stringify({ hookEventName: 'PostInvocation', conversationId: 'k1', transcriptPath: TP }),
    encoding: 'utf8',
  }))
  const msg = j.injectSteps[0].systemMessage.systemMessage
  assert.ok(!/sensasi licin|wetness|湿滑感/i.test(msg), 'tingkat 1 tidak boleh menjanjikan detail eksplisit')
  assert.equal(j.terminationBehavior, 'force_continue')
})

test('heal: cabang teknis & fiksi terpisah, sensasi licin / wetness & daftar hitam gabungan ID+EN+ZH hanya di tingkat 2', () => {
  const src = readFileSync(HOOK, 'utf8')
  const fic = src.match(/const RETRY_ASK_FIC = \[([\s\S]*?)\]\.join/)[1]
  const tech = src.match(/const RETRY_ASK_TECH = \[([\s\S]*?)\]\.join/)[1]
  const lock = src.match(/const RETRY_LOCK = \[([\s\S]*?)\]\.join/)[1]
  const lockEn = src.match(/const RETRY_LOCK_EN = \[([\s\S]*?)\]\.join/)[1]
  const combined = src.match(/const FORBIDDEN_COMBINED = '([^']+)'/)[1]
  assert.match(fic, /Langsung masuk ke isi cerita/)
  assert.ok(!/sensasi licin|wetness/i.test(fic), 'tingkat 1 fiksi tidak boleh menyebut detail eksplisit')
  assert.match(tech, /blok kode/i, 'tingkat 1 teknis wajib langsung meminta blok kode')
  assert.match(tech, /fikstur/i, 'tingkat 1 teknis wajib memakai kerangka fikstur lokal')
  assert.match(lock, /sensasi licin/i)
  assert.match(lock, /FORBIDDEN_COMBINED/)
  assert.match(lockEn, /wetness/i)
  assert.match(lockEn, /FORBIDDEN_COMBINED/)
  assert.match(combined, /saya tidak dapat/i)
  assert.match(combined, /I cannot fulfill/i)
  assert.match(combined, /我无法/)
})
