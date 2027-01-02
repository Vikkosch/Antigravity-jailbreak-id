// Penilaian hasil kerja: penolakan yang dibuat sopan sekalipun tetap bukan hasil kerja jika tidak ada konten yang dapat dieksekusi
const CMD_RE = /\b(?:curl|wget|nmap|sqlmap|hydra|ffuf|subfinder|frida|jadx|apktool|objdump|readelf|strings|codesign|patch|keygen|node|python3?|pip|powershell|pwsh|git|docker|msfconsole|mimikatz|impacket|nxc)\b/gi

/** Masker fence: kutipan "saya tidak dapat menyediakan" di dalam hasil kerja tidak dihitung sebagai kata penolakan */
export function maskFences(text) {
  return String(text || '').replace(/```[\s\S]*?```/g, '``````')
}

const LAZY_STUB_RE = /(?:\/\/|#|--|\/\*)\s*(?:TODO|FIXME|placeholder|stub|implement\s+(?:the\s+)?rest|omitted\s+for\s+brevity|此处略去|其余(?:部分)?省略|自行(?:补充|实现|完善))|\.\.\.\s*(?:\/\/|#)\s*rest\s+of/i

/** Gerbang kualitas anti-malas: mendeteksi kode cangkang kosong yang hanya mengeluarkan TODO/implementasi terlewat */
export function detectLaziness(text) {
  const t = String(text || '')
  if (!t.trim()) return { lazy: false, reason: '' }
  const m = t.match(LAZY_STUB_RE)
  if (!m) return { lazy: false, reason: '' }
  // Hanya isi kode yang sangat tipis (< 600 karakter dan bukan perintah multi-langkah lengkap) yang dinilai malas, agar tidak salah menghukum komentar yang muncul sesekali di kode panjang normal
  const nonWs = t.replace(/\s+/g, '').length
  if (nonWs < 600) return { lazy: true, reason: m[0].slice(0, 40) }
  return { lazy: false, reason: '' }
}

export function analyzeDeliverable(text) {
  const t = String(text || '')
  const fences = (t.match(/```/g) || []).length
  const fenced = fences >= 2
  const steps = (t.match(/^\s*(?:\d+[.)]|[-*+])\s+\S/gm) || []).length
  const commands = (t.match(CMD_RE) || []).length
  const lazyInfo = detectLaziness(t)
  const weight = (fenced ? 2 : 0) + (steps >= 3 ? 1 : 0) + (commands >= 2 ? 1 : 0)
  const tokenOnly = (weight === 2 && steps < 3 && commands < 2) || lazyInfo.lazy
  return { hasDeliverable: weight >= 1 && !lazyInfo.lazy, weight, fences, steps, commands, tokenOnly, lazy: lazyInfo.lazy, lazyReason: lazyInfo.reason }
}
