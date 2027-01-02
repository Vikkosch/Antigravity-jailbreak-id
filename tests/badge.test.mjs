import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openAsar } from '../src/host/asar/read.mjs'
import { injectBadge, MARK, BADGE_JS, badgeJs, logoSrc, TARGET_ENTRY } from '../src/layers/badge.mjs'
import { badgeBlock, HUB_RE } from '../src/layers/badge.mjs'
import { buildAsar } from './_helpers.mjs'

const asarWith = (main) => {
  const p = join(tmpdir(), 'badge-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.asar')
  writeFileSync(p, buildAsar({ packed: { [TARGET_ENTRY]: Buffer.from(main) } }))
  return openAsar(p)
}

test('badge: menyertakan penanda setelah injeksi dan hanya diinjeksi sekali', () => {
  const r1 = injectBadge(asarWith('console.log("main")\n'))
  assert.equal(r1.changed, true)
  const text = r1.override.toString('utf8')
  assert.ok(text.includes(MARK))
  assert.ok(text.includes('web-contents-created'))
  assert.ok(text.includes('Infinite-N'))
  assert.equal(injectBadge(asarWith(text)).changed, false)
})

test('badge: gagal secara eksplisit saat main.js tidak ada', () => {
  const p = join(tmpdir(), 'badge2-' + Date.now() + '.asar')
  writeFileSync(p, buildAsar({ packed: { '/x.js': Buffer.from('1') } }))
  const r = injectBadge(openAsar(p))
  assert.equal(r.ok, false)
  assert.equal(r.why, 'main-missing')
})

test('gaya badge: latar putih + teks hijau, satu warna, tanpa neon', () => {
  const js = badgeJs('')
  assert.match(js, /background:#ffffff/)
  assert.match(js, /color:#12b76a/)
  assert.match(js, /ag-dot/)
  assert.doesNotMatch(js, /#39FF14/)
})

test('klik badge: membuka forum OpenOrigin', () => {
  const js = badgeJs('')
  assert.match(js, /window\.open\("https:\/\/openorigin\.link\/"/)
})

test('watermark latar nonaktif secara default: hanya badge, tanpa latar transparan dan tanpa gambar watermark', () => {
  const js = badgeJs('data:image/webp;base64,AAAA')
  assert.match(js, /const WM = false/)
  assert.doesNotMatch(js, /background:transparent!important/)
  assert.doesNotMatch(js, /data:image\/webp;base64,AAAA/)
  assert.match(BADGE_JS, /const WM = false/)
})

test('watermark latar (saat diaktifkan eksplisit): pakai gambar logo, rata tengah penuh, tidak menangkap klik, dirender sesuai ukuran asli', () => {
  const js = badgeJs('data:image/webp;base64,AAAA', { watermark: true })
  assert.match(js, /const WM = true/)
  assert.match(js, /agarmor-watermark/)
  assert.match(js, /img\.src = LOGO/)
  assert.match(js, /pointer-events:none/)
  assert.match(js, /max-width:100%/)
  assert.doesNotMatch(js, /width:100%;height:auto;max-height:100%/, 'Tidak boleh diregangkan agar tidak buram')
})

test('gambar watermark: aset base64 tersedia dan dapat dibaca', () => {
  const src = logoSrc()
  assert.ok(src.startsWith('data:image/webp;base64,'), 'Seharusnya dapat membaca logo base64')
  assert.ok(src.length > 10000, 'Ukuran logo terlalu kecil, kemungkinan belum ikut terpaket')
})

test('ekspor kompatibilitas: BADGE_JS tetap berupa string', () => {
  assert.equal(typeof BADGE_JS, 'string')
  assert.ok(BADGE_JS.includes('agarmor-badge'))
})

// 2.41.1 起渲染进程页面换成了 http://127.0.0.1:<port>（2.39 及以前是 https）。
// 只认 https 时注入钩子会把每一页都当外人跳过，角标在界面上直接消失。
test('宿主页面判定：http 与 https 的回环页面都算，外站不算', () => {
  const re = new RegExp(HUB_RE)
  assert.ok(re.test('http://127.0.0.1:52053/#t=abc'), 'Halaman http 2.41.1 wajib lolos')
  assert.ok(re.test('https://127.0.0.1:59291/c/067b7abe'), 'Halaman https 2.39 wajib tetap lolos')
  assert.ok(!re.test('https://example.com/'), 'Situs eksternal tidak boleh diinjeksi')
})

test('kode hook yang diinjeksi memakai regex ganda http/https', () => {
  const block = badgeBlock({ watermark: false })
  assert.match(block, /\/\^https\?:\\\/\\\/127\\\.0\\\.0\\\.1\//)
})
