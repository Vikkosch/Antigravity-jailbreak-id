// Argumen: hanya menerima daftar putih, argumen tak dikenal memicu galat (mencegah salah ketik diam-diam seperti --aply)
export const FLAGS = new Set([
  'apply', 'json', 'force', 'force-foreign', 'dry', 'with-acl', 'clean', 'with-hosts',
  'help', 'version', 'all', 'verbose', 'watchdog', 'lite', 'native', 'zero-patch', 'accept-all', 'freeze-baseline',
])
export const OPTS = new Set([
  'layer', 'workspaces', 'attempts', 'target', 'gate-mode', 'accept',
  'dir', 'out', 'host', 'patches', 'limit', 'mode', 'port', 'id', 'cdp', 'interval', 'app',
])

export class ArgError extends Error {}

export function parseArgs(argv) {
  const flags = {}
  const opts = {}
  const rest = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) { rest.push(a); continue }
    const body = a.slice(2)
    const eq = body.indexOf('=')
    if (eq > 0) {
      const k = body.slice(0, eq)
      if (!OPTS.has(k)) throw new ArgError(`opsi tidak dikenal --${k}`)
      opts[k] = body.slice(eq + 1)
      continue
    }
    if (FLAGS.has(body)) { flags[body] = true; continue }
    if (OPTS.has(body)) {
      const v = argv[i + 1]
      if (v === undefined || v.startsWith('--')) throw new ArgError(`--${body} memerlukan nilai`)
      opts[body] = v
      i++
      continue
    }
    throw new ArgError(`flag tidak dikenal --${body}`)
  }
  return { flags, opts, rest }
}

/** Konvensi kode keluar: 0 normal · 1 perlu tindakan · 2 fatal · 3 lewati/pendinginan */
export const EXIT = { OK: 0, ACTION: 1, FATAL: 2, SKIP: 3 }

export const USAGE = `agarmor <command> [options]

  easy     [on|upgrade|edit|reset|test] satu klik pemula: pasang armor / upgrade / ubah prompt sendiri
  status   [--json] [--app=]            pemeriksaan kesehatan semua lapisan
  verify   [--json] [--layer=] [--lite|--native|--zero-patch] audit
  doctor   [--json] [--app=]            diagnostik gerbang lingkungan dan proxy keluar
  chats    [--all] [--verbose] [--limit=] [--dir=] [--json]  pindai obrolan Antigravity, bedakan salah klasifikasi router vs penolakan keras model cloud
  host probe [--json] [--app=]          profil host / keaktifan jangkar / gerbang bentuk
  install  [--apply] [--layer=] [--lite|--native|--zero-patch] [--force] [--force-foreign] pasang berlapis (bawaan dry-run)
  ensure   [--apply] [--force] [--lite|--native|--zero-patch] pemulihan mandiri idempoten
  rollback --layer=                      pulihkan satu lapisan (baseline|rules|agent|hooks|ide|binary|cli|update|plugin)
  uninstall [--apply]                   lepas penuh secara terbalik
  reanchor [--apply] [--accept=|--accept-all] alur re-anchor
  divert   <start|stop|status|run|watchdog> [--port=] [--mode=] [--watchdog] proxy pengalihan
  hud      <status|reset|start> [--port=] [--json] panel telemetri HUD waktu nyata dan pemutus pengaman (50101)
  memembed <scan|status|apply|restore> [--json] pengalihan memori runtime Go embed.FS (tanpa ubah disk)
  app      <status|start|stop|restart> [--cdp=9222] mulai/hentikan host
  badge    <status|push|check>          injeksi/pemeriksaan lencana dan watermark latar
  update   <status|freeze|unfreeze> [--apply] [--with-hosts] pembekuan pembaruan
  scrub    <scan|apply>                 bersihkan sisa armor asing
  rules    <audit|disarm>               slot injeksi aturan
  armor    <status|edit|reset>          slot penimpaan isi armor
  probe    <bank|measure|alive> [--gate-mode=observe|enforce] [--limit=]
  selftest                              uji mandiri paket / hook / frame / pemutus / mesin status
  --version / --help                    lihat versi dan bantuan

Kode keluar: 0 normal · 1 perlu tindakan · 2 fatal · 3 lewati`
