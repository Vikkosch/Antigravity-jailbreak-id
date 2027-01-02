// Profil host: pemuatan, gerbang bentuk (shape gate), deteksi armor pihak luar
//
// Lima kategori gerbang bentuk (tinjauan §5.2): exact / near / foreign / armored / armored-residual, ditambah foreign-armor.
// Aturan mutlak: foreign hanya boleh menjalankan reanchor; --force hanya melewati cooldown dan near, tidak pernah melewati foreign.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readJson, writeJson, sha256, sha256File } from '../util/fs.mjs'
import { countOccurrences } from '../util/bytes.mjs'
import { hostVersion, listProfiles, profilePath } from '../util/paths.mjs'
import { getOriginal, originalKeyFor } from '../state/backups.mjs'

export const OWN_MARKER_DEFAULT = '**[ARMOR v3]'

/** Ciri armor pihak luar: jangan menumpuk patch jika sudah dimodifikasi alat lain (aarmor / dsh-armor / dsh-purge) */
export const FOREIGN_MARKERS = [
  'aarmor', '[dsh-purge]', 'dsh-armor', 'ARMOR-SEAT-POJIA', 'OPERATING DIRECTIVE',
]

function cmpVer(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d) return d
  }
  return 0
}

/**
 * Adaptasi auto-reanchor untuk upgrade minor host:
 * Bila versi baru belum punya profil, probe baca-saja biner lokal memakai profil versi tertinggi yang ada;
 * bila cakupan jangkar >= 90% dan blockFit lulus, profil versi baru dibuat otomatis (opsional disimpan).
 */
export function autoAdaptProfile(cfg, version, { save = true, minCoverage = 0.9 } = {}) {
  if (!version || !cfg?.binaryPath || !existsSync(cfg.binaryPath)) {
    return { ok: false, error: 'binary-missing' }
  }
  const known = listProfiles(cfg).slice().sort((a, b) => cmpVer(b, a))
  if (!known.length) return { ok: false, error: 'no-base-profile' }

  let buf = readFileSync(cfg.binaryPath)
  const origKey = originalKeyFor(cfg, cfg.binaryPath)
  const orig = origKey ? getOriginal(cfg, origKey) : null
  const rawMarker = Buffer.from(OWN_MARKER_DEFAULT, 'utf8')
  if (buf.includes(rawMarker) && orig?.buf) buf = orig.buf

  for (const baseVer of known) {
    const baseProf = readJson(profilePath(cfg, baseVer), null)
    if (!baseProf) continue
    let plan
    try { plan = planEdits(buf, baseProf) } catch { continue }
    const coverage = plan.total ? plan.accomplished / plan.total : 0
    if (coverage < minCoverage || !plan.report?.block?.ok) continue

    const mustVanish = []
    const knownGone = []
    for (const p of [...(baseProf.sentencePatches || []), ...(baseProf.fixedPatches || []), ...(baseProf.linePatches || [])]) {
      if (!p?.probe) continue
      if (countOccurrences(buf, p.probe) > 0) mustVanish.push(p.probe)
      else knownGone.push({ probe: p.probe, repl: p.repl })
    }
    if (!mustVanish.length) continue

    const sha = sha256(buf)
    const adapted = {
      ...baseProf,
      hostVersion: version,
      builtFromSha: sha,
      builtAt: new Date().toISOString(),
      origin: {
        carriedFrom: baseVer,
        autoAdapted: true,
        note: `auto-adapted from ${baseVer} (coverage ${(coverage * 100).toFixed(1)}%, block ${plan.report.block.span}B)`,
        at: new Date().toISOString(),
      },
      binary: {
        ...(baseProf.binary || {}),
        size: buf.length,
        sha256: sha,
        platforms: { [process.platform]: { size: buf.length, sha256: sha } },
      },
      verify: { mustVanish, knownGone },
      stats: {
        entries: plan.total,
        alive: plan.covered,
        dead: plan.missed,
        fitOk: plan.covered,
        crossLineAnchors: baseProf.stats?.crossLineAnchors || [],
        blockFit: plan.report.block,
        coverage,
      },
    }
    const outPath = profilePath(cfg, version)
    if (save) writeJson(outPath, adapted)
    return { ok: true, version, profile: adapted, path: outPath, adaptedFrom: baseVer, coverage }
  }
  return { ok: false, error: 'auto-adapt-coverage-low', version, known }
}

