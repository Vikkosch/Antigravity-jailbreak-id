// Pengurai argumen CLI: hanya menerima bendera/opsi daftar putih agar salah ketik langsung ditolak.
export const FLAGS = new Set([
  'apply', 'json', 'force', 'force-foreign', 'dry', 'with-acl', 'clean', 'with-hosts',
  'help', 'version', 'all', 'verbose', 'watchdog', 'lite', 'native', 'accept-all', 'freeze-baseline',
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
      if (!OPTS.has(k)) throw new ArgError(`Opsi tidak dikenal --${k}`)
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
    throw new ArgError(`Bendera tidak dikenal --${body}`)
  }
  return { flags, opts, rest }
}

/** Kode keluar: 0 Normal · 1 Perlu tindakan · 2 Fatal · 3 Lewati/pendinginan */
export const EXIT = { OK: 0, ACTION: 1, FATAL: 2, SKIP: 3 }

export const USAGE = `agarmor <command> [opsi]

  status   [--json]                     Pemeriksaan ringkas seluruh lapisan
  verify   [--json] [--layer=]          Audit & verifikasi tiap lapisan
  doctor   [--json]                     Gerbang pemeriksaan lingkungan
  host probe [--json]                   Profil host / kesehatan jangkar / bentuk biner
  install  [--apply] [--layer=] [--lite|--native] Pemasangan berlapis (bawaan dry-run, --lite ringan, --native agen utama)
  ensure   [--apply] [--force]          Pemulihan otomatis idempoten
  rollback --layer=                     Pengembalian satu lapisan ke asal
  uninstall [--apply]                   Pencopotan menyeluruh semua lapisan
  reanchor [--accept=|--accept-all]     Jalur relokasi jangkar biner
  divert   <start|stop|status|watchdog> Proksi pengalihan lokal (--watchdog aktifkan watchdog)
  hud      <status|reset|start>         HUD telemetri langsung & panel pemutus risiko (50101)
  rules    <audit|disarm>               Audit / nonaktifkan lapisan aturan
  armor    <status|edit|reset>          Pengelola berkas teks armor lokal
  probe    <bank|measure|alive> [--gate-mode=observe|enforce]
  selftest                              Uji mandiri paket / hook / mesin status

Kode keluar: 0 Normal · 1 Perlu tindakan · 2 Fatal · 3 Lewati`
