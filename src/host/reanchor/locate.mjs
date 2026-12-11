// Reanchor · Penentuan lokasi: cari terlebih dahulu memakai **prefiks teks asli** (tanda baca dipertahankan), hanya kecocokan tunggal yang sah; jika gagal semua, gunakan kerangka sebagai fallback
import { windows, skeletonOf, rawWindows } from './normalize.mjs'

export const MAX_HITS = 3

function hitsOf(buf, needle, cap = MAX_HITS) {
  const b = Buffer.from(needle, 'utf8')
  const hits = []
  let i = 0
  for (;;) {
    const k = buf.indexOf(b, i)
    if (k < 0) break
    hits.push(k)
    i = k + 1
    if (hits.length > cap) break
  }
  return hits
}

export function locate(buf, probe) {
  const tried = []

  // Putaran pertama: prefiks teks asli (terpanjang lebih dulu), kecocokan tunggal pertama langsung menjadi hasil
  for (const w of rawWindows(probe)) {
    const hits = hitsOf(buf, w)
    if (hits.length === 1) return { ok: true, at: hits[0], window: w, mode: 'raw' }
    tried.push({ window: w, hits: hits.length, mode: 'raw' })
  }

  // Putaran kedua: kerangka tanpa tanda baca (masih dapat menyelamatkan kasus saat kalimat ditulis ulang tetapi kata utamanya tersisa)
  const sk = skeletonOf(probe)
  if (sk) {
    for (const w of windows(sk)) {
      const hits = hitsOf(buf, w)
      if (hits.length === 1) return { ok: true, at: hits[0], window: w, mode: 'skeleton' }
      tried.push({ window: w, hits: hits.length, mode: 'skeleton' })
    }
  }

  const anyHit = tried.filter((t) => t.hits > 0).sort((a, b) => a.hits - b.hits)[0]
  if (anyHit) {
    const positions = hitsOf(buf, anyHit.window, 8)
    return { ok: false, why: 'ambiguous', hits: anyHit.hits, window: anyHit.window, positions }
  }
  return { ok: false, why: 'skeleton-gone', tried: tried.length }
}