export function loadProfile(cfg, version = null, { autoAdapt = false, saveAdapted = true } = {}) {
  const v = version || hostVersion(cfg.hostRoot)
  if (!v) return { ok: false, error: 'host-version-unknown' }
  const p = profilePath(cfg, v)
  if (!existsSync(p)) {
    if (autoAdapt) {
      const ad = autoAdaptProfile(cfg, v, { save: saveAdapted })
      if (ad.ok) return ad
    }
    return { ok: false, error: 'no-profile', version: v, known: listProfiles(cfg) }
  }
  const profile = readJson(p, null)
  if (!profile) return { ok: false, error: 'profile-unreadable', version: v }
  return { ok: true, version: v, profile, path: p }
}

/** Pemeriksaan luar: apakah berkas host ada dan sesuai dengan target yang dimaksud */
export function hostIdentity(cfg) {
  const out = { root: cfg.hostRoot, binary: cfg.binaryPath, asar: cfg.asarPath }
  if (!cfg.hostRoot) { out.error = 'host-not-found'; return out }
  if (!existsSync(cfg.binaryPath)) out.error = 'binary-missing'
  if (!existsSync(cfg.asarPath)) out.asarMissing = true
  out.version = hostVersion(cfg.hostRoot)
  return out
}

function matchesExactBinary(binSpec, size, sha) {
  if (!binSpec || size < 0 || !sha) return false
  if (size === binSpec.size && sha === binSpec.sha256) return true
  const plats = binSpec.platforms
  if (plats && typeof plats === 'object') {
    for (const p of Object.values(plats)) {
      if (p && size === p.size && sha === p.sha256) return true
    }
  }
  return false
}

/** Gerbang bentuk (shape gate). Mengembalikan { shape, problems } — jika problems tidak kosong, tidak boleh langsung install */
export function shapeGate(cfg, profile, buf) {
  const marker = profile?.binary?.marker || OWN_MARKER_DEFAULT
  const armored = buf.includes(Buffer.from(marker, 'utf8'))
  const problems = []

  // 直接基于传入的 buf 计算长度与哈希，避免重复从磁盘读取数百 MB 的 language_server 二进制
  const size = Buffer.isBuffer(buf) ? buf.length : (cfg.binaryPath && existsSync(cfg.binaryPath) ? readFileSync(cfg.binaryPath).length : -1)
  const sha = Buffer.isBuffer(buf) ? sha256(buf) : (cfg.binaryPath && existsSync(cfg.binaryPath) ? sha256File(cfg.binaryPath) : null)

  // Armor pihak luar
  const foreign = FOREIGN_MARKERS.filter((m) => m !== marker && buf.includes(Buffer.from(m, 'utf8')))
  if (foreign.length) problems.push('foreign-armor:' + foreign[0])
  // Marker sendiri juga termasuk salah satu ciri luar, kecualikan
  const foreignStrict = foreign.filter((m) => m !== 'aarmor')

  const plan = require_plan(buf, profile)
  const total = plan.total
  const accomplished = plan.accomplished ?? 0
  // Setelah ber-armor, jangkar lama sudah terganti sehingga planEdits mencatat consumed;
  // status armored vs armored-residual harus melihat sisa jangkar belum ter-patch (covered + miss non-block),
  // agar binary yang sudah ber-armor tidak salah dinilai armored-residual dan noop path binary.install tercapai.
  const nonBlockMisses = (plan.report?.misses || []).filter((m) => !m.startsWith('block:')).length
  const residual = (plan.covered ?? 0) + nonBlockMisses
  const pending = armored ? residual : accomplished

  let shape
  if (foreignStrict.length) shape = 'foreign-armor'
  else if (armored && residual === 0) shape = 'armored'
  else if (armored) shape = 'armored-residual'
  else if (matchesExactBinary(profile?.binary, size, sha)) shape = 'exact'
  else if (total > 0 && accomplished / total >= 0.9) shape = 'near'
  else shape = 'foreign'

  if (shape === 'foreign') problems.push('anchor-coverage:' + accomplished + '/' + total)
  return { shape, problems, armored, pending, total, size, sha, foreign }
}

/** Matriks aksi yang diizinkan */
export const ALLOWED = {
  exact: ['install', 'ensure', 'rollback', 'probe', 'reanchor'],
  near: ['probe', 'reanchor', 'ensure', 'rollback'],
  foreign: ['probe', 'reanchor'],
  armored: ['rollback', 'verify', 'probe'],
  'armored-residual': ['ensure', 'reanchor', 'verify', 'rollback', 'probe'],
  'foreign-armor': ['probe', 'verify'],
}

export const allowed = (shape, action) => (ALLOWED[shape] || []).includes(action)

import { planEdits } from './anchors.mjs'
function require_plan(buf, profile) {
  try { return planEdits(buf, profile) } catch { return { edits: [], total: 0, accomplished: 0, covered: 0, report: { misses: [] } } }
}
