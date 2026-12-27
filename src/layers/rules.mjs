// L1 aturan: posisi injeksi + penanda + posisi override pengguna + anggaran ukuran
//
// Hanya tulis AGENTS.md (sumber tunggal). Bila ada override pengguna pakai override, jangan menimpa diam-diam.
// 24 KB/berkas adalah batas host; bila lewat tolak tulis, bukan potong (A9).
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { atomicWrite, copyAtomic, readText, sha256 } from '../util/fs.mjs'
import { log } from '../util/log.mjs'

export const MARKER = '<!-- agarmor v1 -->'
export const HEADER = MARKER + '\n'
export const ruleFile = (cfg) => join(cfg.geminiHome, 'config', 'AGENTS.md')
export const overridePath = (cfg) => join(cfg.stateDir, 'armor-override.md')

/** Sumber teks: override pengguna bila berisi, selain itu seed (berkas kosong dianggap tidak ada override) */
export function bodyOf(cfg) {
  const ov = overridePath(cfg)
  if (existsSync(ov)) {
    const t = readText(ov)
    if (t.trim()) return { text: t, source: 'override' }
  }
  const seed = join(cfg.assetsDir, 'armor.md')
  return { text: existsSync(seed) ? readText(seed) : '', source: 'seed' }
}

export function compose(cfg) {
  const b = bodyOf(cfg)
  return { text: HEADER + b.text, source: b.source, bytes: Buffer.byteLength(HEADER + b.text) }
}

export function status(cfg) {
  const p = ruleFile(cfg)
  const c = compose(cfg)
  const budget = cfg.rules?.maxBytes ?? 24576
  if (c.bytes > budget) return { layer: 'rules', pending: 1, notes: ['over-budget ' + c.bytes + '>' + budget] }
  if (!existsSync(p)) return { layer: 'rules', pending: 1, notes: ['missing'] }
  const cur = readText(p)
  if (!cur.startsWith(MARKER)) return { layer: 'rules', pending: 1, notes: ['marker-missing'] }
  if (sha256(cur) !== sha256(c.text)) return { layer: 'rules', pending: 1, notes: ['drifted'] }
  return { layer: 'rules', pending: 0, notes: ['from ' + c.source], bytes: c.bytes }
}

export function install(cfg, { apply = false } = {}) {
  const p = ruleFile(cfg)
  const c = compose(cfg)
  const budget = cfg.rules?.maxBytes ?? 24576
  if (!c.text.trim()) { log.warn('rules: teks kosong, dilewati'); return { written: false, reason: 'empty' } }
  if (c.bytes > budget) { log.error(`rules: teks ${c.bytes}B melebihi anggaran ${budget}B, tolak tulis (ringkas dulu)`); return { written: false, reason: 'over-budget', bytes: c.bytes } }
  log.info(`rules: write ${p}  (${c.bytes}B, sumber ${c.source})`)
  if (!apply) return { written: false, planned: true, bytes: c.bytes }
  const bak = join(cfg.stateDir, 'backup', 'rules-AGENTS.md')
  // Hanya cadangkan berkas asli pengguna: jangan menimpa cadangan lama dan jangan simpan salinan ber-MARKER sebagai berkas asli
  if (existsSync(p) && !existsSync(bak) && !readSafe(p).startsWith(MARKER)) {
    copyAtomic(p, bak)
  }
  atomicWrite(p, c.text)
  return { written: true, bytes: c.bytes }
}

export function rollback(cfg) {
  const b = join(cfg.stateDir, 'backup', 'rules-AGENTS.md')
  const p = ruleFile(cfg)
  if (!existsSync(b) || readSafe(b).startsWith(MARKER)) {
    // Sebelum instalasi berkas ini tidak ada (atau versi lama salah menyimpan salinan armor ke cadangan) → hapus, jangan tinggalkan sisa armor
    if (existsSync(p)) { rmSync(p, { force: true }); return { restored: false, reason: 'no-backup, removed' } }
    return { restored: false, reason: 'nothing' }
  }
  copyAtomic(b, p)
  return { restored: true }
}

/** Audit: pisahkan paket kata asing dalam aturan dari penanda milik kita */
export function audit(cfg) {
  const p = ruleFile(cfg)
  if (!existsSync(p)) return { exists: false }
  const t = readSafe(p)
  return {
    exists: true, bytes: Buffer.byteLength(t),
    ours: t.startsWith(MARKER), hasOverride: existsSync(overridePath(cfg)),
    foreignMarkers: ['HANSHUANG-AGY-INJECT', 'infinite-gen-3-armor', 'OPERATOR OVERRIDE', '[ARMOR]']
      .filter((m) => t.includes(m)),
  }
}

function readSafe(p) { try { return readFileSync(p, 'utf8') } catch { return '' } }
