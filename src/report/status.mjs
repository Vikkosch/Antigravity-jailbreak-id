// Renderisasi laporan status / doctor / verify. Lampu merah hanya bertambah, di akhir dinilai keseluruhan.
import { existsSync, readFileSync } from 'node:fs'
import { loadProfile, hostIdentity, shapeGate } from '../host/profile.mjs'
import { openAsar } from '../host/asar/read.mjs'
import { locateDefaultsModule, constantsOf } from '../host/asar/rewrite.mjs'
import { readEntry } from '../host/asar/read.mjs'
import { readStamp } from '../state/stamp.mjs'
import { remainingMs } from '../state/settle.mjs'
import { scriptDrift, hasBom, hookLiveness } from '../layers/hooks.mjs'
import * as baseline from '../layers/baseline.mjs'
import * as rules from '../layers/rules.mjs'
import * as agent from '../layers/agent.mjs'
import * as cli from '../layers/cli.mjs'
import { status as updateStatus } from '../layers/update.mjs'
import { MARK as BADGE_MARK } from '../layers/badge.mjs'
import { processRunning } from '../probe/alive.mjs'
import { listening } from '../probe/alive.mjs'
import { detectByok, byokNote } from '../probe/byok.mjs'
import { resolveEgress, describeEgress } from '../layers/egress.mjs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { IS_MAC, IS_WIN } from '../util/platform.mjs'

export const RED_LABEL = {
  'host-not-found': 'Direktori instalasi Antigravity tidak ditemukan',
  'binary-missing': 'language_server.exe tidak ada',
  'no-profile': 'Profil untuk versi ini tidak tersedia (jalankan dulu host probe / reanchor)',
  'anchor-coverage': 'Cakupan anchor kurang (pergeseran versi)',
  'foreign-armor': 'Terdeteksi armor asing',
  hookBom: 'hooks.json memakai BOM (seluruh grup akan gagal diam-diam)',
  hookDrift: 'SHA salinan hook terpasang tidak cocok dengan kode sumber',
  hookParse: 'Gagal mem-parsing hooks.json',
  defaultsAmbiguous: 'Lokasi modul konstanta endpoint tidak tunggal',
  defaultsMissing: 'Modul konstanta endpoint tidak ditemukan',
  stampDrift: 'Stempel tidak cocok dengan kondisi saat ini',
  cooling: 'Masih dalam jendela pendinginan',
  appRunning: 'Antigravity sedang berjalan (penulisan exe/asar akan ditunda)',
  divertDown: 'Kombinasi fatal: asar mengarah ke lokal tetapi divert tidak aktif',
  portDrift: 'Kombinasi fatal: port pengalihan asar tidak cocok dengan konfigurasi divert.port (menyebabkan logout / model unavailable)',
  updateUnfrozen: 'Updater belum dibekukan (pembaruan akan menimpa armor)',
  updateNoPristine: 'Sudah dibekukan tetapi snapshot pabrik hilang (pembekuan tidak dapat dilepas)',
  hookDead: 'Hook tidak dapat berjalan (sejak 2.39 dilewati diam-diam, sama saja tidak ada)',
  baselinePending: 'Baseline L0 belum selaras',
  rulesPending: 'Aturan L1 belum selaras',
  cliPending: 'Lapisan agy CLI belum selaras',
}

