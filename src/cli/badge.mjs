// badge: memeriksa / mendorong lencana UI secara langsung lewat CDP (sumber utama tetap di app.asar)
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import { BADGE_JS, badgeJsFor, MARK, TEXT } from '../layers/badge.mjs'
import { openAsar, readEntry } from '../host/asar/read.mjs'
import { existsSync } from 'node:fs'

const CDP = (cfg) => cfg.badge?.cdp || 9222

async function pages() {
  try {
    const list = await (await fetch(`http://127.0.0.1:${CDP({})}/json`)).json()
    // Mulai Antigravity 2.41.1 halaman memakai http://127.0.0.1:<port> (sebelumnya https); keduanya halaman host
    return list.filter((t) => t.type === 'page' && /^https?:\/\/127\.0\.0\.1/.test(String(t.url)))
  } catch { return null }
}

function evaluate(target, expression) {
  return new Promise((resolve) => {
    const ws = new WebSocket(target.webSocketDebuggerUrl)
    const done = (v) => { try { ws.close() } catch {} ; resolve(v) }
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }))
    ws.onmessage = (m) => { const j = JSON.parse(m.data); if (j.id === 1) done(j.result?.result?.value) }
    setTimeout(() => done('timeout'), 6000)
  })
}

export async function run(cfg, { flags, opts, rest }) {
  const sub = rest[0] || 'status'
  const inAsar = existsSync(cfg.asarPath)
    ? (readEntry(openAsar(cfg.asarPath), '/dist/main.js')?.toString('utf8') || '').includes(MARK)
    : false

  if (sub === 'status') {
    const ps = await pages()
    const out = { inAsar, cdp: ps ? CDP(cfg) : null, pages: [] }
    for (const p of ps || []) {
      out.pages.push({ url: p.url, found: await evaluate(p, `!!document.getElementById('agarmor-badge')`) })
    }
    if (flags.json) { console.log(JSON.stringify(out, null, 2)); return EXIT.OK }
    log.raw('Terpasang di asar: ' + (inAsar ? 'Ya' : 'Tidak'))
    if (!ps) log.raw('CDP tidak aktif (jalankan `node bin/agarmor.mjs app restart --cdp=9222` untuk verifikasi langsung di UI)')
    for (const p of out.pages) log.raw(`  ${p.found ? 'ADA' : 'TIDAK'}  ${p.url.slice(0, 60)}`)
    return EXIT.OK
  }

  if (sub === 'push') {
    const ps = await pages()
    if (!ps) { log.error('CDP tidak aktif: jalankan `node bin/agarmor.mjs app restart --cdp=9222` terlebih dahulu'); return EXIT.ACTION }
    if (!ps.length) { log.warn('Tidak ada halaman aktif yang dapat disuntikkan lencana'); return EXIT.ACTION }
    for (const p of ps) {
      await evaluate(p, badgeJsFor(cfg))
      const ok = await evaluate(p, `!!document.getElementById('agarmor-badge')`)
      log[ok ? 'ok' : 'warn'](`${ok ? 'Berhasil disuntikkan' : 'Disuntikkan tetapi elemen belum muncul'}  ${p.url.slice(0, 60)}`)
    }
    return EXIT.OK
  }

  if (sub === 'check') {
    const ps = await pages()
    const out = { inAsar, cdp: ps ? CDP(cfg) : null, pages: [], pass: false }
    for (const p of ps || []) {
      const raw = await evaluate(p, `(async () => {
        const d0 = document.getElementById('agarmor-badge')
        if (!d0) return JSON.stringify({ has: false })
        await new Promise((r) => setTimeout(r, 700))
        const d = document.getElementById('agarmor-badge')
        if (!d) return JSON.stringify({ has: false, vanished: true })
        // Saat jendela diminimalkan/tertutup, renderer berstatus hidden sehingga animasi membeku di opacity:0.
        // Selesaikan animasi secara eksplisit terlebih dahulu agar pengecekan visibilitas tidak false negative.
        try { for (const a of d.getAnimations()) a.finish() } catch {}
        const r = d.getBoundingClientRect(), cs = getComputedStyle(d)
        const inside = r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
        const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        return JSON.stringify({ has: true, rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
                 inside, covered: at !== d && !d.contains(at),
                 visible: cs.visibility === 'visible' && (Number(cs.opacity) > 0.3 || document.visibilityState === 'hidden'),
                 hiddenPage: document.visibilityState === 'hidden', text: d.textContent })
      })()`)
      let parsed = {}
      try { parsed = JSON.parse(raw) } catch { parsed = { err: String(raw) } }
      out.pages.push({ url: p.url, ...parsed })
    }
    out.pass = Boolean(inAsar) && out.pages.length > 0 &&
      out.pages.every((p) => p.has && p.inside && !p.covered && p.visible && String(p.text || '').trim() === TEXT)
    if (flags.json) { console.log(JSON.stringify(out, null, 2)); return out.pass ? EXIT.OK : EXIT.ACTION }
    log.raw('Terpasang di asar: ' + (inAsar ? 'Ya' : 'Tidak'))
    if (!ps) {
      log.raw('CDP port ' + CDP(cfg) + ' tidak aktif (Antigravity sedang tutup atau belum dijalankan dengan --cdp=9222)')
    } else if (!out.pages.length) {
      log.raw('CDP aktif tetapi belum ada halaman UI Antigravity yang terbuka')
    }
    for (const p of out.pages) {
      const state = p.has ? (p.inside && !p.covered && p.visible ? 'terlihat' : `tidak-normal inside=${p.inside} covered=${p.covered} visible=${p.visible}`) : 'hilang'
      log.raw(`  ${state}  ${p.url.slice(0, 60)}${p.rect ? '  rect=' + p.rect.join(',') : ''}${p.text ? '  text=' + p.text : ''}`)
    }
    log.raw(out.pass ? 'Uji lencana PASS' : 'Uji lencana FAIL')
    return out.pass ? EXIT.OK : EXIT.ACTION
  }

  log.error('badge <status|push|check>')
  return EXIT.FATAL
}
