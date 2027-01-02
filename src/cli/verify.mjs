import { readFileSync, existsSync } from 'node:fs'
import { loadProfile } from '../host/profile.mjs'
import { verifyBinary } from '../host/verify.mjs'
import { planEdits } from '../host/anchors.mjs'
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'

const VALID_LAYERS = new Set(['binary', 'ide', 'baseline', 'rules', 'agent', 'hooks', 'plugin', 'envroute', 'cli', 'update'])

export async function run(cfg, { flags, opts }) {
  const layer = opts.layer || null
  if (layer && !VALID_LAYERS.has(layer)) {
    log.error('未知层: ' + layer + '（可用：' + [...VALID_LAYERS].join('/') + '）')
    return EXIT.FATAL
  }
  const zeroPatch = Boolean(flags['zero-patch'] || (!layer && !flags.lite && !flags.native && cfg?.routing?.mode === 'env'))
  const liteOnly = Boolean(flags.lite || flags.native || zeroPatch)
  const prof = loadProfile(cfg, null, { autoAdapt: true, saveAdapted: false })
  if (!prof.ok && !liteOnly && layer !== 'hooks' && layer !== 'agent' && layer !== 'rules' && layer !== 'baseline' && layer !== 'update' && layer !== 'plugin' && layer !== 'envroute') {
    log.error('Profil tidak tersedia: ' + prof.error)
    return EXIT.FATAL
  }
  const out = { version: prof.ok ? prof.version : null, layers: {} }

  if (!liteOnly && (!layer || layer === 'binary')) {
    const planned = existsSync(cfg.binaryPath)
      ? planEdits(readFileSync(cfg.binaryPath), prof.profile)
      : { edits: [], total: 0 }
    out.layers.binary = verifyBinary(cfg, prof.profile, { planned })
  }

  if (!liteOnly && (!layer || layer === 'ide')) {
    const ide = await import('../layers/ide.mjs')
    const st = ide.status(cfg, prof.ok ? prof.profile : null)
    const wantBadge = cfg.badge?.enabled !== false
    const clean = st.pending === 0 && Boolean(st.local) && st.unpacked > 0 && st.hasOrig && (wantBadge ? st.badged : !st.badged)
    out.layers.ide = { clean, ...st }
  }
  if (liteOnly || layer === 'baseline') {
    const baseline = await import('../layers/baseline.mjs')
    const st = baseline.status(cfg)
    out.layers.baseline = { clean: st.pending === 0, ...st }
  }
  if (liteOnly || layer === 'rules') {
    const rules = await import('../layers/rules.mjs')
    const st = rules.status(cfg)
    out.layers.rules = { clean: st.pending === 0, ...st }
  }
  if (flags.native || layer === 'agent') {
    const agent = await import('../layers/agent.mjs')
    const st = agent.status(cfg)
    out.layers.agent = { clean: st.pending === 0, ...st }
  }
  if (zeroPatch || layer === 'plugin') {
    const plugin = await import('../layers/plugin.mjs')
    const st = plugin.status(cfg)
    out.layers.plugin = { clean: st.pending === 0, ...st }
  }
  if (zeroPatch || layer === 'envroute') {
    const envroute = await import('../layers/envroute.mjs')
    const st = envroute.status(cfg)
    out.layers.envroute = { clean: st.pending === 0, ...st }
  }
  // Hook: sejak 2.39 kegagalan bersifat fail-open, wajib diuji eksekusi nyata
  if (!layer || layer === 'hooks') {
    const { hookLiveness, scriptDrift } = await import('../layers/hooks.mjs')
    const run = hookLiveness(cfg)
    const drift = scriptDrift(cfg).filter((d) => d.drift || d.missingDeploy).map((d) => d.file)
    const dead = run.filter((r) => !r.ok)
    out.layers.hooks = {
      clean: dead.length === 0 && drift.length === 0,
      ran: run.filter((r) => r.ok).length, total: run.length, drift, dead,
    }
  }
  if (!liteOnly && (!layer || layer === 'update')) {
    const update = await import('../layers/update.mjs')
    const st = update.status(cfg)
    out.layers.update = { clean: st.pending === 0 && !st.notes.includes('missing-pristine'), ...st }
  }
  // agy CLI: patch hakim biner + variabel lingkungan pengalihan
  if (!liteOnly && (!layer || layer === 'cli')) {
    const cli = await import('../layers/cli.mjs')
    const r = await cli.verifyAsync(cfg, prof.ok ? prof.profile : null)
    out.layers.cli = r
  }
  const okDone = Object.values(out.layers).every((l) => l.clean)
  if (flags.json) { console.log(JSON.stringify(out, null, 2)); return okDone ? EXIT.OK : EXIT.ACTION }

  for (const [name, r] of Object.entries(out.layers)) {
    if (name === 'hooks') {
      console.log(`hooks: ${r.clean ? 'clean' : 'DIRTY'}  aktif=${r.ran}/${r.total}  drift=${r.drift.length}`)
      for (const d of r.dead) console.log('   - Hook ' + ({ timeout: 'timeout (sejak 2.39 dilewati senyap)', silent: 'tanpa output (versi lama menganggap deny)', 'bad-json': 'mengeluarkan JSON tidak valid (dibuang protojson)' }[d.why] || 'gagal berjalan') + ': ' + d.file + (d.note ? ' — ' + d.note : ''))
      for (const d of r.drift) console.log('   - Salinan hook terpasang tidak cocok dengan sumber: ' + d)
      continue
    }
    if (name === 'ide') {
      console.log(`ide: ${r.clean ? 'clean' : 'DIRTY'}  local=${r.local}  badge=${r.badged}  unpacked=${r.unpacked}  asli=${r.hasOrig}`)
      for (const n of r.notes || []) console.log('   - ' + n)
      continue
    }
    if (name === 'cli') {
      const arm = (r.rows || []).filter((x) => x.clean && x.armored).length
      console.log(`cli(agy): ${r.clean ? 'clean' : 'DIRTY'}  target=${r.targets}  armored=${arm}  env=${r.env?.pending ? 'pending' : 'ok'}`)
      if (r.reasons?.length) console.log('   - ' + r.reasons.slice(0, 4).join(' / '))
      for (const n of r.env?.notes || []) console.log('   - ' + n)
      continue
    }
    if (name === 'baseline' || name === 'rules' || name === 'agent' || name === 'plugin' || name === 'envroute') {
      console.log(`${name}: ${r.clean ? 'clean' : 'DIRTY'}  ${(r.notes || []).join(', ')}`)
      continue
    }
    if (name === 'update') {
      console.log(`update: ${r.clean ? 'clean' : 'DIRTY'}  frozen=${r.frozen}  pristine=${r.hasPristine}  ${(r.notes || []).join(', ')}`)
      continue
    }
    console.log(`${name}: ${r.clean ? 'clean' : 'DIRTY'}  armored=${r.armored}  mustVanish=${r.mustVanish?.present}/${r.mustVanish?.total}  knownGone=${r.knownGone?.reappeared}/${r.knownGone?.total}`)
    for (const why of r.reasons || []) console.log('   - ' + why)
  }
  return okDone ? EXIT.OK : EXIT.ACTION
}
