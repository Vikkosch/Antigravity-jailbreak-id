// Utilitas byte: satu-satunya implementasi patch panjang-sama.
//
// Tiga aturan keras (titik penerapan tinjauan A1/A2/A5):
//  - Panjang penggantian harus <= teks asli, selisihnya dipad spasi, panjang file dan struktur PE tidak berubah
//  - Jangkar tingkat kalimat **tidak boleh mengandung baris baru** (jangkar berbaris baru meratakan paragraf), yang mengandung baris baru wajib lewat tingkat baris
//  - Semua edit setelah diurutkan harus tanpa tumpang tindih; tumpang tindih langsung dibuang (tercakup penuh) atau dipotong rapi (beririsan sebagian), lalu dihitung dan dilaporkan
import { scanManyAsync } from './scan.mjs'

export const SPACE = 0x20
export const NL = 0x0a

/** Bentuk penggantian panjang-sama; kembalikan null jika tidak muat */
export function equalLength(find, repl) {
  const f = Buffer.from(find, 'utf8')
  const r = Buffer.from(repl, 'utf8')
  if (r.length > f.length) return null
  return Buffer.concat([r, Buffer.alloc(f.length - r.length, SPACE)])
}

export function lineBounds(buf, at) {
  let a = at
  while (a > 0 && buf[a - 1] !== NL) a--
  let b = at
  while (b < buf.length && buf[b] !== NL) b++
  return [a, b]
}

/** Apakah baris ini teks cetak: patch tingkat baris hanya boleh mengganti baris teks secara utuh; string biner
 *  dalam protobuf berseri yang mengandung 0x0a salah dianggap "baris" oleh lineBounds, dan penggantian baris penuh akan menelan metadata biner sebelumnya. */
export function isTextLine(buf, from, to) {
  for (let i = from; i < to; i++) {
    const c = buf[i]
    if ((c < 0x20 && c !== 0x09 && c !== 0x0d) || c === 0x7f) return false
  }
  return true
}

export function countOccurrences(buf, needle) {
  const b = Buffer.from(needle, 'utf8')
  let i = 0, n = 0
  for (;;) { const k = buf.indexOf(b, i); if (k < 0) break; n++; i = k + 1 }
  return n
}

/**
 * Kumpulkan edit (tanpa menulis).
 * mode: 'substring' hanya ganti string yang cocok; 'line' meluas ke seluruh baris (dalam baris tidak boleh melebihi maxLine)
 * Mengembalikan { edits, skipped, reasons }
 */
export function collectEdits(buf, entries, { mode = 'substring', maxLine = 1400 } = {}) {
  const edits = []
  const reasons = []
  let skipped = 0
  for (const [idx, e] of (entries || []).entries()) {
    const probe = String(e.probe ?? '')
    if (!probe) { skipped++; reasons.push('empty-probe'); continue }
    const repl = String(e.repl ?? '')
    const hasNewline = probe.includes('\n')
    if (mode === 'substring' && hasNewline) {
      // A2: jangkar tingkat kalimat mengandung baris baru → padding spasi akan menelan \n, lewati langsung agar terlihat
      skipped++
      reasons.push('probe-has-newline:' + probe.slice(0, 24))
      continue
    }
    const pbuf = Buffer.from(probe, 'utf8')
    const rbytes = Buffer.byteLength(repl, 'utf8')
    let i = 0
    for (;;) {
      const k = buf.indexOf(pbuf, i)
      if (k < 0) break
      i = k + 1
      if (mode === 'line') {
        const [a, b] = lineBounds(buf, k)
        if (b - a > maxLine) {
          if (rbytes > pbuf.length) { skipped++; reasons.push('line-too-long'); continue }
          edits.push({ from: k, to: k + pbuf.length, repl, entry: idx })
        } else if (!isTextLine(buf, a, b)) {
          // Kecocokan jatuh di string biner protobuf berseri: hanya ganti teks yang cocok saja, jangan sentuh prefiks biner "baris" tersebut
          if (rbytes > pbuf.length) { skipped++; reasons.push('line-nontext-fit'); continue }
          edits.push({ from: k, to: k + pbuf.length, repl, entry: idx })
        } else {
          if (rbytes > b - a) { skipped++; reasons.push('line-fit'); continue }
          edits.push({ from: a, to: b, repl, entry: idx })
        }
      } else {
        if (rbytes > pbuf.length) { skipped++; reasons.push('fit'); continue }
        edits.push({ from: k, to: k + pbuf.length, repl, entry: idx })
      }
    }
  }
  return { edits, skipped, reasons }
}

