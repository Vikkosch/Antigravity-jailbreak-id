// Uji regresi v3.5.4+ pengalaman instalasi, badge CDP, snapshot updater lintas direktori, dan penulisan stempel
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { probeCdp, run as runBadge } from '../src/cli/badge.mjs'
import { injectBadge, badgeMatchesWatermark, TARGET_ENTRY } from '../src/layers/badge.mjs'
import { status as ideStatus } from '../src/layers/ide.mjs'
import { openAsar } from '../src/host/asar/read.mjs'
import { status as updateStatus, freeze, unfreeze, FROZEN_URL, ymlPath } from '../src/layers/update.mjs'
import { run as runRollback } from '../src/cli/rollback.mjs'
import { run as runInstall } from '../src/cli/install.mjs'
import { readStamp } from '../src/state/stamp.mjs'
import { EXIT } from '../src/util/args.mjs'
import { buildAsar } from './_helpers.mjs'

const ORIG_YML = 'provider: generic\nurl: https://example.invalid/manifest/\nupdaterCacheDirName: antigravity-updater\n'

function makeAsarFile(dir, { localPort = 50100, mainJs = 'console.log(1)\n' } = {}) {
  const host = join(dir, 'host')
  mkdirSync(join(host, 'resources'), { recursive: true })
  const asarPath = join(host, 'resources', 'app.asar')
  const buf = buildAsar({
    packed: {
      '/package.json': Buffer.from(JSON.stringify({ name: 'fixture', version: '2.42.0' })),
      '/dist/lsDefaults.js': Buffer.from(
        `exports.LS_API_SERVER_URL = 'http://127.0.0.1:${localPort}';\n` +
        `exports.LS_CLOUD_CODE_ENDPOINT = 'http://127.0.0.1:${localPort}';\n` +
        `function baseLsArgs() { return ['--api_server_url', exports.LS_API_SERVER_URL, '--cloud_code_endpoint', exports.LS_CLOUD_CODE_ENDPOINT] }\n`,
      ),
      [TARGET_ENTRY]: Buffer.from(mainJs),
    },
  })
  writeFileSync(asarPath, buf)
  return { host, asarPath }
}

test('install.ps1 / uninstall.ps1: mempertahankan UTF-8 BOM, pintasan nama ASCII murni dengan fallback HKCU Run', () => {
  for (const f of ['install.ps1', 'uninstall.ps1']) {
    const raw = readFileSync(f)
    assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf], `${f} wajib ber-UTF-8 BOM (syarat Windows PowerShell 5.1)`)
  }
  const inst = readFileSync('install.ps1', 'utf8')
  assert.match(inst, /agarmor-divert\.lnk/, 'pintasan baru wajib nama berkas ASCII murni agar CP_ACP Windows tidak mengubah karakter menjadi ilegal')
  assert.match(inst, /CurrentVersion\\Run/, 'bila pintasan Startup gagal harus ada fallback registri HKCU Run')
  const uninst = readFileSync('uninstall.ps1', 'utf8')
  assert.match(uninst, /agarmor-divert\.lnk/)
  assert.match(uninst, /AgArmorDivert/)
})

test('cli/badge: mematuhi cfg.badge.cdp, membedakan CDP asing Chrome, dan meloloskan cek statis', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agarmor-badge-cli-'))
  const srv = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify([
      { type: 'page', title: 'Tab Baru', url: 'chrome://newtab/', webSocketDebuggerUrl: 'ws://127.0.0.1:1/x' },
    ]))
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const foreignPort = srv.address().port
  try {
    // 1) probeCdp wajib membaca cfg.badge.cdp (tidak hardcode 9222)
    const cdp = await probeCdp({ badge: { cdp: foreignPort } })
    assert.equal(cdp.open, true)
    assert.equal(cdp.port, foreignPort)
    assert.equal(cdp.hostPages.length, 0)
    assert.equal(cdp.foreignPages.length, 1)

    // 2) asar terpasang + port dipakai Chrome → cek statis PASS (EXIT.OK), tidak salah lapor FAIL
    const init = makeAsarFile(dir)
    const injected = injectBadge(openAsar(init.asarPath), TARGET_ENTRY, { watermark: false })
    assert.equal(injected.changed, true)
    const badged = makeAsarFile(join(dir, 'badged'), { mainJs: injected.override.toString('utf8') })
    const rcPass = await runBadge({ asarPath: badged.asarPath, badge: { cdp: foreignPort } }, { flags: {}, opts: {}, rest: ['check'] })
    assert.equal(rcPass, EXIT.OK)

    // 3) asar belum terpasang + port tertutup/terpakai → tetap FAIL (EXIT.ACTION)
    const rcFail = await runBadge({ asarPath: init.asarPath, badge: { cdp: foreignPort } }, { flags: {}, opts: {}, rest: ['check'] })
    assert.equal(rcFail, EXIT.ACTION)
  } finally {
    await new Promise((r) => srv.close(r))
    rmSync(dir, { recursive: true, force: true })
  }
})

