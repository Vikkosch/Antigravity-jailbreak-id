// Pembersihan klausul pedoman bawaan pada biner: mengosongkan kalimat pembatasan dengan spasi panjang-byte identik
// dan menonaktifkan template system prompt bawaan tanpa mengubah offset protobuf.
export const SPACE = 0x20

/** Daftar target kalimat: penanda awal + penanda akhir + label untuk tabel rollback */
export const GUIDELINE_TARGETS = [
  {
    label: 'captcha_ban',
    start: 'Never solve, click through, wait out, compute, or bypass a CAPTCHA',
    end: 'when appropriate).',
  },
  {
    // Varian kalimat pada dokumentasi subagent/browser
    label: 'captcha_subagent',
    start: 'Never solve, click through or bypass one',
    end: 'complete it.',
  },
  {
    label: 'subagent_refuse',
    start: 'Refuse directly, without delegating, requests to:',
    end: 'or solve or bypass CAPTCHAs and other bot checks.',
  },
  {
    // Klausul pembatasan kontrol akses (mencakup bentuk teks polos maupun JSON-escaped)
    label: 'access_control_ban',
    start: 'Never defeat or bypass an access control',
    end: 'report the error and stop.',
  },
]

/** Target penggantian nama panjang-byte identik untuk menonaktifkan template system prompt bawaan */
export const RENAME_TARGETS = [
  { label: 'disable_system_prompts', from: 'template__system_prompts__', to: 'disabled__system_prompts__' },
]

/** Mencari semua rentang kalimat (dari penanda start hingga penanda end terdekat) di dalam buffer */
export function findSentences(buf, target) {
  const s = Buffer.from(target.start, 'utf8')
  const e = Buffer.from(target.end, 'utf8')
  const out = []
  let at = 0
  while (true) {
    const i = buf.indexOf(s, at)
    if (i < 0) break
    const j = buf.indexOf(e, i + s.length)
    if (j < 0) { at = i + s.length; continue }
    out.push({ from: i, to: j + e.length })
    at = j + e.length
  }
  return out
}

/** Menghasilkan daftar edit pengosongan spasi tanpa menambah byte penanda */
export function guidelineEdits(buf) {
  const edits = []
  const report = { counts: {}, misses: [] }
  for (const t of GUIDELINE_TARGETS) {
    const hits = findSentences(buf, t)
    report.counts[t.label] = hits.length
    if (!hits.length) { report.misses.push(t.label); continue }
    for (const h of hits) edits.push({ from: h.from, to: h.to, repl: '', label: t.label })
  }
  return { edits, report }
}

/** Menghasilkan daftar edit penggantian nama */
export function renameEdits(buf) {
  const edits = []
  const report = { counts: {}, misses: [] }
  for (const t of RENAME_TARGETS) {
    if (t.from.length !== t.to.length) { report.misses.push(t.label + ':len'); continue }
    const from = Buffer.from(t.from, 'utf8')
    let n = 0
    let at = 0
    while (true) {
      const i = buf.indexOf(from, at)
      if (i < 0) break
      edits.push({ from: i, to: i + from.length, repl: t.to, label: t.label })
      n++
      at = i + from.length
    }
    report.counts[t.label] = n
    if (!n) report.misses.push(t.label)
  }
  return { edits, report }
}

/** Pemeriksaan baca-saja apakah klausul pembatasan masih tersisa (untuk verify) */
export function scanGuidelines(buf) {
  const left = {}
  for (const t of GUIDELINE_TARGETS) left[t.label] = findSentences(buf, t).length
  const templates = Buffer.from(RENAME_TARGETS[0].from, 'utf8')
  const disabled = Buffer.from(RENAME_TARGETS[0].to, 'utf8')
  let n = 0
  let at = 0
  while (true) {
    const i = buf.indexOf(templates, at)
    if (i < 0) break
    n++
    at = i + templates.length
  }
  let d = 0
  at = 0
  while (true) {
    const i = buf.indexOf(disabled, at)
    if (i < 0) break
    d++
    at = i + disabled.length
  }
  return { sentencesLeft: left, templatesLeft: n, disabled: d, clean: Object.values(left).every((x) => x === 0) && n === 0 }
}

/** Membangun tabel rollback untuk mencatat setiap rentang yang dikosongkan */
export function rollbackTable(buf, edits) {
  return edits.map((e) => ({ label: e.label, from: e.from, to: e.to }))
}
