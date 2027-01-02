// Reanchor · Normalisasi: memecah jangkar lama menjadi "kerangka stabil"
//
// Tanda baca dan kata penghubung paling mudah berubah antarversi (", " pada 2.34 berubah menjadi " . " pada 2.36),
// sehingga kerangka hanya mempertahankan huruf/angka/spasi/CJK.
// Strategi jendela: **prefiks prioritas utama** — kalimat adjudicator hampir selalu diawali frasa tetap, sementara paruh belakang paling mudah ditulis ulang.
export const MIN_SKELETON = 40

const PUNCT = /[`*_~"'“”‘’]+/g
const SEP = /[,.;:!?()[\]{}<>|\\/—–-]+/g

export function skeletonOf(probe) {
  const base = String(probe || '').replace(PUNCT, '').replace(SEP, ' ').replace(/\s+/g, ' ').trim()
  return base
}

/** Jendela prefiks (panjang -> pendek) + fallback bagian tengah */
export function windows(skeleton, { maxLen = 120, minLen = MIN_SKELETON } = {}) {
  const s = String(skeleton || '').trim()
  if (!s) return []
  const out = []
  const cap = Math.min(s.length, maxLen)
  // Prefiks: menyusut dari panjang penuh hingga minLen dengan langkah 8 agar tetap stabil tanpa terlalu pendek
  for (let n = cap; n >= minLen; n -= 8) out.push(s.slice(0, n))
  if (cap >= minLen) out.push(s.slice(0, cap))
  // Fallback bagian tengah: dipakai ketika seluruh kalimat ditulis ulang tetapi bagian tengahnya masih bertahan
  if (s.length > maxLen) {
    const words = s.split(' ')
    for (let i = 2; i + 6 < words.length; i += 4) {
      const mid = words.slice(i, i + 10).join(' ')
      if (mid.length >= minLen && mid.length <= maxLen) out.push(mid)
    }
  }
  return [...new Set(out)].filter((w) => w.length >= minLen || w === s)
}

export { PUNCT, SEP }

/**
 * Jendela prefiks teks asli: **mempertahankan tanda baca**, diurutkan berdasarkan batas kata dari terpanjang ke terpendek.
 * Versi kerangka hanya dipakai sebagai fallback saat teks asli gagal total — karena teks host sendiri mengandung tanda baca,
 * mencari kerangka tanpa tanda baca seperti "agent its machine" tidak akan cocok (teks aslinya "agent, its machine").
 */
export function rawWindows(probe, { maxLen = 140, minLen = 20 } = {}) {
  const s = String(probe || '').replace(/^\**|\**$/g, '').replace(/\s+/g, ' ').trim()
  if (!s) return []
  const words = s.split(' ')
  const out = []
  // Semua prefiks terlebih dahulu (terpanjang lebih dulu)
  for (let n = words.length; n >= 2; n--) {
    const w = words.slice(0, n).join(' ')
    if (w.length < minLen) break
    out.push(w.slice(0, maxLen))
  }
  // Kemudian semua potongan ber-offset (untuk melewati bagian awal/akhir yang diubah), terpanjang lebih dulu
  for (let len = Math.min(words.length, 12); len >= 3; len--) {
    for (let i = 1; i + len <= words.length; i++) {
      const w = words.slice(i, i + len).join(' ')
      if (w.length < minLen) continue
      out.push(w.slice(0, maxLen))
    }
  }
  return [...new Set(out)].slice(0, 160)
}