test('layers/badge & ide: saat watermark.enabled berubah, injectBadge dan ide.status mendeteksi drift', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agarmor-wm-toggle-'))
  try {
    const { host, asarPath } = makeAsarFile(dir)
    const rOff = injectBadge(openAsar(asarPath), TARGET_ENTRY, { watermark: false })
    assert.equal(rOff.changed, true)
    const offMain = rOff.override.toString('utf8')
    assert.equal(badgeMatchesWatermark(offMain, false), true)
    assert.equal(badgeMatchesWatermark(offMain, true), false)

    // Tulis main.js tanpa watermark ke asar, lalu ubah config watermark.enabled = true
    const { asarPath: asarOff } = makeAsarFile(join(dir, 'off'), { mainJs: offMain })
    writeFileSync(asarOff + '.armor-orig', readFileSync(asarOff))
    const cfgWantOn = {
      hostRoot: join(dir, 'off', 'host'),
      asarPath: asarOff,
      asarOrigPath: asarOff + '.armor-orig',
      divert: { port: 50100 },
      badge: { enabled: true },
      watermark: { enabled: true },
    }
    const st = ideStatus(cfgWantOn, null)
    assert.ok(st.notes.includes('watermark-drift'), 'saat sakelar watermark berubah ide.status wajib mendeteksi watermark-drift: ' + JSON.stringify(st.notes))
    assert.ok(st.pending > 0)

    const rOn = injectBadge(openAsar(asarOff), TARGET_ENTRY, { watermark: true })
    assert.equal(rOn.changed, true)
    assert.equal(badgeMatchesWatermark(rOn.override.toString('utf8'), true), true)
    assert.equal(injectBadge(openAsar(makeAsarFile(join(dir, 'on'), { mainJs: rOn.override.toString('utf8') }).asarPath), TARGET_ENTRY, { watermark: true }).changed, false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('layers/update & cli/rollback: lintas direktori kit memakai snapshot pabrik global dan mendukung rollback --layer=update', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agarmor-up-global-'))
  const prevBak = process.env.AGARMOR_BACKUP_DIR
  process.env.AGARMOR_BACKUP_DIR = join(dir, 'global-backups')
  try {
    const hostRoot = join(dir, 'host')
    mkdirSync(join(hostRoot, 'resources'), { recursive: true })
    writeFileSync(join(hostRoot, 'resources', 'app-update.yml'), ORIG_YML)

    // Kit A pembekuan pertama (tulis ke state lokal dan gudang global)
    const cfgA = { hostRoot, stateDir: join(dir, 'kit-a', 'state'), freeze: { enabled: true } }
    mkdirSync(cfgA.stateDir, { recursive: true })
    assert.equal(freeze(cfgA, { apply: true }).ok, true)

    // Kit B paket baru diekstrak ke direktori baru (stateDir kosong, host sama)
    const cfgB = { hostRoot, stateDir: join(dir, 'kit-b', 'state'), freeze: { enabled: true } }
    mkdirSync(cfgB.stateDir, { recursive: true })
    const stB = updateStatus(cfgB)
    assert.equal(stB.frozen, true)
    assert.equal(stB.hasPristine, true, 'paket di direktori baru wajib menemukan snapshot pabrik host dari gudang global pengguna')
    assert.equal(stB.pending, 0)
    assert.ok(!stB.notes.includes('missing-pristine'))

    // Jalankan rollback --layer=update dari Kit B wajib mencairkan bersih
    const rc = await runRollback(cfgB, { opts: { layer: 'update' } })
    assert.equal(rc, EXIT.OK)
    const after = readFileSync(ymlPath(cfgB), 'utf8')
    assert.ok(!after.includes(FROZEN_URL))
    assert.ok(after.includes('example.invalid'))
  } finally {
    if (prevBak === undefined) delete process.env.AGARMOR_BACKUP_DIR
    else process.env.AGARMOR_BACKUP_DIR = prevBak
    rmSync(dir, { recursive: true, force: true })
  }
})

test('layers/update: tanpa snapshot pabrik unfreeze tetap membuka kunci read-only', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agarmor-up-nopristine-'))
  const prevBak = process.env.AGARMOR_BACKUP_DIR
  process.env.AGARMOR_BACKUP_DIR = join(dir, 'global-backups')
  try {
    const hostRoot = join(dir, 'host')
    mkdirSync(join(hostRoot, 'resources'), { recursive: true })
    const yml = join(hostRoot, 'resources', 'app-update.yml')
    writeFileSync(yml, 'provider: generic\nurl: ' + FROZEN_URL + '\n')
    const cfg = { hostRoot, stateDir: join(dir, 'state'), freeze: { enabled: true } }
    mkdirSync(cfg.stateDir, { recursive: true })
    freeze(cfg, { apply: true }) // Kondisi beku tanpa snapshot tetapi pasang read-only
    const r = unfreeze(cfg, { apply: true })
    assert.equal(r.ok, false)
    assert.equal(r.reason, 'no-pristine')
    // Setelah read-only dibuka wajib dapat ditulis
    writeFileSync(yml, ORIG_YML)
    assert.ok(statSync(yml).size > 0)
  } finally {
    if (prevBak === undefined) delete process.env.AGARMOR_BACKUP_DIR
    else process.env.AGARMOR_BACKUP_DIR = prevBak
    rmSync(dir, { recursive: true, force: true })
  }
})

test('cli/install: setelah --lite --apply wajib menulis stempel applied ke disk', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agarmor-stamp-lite-'))
  try {
    const geminiHome = join(dir, 'gemini')
    const agentsRoot = join(dir, 'agents')
    const stateDir = join(dir, 'state')
    mkdirSync(join(geminiHome, 'config'), { recursive: true })
    mkdirSync(agentsRoot, { recursive: true })
    mkdirSync(stateDir, { recursive: true })
    const cfg = {
      hostRoot: null,
      geminiHome,
      agentsRoot,
      stateDir,
      assetsDir: join(process.cwd(), 'assets'),
      profileDir: join(process.cwd(), 'profiles', 'hosts'),
      rules: { maxBytes: 24576 },
    }
    const rc = await runInstall(cfg, { flags: { lite: true, apply: true }, opts: {} })
    assert.equal(rc, EXIT.OK)
    const stamp = readStamp(cfg)
    assert.ok(stamp && stamp.at, 'setelah install --apply sukses wajib menulis stempel applied.json')
    assert.ok(stamp.layers?.baseline && stamp.layers?.rules && stamp.layers?.hooks)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