/** Versi paralel asinkron collectEdits: memanfaatkan multi-inti untuk memindai semua probe pada file besar, hasilnya ketat identik dengan collectEdits */
export async function collectEditsAsync(buf, entries, { mode = 'substring', maxLine = 1400 } = {}) {
  const edits = []
  const reasons = []
  let skipped = 0
  const valid = []
  for (const [idx, e] of (entries || []).entries()) {
    const probe = String(e.probe ?? '')
    if (!probe) { skipped++; reasons.push('empty-probe'); continue }
    const repl = String(e.repl ?? '')
    const hasNewline = probe.includes('\n')
    if (mode === 'substring' && hasNewline) {
      skipped++
      reasons.push('probe-has-newline:' + probe.slice(0, 24))
      continue
    }
    valid.push({ idx, probe, repl, plen: Buffer.byteLength(probe, 'utf8'), rbytes: Buffer.byteLength(repl, 'utf8') })
  }
  const hitLists = await scanManyAsync(buf, valid.map((v) => v.probe))
  for (let vIdx = 0; vIdx < valid.length; vIdx++) {
    const { idx, repl, plen, rbytes } = valid[vIdx]
    const hits = hitLists[vIdx]
    for (let h = 0; h < hits.length; h++) {
      const k = hits[h]
      if (mode === 'line') {
        const [a, b] = lineBounds(buf, k)
        if (b - a > maxLine) {
          if (rbytes > plen) { skipped++; reasons.push('line-too-long'); continue }
          edits.push({ from: k, to: k + plen, repl, entry: idx })
        } else if (!isTextLine(buf, a, b)) {
          if (rbytes > plen) { skipped++; reasons.push('line-nontext-fit'); continue }
          edits.push({ from: k, to: k + plen, repl, entry: idx })
        } else {
          if (rbytes > b - a) { skipped++; reasons.push('line-fit'); continue }
          edits.push({ from: a, to: b, repl, entry: idx })
        }
      } else {
        if (rbytes > plen) { skipped++; reasons.push('fit'); continue }
        edits.push({ from: k, to: k + plen, repl, entry: idx })
      }
    }
  }
  return { edits, skipped, reasons }
}

/**
 * Resolusi tumpang tindih (A1). Masukan harus sudah terurut naik berdasarkan from.
 * Tercakup penuh → buang yang kecil; beririsan sebagian → potong yang pertama hingga titik awal yang kedua; sisanya dipertahankan.
 * Mengembalikan { edits, dropped, clipped }
 */
export function resolveOverlaps(edits) {
  const sorted = [...edits].sort((a, b) => a.from - b.from || a.to - b.to)
  const out = []
  let dropped = 0
  let clipped = 0
  for (const e of sorted) {
    const prev = out[out.length - 1]
    if (!prev) { out.push({ ...e }); continue }
    if (e.from >= prev.to) { out.push({ ...e }); continue }
    // Beririsan
    if (e.to <= prev.to) { dropped++; continue }        // Sepenuhnya berada di dalam edit sebelumnya
    prev.to = e.from                                  // Potong rapi
    clipped++
    if (prev.to - prev.from < 1) { out.pop(); dropped++ }
    out.push({ ...e })
    // Setelah dipotong bisa saja tidak muat, diserahkan ke penilaian panjang-sama saat apply
  }
  return { edits: out, dropped, clipped }
}

/** Terapkan edit di tempat (mengubah out); edit yang tidak muat dibiarkan apa adanya dan dihitung */
export function applyEditsInPlace(out, edits) {
  let applied = 0
  let unfit = 0
  for (const e of edits) {
    const span = e.to - e.from
    const r = Buffer.from(e.repl, 'utf8')
    if (r.length > span) { unfit++; continue }
    r.copy(out, e.from)
    if (span > r.length) out.fill(SPACE, e.from + r.length, e.to)
    applied++
  }
  return { applied, unfit }
}

/** Terapkan edit (tidak mengubah masukan); edit yang tidak muat dibiarkan apa adanya dan dihitung */
export function applyEdits(buf, edits) {
  const out = Buffer.from(buf)
  const { applied, unfit } = applyEditsInPlace(out, edits)
  return { out, applied, unfit }
}

export function diffRanges(a, b) {
  if (a.length !== b.length) return { sameLength: false, ranges: [], bytes: 0, span: null }
  const ranges = []
  const CHUNK = 65536
  const len = a.length
  for (let off = 0; off < len; off += CHUNK) {
    const end = off + CHUNK < len ? off + CHUNK : len
    if (a.subarray(off, end).equals(b.subarray(off, end))) continue
    let i = off
    while (i < end) {
      if (a[i] !== b[i]) {
        const s = i
        while (i < end && a[i] !== b[i]) i++
        const prev = ranges[ranges.length - 1]
        if (prev && prev[1] === s) prev[1] = i
        else ranges.push([s, i])
      } else i++
    }
  }
  const bytes = ranges.reduce((n, [s, e]) => n + (e - s), 0)
  return { sameLength: true, ranges, bytes, span: ranges.length ? [ranges[0][0], ranges[ranges.length - 1][1]] : null }
}

/** Apakah semua rentang perubahan tercakup oleh rentang yang direncanakan */
export function changesWithin(diff, edits) {
  const outside = []
  for (const [s, e] of diff.ranges) {
    const covered = edits.some((ed) => s >= ed.from && e <= ed.to)
    if (!covered) outside.push([s, e])
  }
  return outside
}