export function collectStatus(cfg) {
  const reds = []
  const red = (code, detail = '') => reds.push({ code, detail })
  const info = hostIdentity(cfg)
  const out = { host: { root: cfg.hostRoot, version: info.version }, layers: {}, reds }

  if (!cfg.hostRoot) red('host-not-found')
  if (!existsSync(cfg.binaryPath || '')) red('binary-missing')

  const isZeroPatch = cfg?.routing?.mode === 'env'
  const prof = loadProfile(cfg, null, { autoAdapt: true, saveAdapted: false })
  out.profile = { version: prof.version || info.version, present: prof.ok, adaptedFrom: prof.adaptedFrom || null, error: prof.error }
  if (!prof.ok && !isZeroPatch) red('no-profile', prof.error)

  if (prof.ok && existsSync(cfg.binaryPath)) {
    const buf = readFileSync(cfg.binaryPath)
    const g = shapeGate(cfg, prof.profile, buf)
    out.layers.binary = {
      shape: g.shape,
      armored: g.armored,
      residual: g.pending,
      total: g.total,
      coverage: g.total ? g.pending / g.total : 0,
    }
    for (const p of g.problems) {
      const [code, detail] = p.split(':')
      red(code, detail || '')
    }
  }

  if (existsSync(cfg.asarPath || '')) {
    try {
      const asar = openAsar(cfg.asarPath)
      const spec = prof.ok ? prof.profile.asar?.defaultsModule : { mustContain: ['LS_CLOUD_CODE_ENDPOINT', '--cloud_code_endpoint'], maxCandidates: 2 }
      const loc = locateDefaultsModule(asar, spec)
      const text = loc.ok ? readEntry(asar, loc.path)?.toString('utf8') : null
      const consts = text ? constantsOf(text) : []
      const wantBase = `http://127.0.0.1:${cfg.divert?.port ?? 50100}`
      const localAnyPort = consts.length > 0 && consts.every((c) => c.includes('127.0.0.1:'))
      const localExact = consts.length > 0 && consts.every((c) => c.includes(wantBase))
      out.layers.ide = {
        unpacked: asar.unpacked.length,
        defaults: loc.ok ? loc.path : loc.why,
        local: localExact,
        portDrift: localAnyPort && !localExact,
        badged: (readEntry(asar, '/dist/main.js')?.toString('utf8') || '').includes(BADGE_MARK),
        origBackup: existsSync(cfg.asarOrigPath || ''),
      }
      if (!loc.ok) red(loc.why === 'defaults-module-ambiguous' ? 'defaultsAmbiguous' : 'defaultsMissing', String(loc.hits?.length ?? ''))
      if (localAnyPort && !localExact) red('portDrift', `asar=${consts.join('|')} != ${wantBase}`)
    } catch (e) { red('defaultsMissing', e.message) }
  }

  const hooksJson = join(cfg.geminiHome, 'config', 'hooks.json')
  const hooksRead = existsSync(hooksJson)
    ? (() => { try { return JSON.parse(readFileSync(hooksJson, 'utf8').replace(/^\uFEFF/, '')) } catch { return null } })()
    : null
  out.layers.hooks = {
    file: hooksJson, exists: existsSync(hooksJson), bom: hasBom(hooksJson),
    ours: hooksRead ? Object.keys(hooksRead).filter((k) => k.startsWith('armor-')).length : 0,
    drift: scriptDrift(cfg).filter((d) => d.drift).length,
  }
  if (out.layers.hooks.bom) red('hookBom')
  if (out.layers.hooks.drift) red('hookDrift', String(out.layers.hooks.drift))
  if (out.layers.hooks.exists && out.layers.hooks.ours) {
    try {
      const live = hookLiveness(cfg, { timeoutMs: 3000 }).filter((r) => !r.ok)
      out.layers.hooks.dead = live.length
      if (live.length) red('hookDead', live.map((r) => r.file).join(','))
    } catch { out.layers.hooks.dead = 0 }
  }

  const stamp = readStamp(cfg)
  out.layers.stamp = stamp && Object.keys(stamp.layers || {}).length ? { at: stamp.at, layers: Object.keys(stamp.layers) } : null
  if (!isZeroPatch && out.layers.stamp && prof.ok && out.layers.binary && !out.layers.binary.armored) red('stampDrift')

  const coat = remainingMs(cfg)
  if (coat > 0) red('cooling', Math.ceil(coat / 1000) + 's')

  // Kombinasi fatal: asar sudah mengarah ke lokal tetapi proxy tidak aktif — IDE akan melaporkan galat akun
  if ((out.layers.ide?.local || isZeroPatch) && !listening(cfg.divert?.port ?? 50100).listening) {
    red('divertDown', (isZeroPatch ? 'CLOUD_CODE_URL' : 'asar') + ' mengarah ke 127.0.0.1:' + (cfg.divert?.port ?? 50100) + ' tetapi proxy tidak aktif')
  }

  out.processes = { app: processRunning('Antigravity.exe').running, ls: processRunning('language_server.exe').running }
  if (out.processes.app && !isZeroPatch) red('appRunning')

  // Pemeriksaan baca-saja L0 / L1
  try { out.layers.baseline = baseline.status(cfg) } catch { out.layers.baseline = { pending: 0 } }
  try { out.layers.rules = rules.status(cfg) } catch { out.layers.rules = { pending: 0, notes: ['error'] } }
  try { out.layers.agent = agent.status(cfg) } catch { out.layers.agent = { pending: 0, notes: ['missing'] } }
  if (out.layers.baseline.pending) red('baselinePending', (out.layers.baseline.notes || []).join(','))
  if (out.layers.rules.pending) red('rulesPending', (out.layers.rules.notes || []).join(','))
  // Lapisan agy CLI L6 (dilewati dalam mode zero-patch)
  if (!isZeroPatch) {
    try { out.layers.cli = cli.status(cfg, {}) } catch (e) { out.layers.cli = { pending: 1, notes: ['error:' + e.message], targets: 0 } }
    if (out.layers.cli.pending) red('cliPending', (out.layers.cli.notes || []).slice(0, 2).join(','))
  }
  // Status pembekuan updater (mode zero-patch mempertahankan pembaruan otomatis resmi, tidak ditandai merah)
  try { out.layers.update = updateStatus(cfg) } catch { out.layers.update = { pending: 0, notes: ['error'] } }
  if (!isZeroPatch && out.layers.update.notes?.includes('should-freeze')) red('updateUnfrozen')
  if (out.layers.update.notes?.includes('missing-pristine') && out.layers.update.frozen) red('updateNoPristine')
  out.zeroPatch = isZeroPatch

  // BYOK: jika aktif berarti jalur lain, tidak ditandai merah hanya diberi catatan dampak
  try {
    const userData = IS_MAC
      ? join(homedir(), 'Library', 'Application Support', 'Antigravity')
      : IS_WIN
        ? (process.env.APPDATA ? join(process.env.APPDATA, 'Antigravity') : null)
        : join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'Antigravity')
    out.byok = detectByok(userData)
  } catch { out.byok = { detected: false, hits: [] } }
  try {
    const eg = resolveEgress(cfg)
    out.egress = { desc: describeEgress(eg), kind: eg.kind, ignoredProxy: eg.ignoredProxy || null, frame: cfg.divert?.frame || 'auto' }
  } catch { out.egress = null }
  return out
}

