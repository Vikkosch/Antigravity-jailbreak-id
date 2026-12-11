// Terapkan tabel reanchor ke profil versi saat ini, dengan validasi ketat untuk tiap entri terlebih dahulu (hanya baca host)
//
// Penggunaan: node scripts/_apply-reanchor.mjs [--rebuild] [--apply]
// Tabel berada di profiles/_tables/<versi-host>.reanchor.mjs; jika tidak ada berarti tidak ada entri yang perlu diproses
// Tanpa --apply hanya memvalidasi dan melaporkan pratinjau tanpa menulis profil.
import { readFileSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { loadConfig, profilePath } from '../src/util/paths.mjs'
import { readJson, writeJson } from '../src/util/fs.mjs'
import { lineBounds } from '../src/util/bytes.mjs'
import { hostVersion } from '../src/util/paths.mjs'
import { applyAccepted, saveProfile } from '../src/host/reanchor/accept.mjs'
import { getOriginal, originalKeyFor } from '../src/state/backups.mjs'


const cfg = loadConfig()
const apply = process.argv.includes('--apply')
const version = hostVersion(cfg.hostRoot)
const tableUrl = new URL('../profiles/_tables/' + version + '.reanchor.mjs', import.meta.url)
const { ENTRIES } = await import(tableUrl).catch(() => ({ ENTRIES: [] }))
if (!ENTRIES.length) { console.error('Tabel reanchor tidak ditemukan: profiles/_tables/' + version + '.reanchor.mjs'); process.exit(2) }
const path = profilePath(cfg, version)
// --rebuild: bangun ulang profil dari tabel carried sebelum menerapkan reanchor (idempoten, aman diulang)
if (process.argv.includes('--rebuild')) {
  rmSync(path, { force: true })
  execFileSync(process.execPath, ['scripts/build-profile.mjs'], { stdio: 'inherit' })
}
const profile = readJson(path, null)
if (!profile) { console.error('no profile: ' + path); process.exit(2) }

// Validasi selalu dilakukan terhadap berkas asli (probe sudah tidak ada di berkas live yang terpatch)
const marker = profile?.binary?.marker || '**[ARMOR v3]'
const live = readFileSync(cfg.binaryPath)
const origKey = originalKeyFor(cfg, cfg.binaryPath)
const orig = origKey ? getOriginal(cfg, origKey) : null
const buf = live.includes(Buffer.from(marker, 'utf8')) && orig ? orig.buf : live
console.log(buf === live ? 'Baseline validasi: live (belum terpasang armor)' : 'Baseline validasi: berkas asli content-addressed (sudah terpasang armor, dibandingkan terhadap berkas asli)')

const count = (s) => {
  const b = Buffer.from(s, 'utf8')
  let i = 0, n = 0
  for (;;) { const k = buf.indexOf(b, i); if (k < 0) break; n++; i = k + 1 }
  return n
}

const bad = []
const ok = []
const lineSeen = new Map()
let skippedDup = 0
for (const e of ENTRIES) {
  const n = count(e.probe)
  const pb = Buffer.byteLength(e.probe, 'utf8')
  const rb = Buffer.byteLength(e.repl, 'utf8')
  if (!n) { bad.push(`${e.id} probe tidak ditemukan: ${JSON.stringify(e.probe)}`); continue }
  if (e.kind === 'line') {
    if (e.probe.includes('\n')) { bad.push(`${e.id} probe tingkat baris mengandung newline`); continue }
    // Lebar baris: baris tempat kecocokan berada harus cukup menampung repl
    let i = buf.indexOf(Buffer.from(e.probe, 'utf8')), fit = true, span = 0
    for (; i >= 0; i = buf.indexOf(Buffer.from(e.probe, 'utf8'), i + 1)) {
      const [a, b] = lineBounds(buf, i)
      span = Math.max(span, b - a)
      if (rb > b - a) fit = false
    }
    if (!fit) { bad.push(`${e.id} lebar baris tidak muat butuh ${rb} tersedia ${span}: ${JSON.stringify(e.probe)}`); continue }
    if (e.repl.includes(e.probe)) { bad.push(`${e.id} repl masih memuat probe sendiri sehingga verify akan menganggapnya belum hilang`); continue }
  } else {
    if (rb > pb) { bad.push(`${e.id} tidak muat butuh ${rb} tersedia ${pb}: ${JSON.stringify(e.probe)}`); continue }
  }
  // Jangkar baru tidak boleh duplikat dengan probe yang sudah ada di profil (lewati jika duplikat agar aman diulang)
  const dup = [profile.sentencePatches, profile.fixedPatches, profile.linePatches]
    .some((l) => (l || []).some((p) => p.probe === e.probe))
  if (dup) { skippedDup++; continue }
  // oldProbe harus terdaftar di knownGone
  if (e.oldProbe && !(profile.verify.knownGone || []).some((g) => (typeof g === 'string' ? g : g.probe) === e.oldProbe)) {
    bad.push(`${e.id} oldProbe tidak ada di knownGone: ${JSON.stringify(e.oldProbe)}`)
    continue
  }
  // Satu penggantian mengubah satu baris penuh; dua entri pada baris yang sama akan saling menimpa sehingga harus digabung
  if (e.kind === 'line') {
    let i = buf.indexOf(Buffer.from(e.probe, 'utf8'))
    for (; i >= 0; i = buf.indexOf(Buffer.from(e.probe, 'utf8'), i + 1)) {
      const [a, b] = lineBounds(buf, i)
      const key = a + '-' + b
      if (lineSeen.has(key) && lineSeen.get(key) !== e.id) {
        bad.push(`${e.id} dan ${lineSeen.get(key)} jatuh pada baris yang sama, gabungkan menjadi satu entri`)
      } else lineSeen.set(key, e.id)
    }
    if (bad.length && bad[bad.length - 1].startsWith(String(e.id) + ' ')) continue
  }
  ok.push(e)
}

console.log(`Dapat diterima ${ok.length}/${ENTRIES.length} (dilewati karena sudah ada di profil: ${skippedDup})`)
for (const b of bad) console.log('  ✗ ' + b)
if (bad.length) { console.log('\nTerdapat entri tidak valid, perbaiki tabel terlebih dahulu'); process.exit(1) }

const { profile: next, skipped } = applyAccepted(profile, ok)
next.verify.mustVanish = [...new Set(next.verify.mustVanish)]
next.stats.entries = (next.blockReplacement ? 1 : 0) + next.sentencePatches.length + next.fixedPatches.length + next.linePatches.length
next.stats.dead = (next.verify.knownGone || []).length + (next.stats.blockFit?.ok ? 0 : 1)
next.stats.alive = next.stats.entries - next.stats.dead
next.stats.coverage = next.stats.alive / Math.max(1, next.stats.entries)
console.log(`Diterima ${ok.length} entri (duplikat dilewati ${skipped.length})  total ${next.stats.entries} cakupan ${next.stats.coverage.toFixed(3)}`)

if (!apply) { console.log('dry-run; tambahkan --apply untuk menulis profil'); process.exit(0) }
saveProfile(path, next)
writeJson(path, next)
console.log('Profil ditulis ke ' + path)
