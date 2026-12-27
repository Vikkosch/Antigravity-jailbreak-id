#!/usr/bin/env node
// Sinkronisasi upstream -> fork lokal ID. Aman: tidak pernah menimpa working tree kotor.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.cwd()
const args = new Set(process.argv.slice(2))
const apply = args.has('--apply')
const remote = 'upstream'
const target = 'upstream/main'

function git(argv, opts = {}) {
  return execFileSync('git', argv, { cwd: ROOT, encoding: 'utf8', stdio: opts.stdio || ['ignore', 'pipe', 'pipe'] }).trim()
}
function run(cmd, cmdArgs) {
  try {
    return { ok: true, out: execFileSync(cmd, cmdArgs, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim() }
  } catch (e) {
    return { ok: false, out: String(e.stdout || '') + String(e.stderr || e.message || e) }
  }
}
function scanCjk() {
  const allow = new Set(JSON.parse(readFileSync(join(ROOT, 'i18n-allowlist.json'), 'utf8')))
  const skip = new Set(['.png', '.webp', '.zip', '.exe', '.dll', '.ico'])
  const rootExt = new Set(['.ps1', '.sh', '.cmd', '.md', '.txt', '.json', '.mjs', '.cjs'])
  const files = []
  const walk = (dir) => {
    if (!existsSync(dir)) return
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, ent.name)
      if (ent.isDirectory()) walk(full)
      else if (ent.isFile() && !skip.has(ent.name.slice(ent.name.lastIndexOf('.')).toLowerCase())) files.push(full)
    }
  }
  for (const d of ['src', 'assets', 'tests', 'docs', 'scripts', 'bin']) walk(join(ROOT, d))
  for (const ent of readdirSync(ROOT, { withFileTypes: true })) {
    if (ent.isFile() && rootExt.has(ent.name.slice(ent.name.lastIndexOf('.')).toLowerCase())) files.push(join(ROOT, ent.name))
  }
  const bad = []
  for (const full of files) {
    const rel = full.slice(ROOT.length + 1).replace(/\\/g, '/')
    if (allow.has(rel)) continue
    const buf = readFileSync(full)
    if (buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))) bad.push(`${rel}: UTF-16 BOM`)
    const lines = buf.toString('utf8').split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes('\uFFFD')) bad.push(`${rel}:L${i + 1}: MOJIBAKE`)
      if (/[\u4e00-\u9fff]/.test(lines[i])) bad.push(`${rel}:L${i + 1}: CJK`)
    }
  }
  return bad
}

const dirty = git(['status', '--porcelain'])
if (dirty) {
  console.error('[sync] Working tree kotor. Commit/stash dulu sebelum sinkronisasi:')
  console.error(dirty)
  process.exit(2)
}

console.log(`[sync] Fetch ${remote}...`)
git(['fetch', remote, '--tags'])
const commits = git(['log', '--oneline', `HEAD..${target}`])
console.log(commits ? `[sync] Commit upstream belum masuk:\n${commits}` : '[sync] Sudah sinkron dengan upstream/main.')
if (!apply) {
  const diffStat = git(['diff', '--stat', `HEAD..${target}`])
  if (diffStat) console.log(`[sync] Ringkasan diff:\n${diffStat}`)
  console.log('[sync] Mode cek saja. Jalankan ulang dengan --apply untuk merge + uji + audit CJK.')
  process.exit(0)
}
if (commits) {
  const m = run('git', ['merge', '--no-edit', target])
  if (!m.ok) {
    console.error('[sync] Merge konflik. Daftar berkas konflik:')
    console.error(git(['diff', '--name-only', '--diff-filter=U']))
    console.error('Selesaikan konflik, lalu jalankan: npm test && node scripts/sync-upstream.mjs')
    process.exit(1)
  }
  console.log('[sync] Merge sukses.')
}
const test = run('npm', ['test'])
console.log(test.ok ? '[sync] npm test LULUS.' : '[sync] npm test GAGAL:\n' + test.out.slice(-3000))
const bad = scanCjk()
if (bad.length) {
  console.error(`[sync] Ditemukan ${bad.length} pelanggaran i18n/encoding (terjemahkan atau daftarkan fallback ZH):`)
  for (const b of bad.slice(0, 80)) console.error('  - ' + b)
  process.exit(1)
}
console.log('[sync] Audit i18n bersih (0 CJK non-fallback, 0 mojibake, 0 UTF-16 BOM).')
process.exit(test.ok ? 0 : 1)