export function statusLines(s) {
  const L = []
  L.push(`Host      ${s.host.root || '(tidak ditemukan)'}  versi=${s.host.version || '?'}${s.zeroPatch ? '  [mode zero-patch]' : ''}`)
  L.push(`Profil    ${s.profile.present ? 'dimuat ' + s.profile.version + (s.profile.adaptedFrom ? ' (adaptasi otomatis dari ' + s.profile.adaptedFrom + ')' : '') : 'hilang (' + s.profile.error + ')'}`)
  const b = s.layers.binary
  L.push(`binary    ${b ? (b.armored ? 'ARMORED' : 'not armored') + `  ${b.shape}  anchor dapat ditimpa=${b.residual}/${b.total}` : '(tidak diperiksa)'}`)
  const i = s.layers.ide
  L.push(`ide(asar) ${i ? `${i.local ? 'PATCHED -> 127.0.0.1' : 'original'}  lencana=${i.badged ? 'ada' : 'tidak ada'}  unpacked=${i.unpacked}  asli=${i.origBackup ? 'ada' : 'tidak ada'}` : '(tidak diperiksa)'}`)
  const h = s.layers.hooks
  L.push(`hooks     ${h.exists ? 'present' : 'missing'}${h.bom ? ' WITH BOM (broken!)' : ''}  kunci kami=${h.ours}/5  drift skrip=${h.drift}`)
  L.push(`Updater   ${s.layers.update?.frozen ? 'dibekukan' : 'tidak dibekukan'}${s.layers.update?.hasPristine ? ' (ada snapshot pabrik)' : ''}`)
  L.push(`Stempel   ${s.layers.stamp ? s.layers.stamp.at : 'never applied'}`)
  L.push(`baseline  ${s.layers.baseline?.pending ? 'pending ' + s.layers.baseline.notes.join(',') : 'aligned'}`)
  L.push(`rules     ${s.layers.rules?.pending ? 'pending ' + s.layers.rules.notes.join(',') : 'aligned ' + (s.layers.rules?.bytes ?? '') + 'B'}`)
  if (s.layers.agent && !s.layers.agent.notes?.includes('missing')) {
    L.push(`agent     ${s.layers.agent.pending ? 'pending ' + s.layers.agent.notes.join(',') : 'aligned ' + (s.layers.agent.bytes ?? '') + 'B (native mainAgent)'}`)
  }
  const c = s.layers.cli
  if (c) L.push(`agy CLI   ${c.targets ? `target=${c.targets}  env=${c.env?.block ? (c.env.pending ? 'perlu diperbarui' : 'dialihkan') : 'tidak ada'}` : 'agy tidak terdeteksi'}`)
  L.push(`Proses    app=${s.processes.app ? 'berjalan' : 'berhenti'}  ls=${s.processes.ls ? 'ada' : 'tidak ada'}`)
  if (s.egress) {
    L.push(`Egress    ${s.egress.desc}  frame=${s.egress.frame}${s.egress.ignoredProxy ? '  (mengabaikan protokol tidak didukung ' + s.egress.ignoredProxy + ')' : ''}`)
  }
  L.push(`BYOK      ${s.byok?.detected ? 'aktif' : 'tidak terdeteksi'}${s.byok?.detected ? ' (terdeteksi: ' + s.byok.hits[0] + ')' : ''}`)
  if (s.reds.length) {
    L.push('')
    for (const r of s.reds) L.push(`⚠ ${RED_LABEL[r.code] || r.code}${r.detail ? '  [' + r.detail + ']' : ''}`)
  } else L.push('\nSemua hijau')
  const note = byokNote(s.byok)
  if (note) { L.push(''); L.push('ⓘ ' + note) }
  return L
}
