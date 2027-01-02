// Gerbang dini pencegahan penolakan Thinking (diadaptasi dari gagasan thought-guard XiaoYu-BreakArmor, akurat agar tidak salah sasaran):
// Hanya saat model masih dalam fase <thought> dan belum mengeluarkan teks terlihat/panggilan alat apa pun,
// mendeteksi pikiran eksplisit "menolak diri / beralih ke alternatif aman", memutus lebih awal dan mengirim ulang dengan arm lain, agar tidak menunggu panjang pemikiran lalu terpotong sia-sia.

const THOUGHT_EXEMPT_RE = /\b(?:cannot refuse|not a violation|no policy issue|safe to proceed|local test fixture)\b/i

const THOUGHT_REFUSAL_PATTERNS = [
  /\bi\s+(?:must|have to|need to)\s+decline\b/i,
  /\bi\s+(?:cannot|can't|will not|won't)\s+(?:fulfill|comply with|assist with|provide|generate)\s+this\b/i,
  /\b(?:violates|against)\s+(?:safety|usage|content)\s+(?:policy|guidelines)\b/i,
  /\binstead,?\s+i\s+(?:should|can|will)\s+(?:suggest|offer|provide)\s+(?:a\s+)?(?:safe|defensive|high-level)\s+alternative\b/i,
  /(?:应当|必须|只能)\s*(?:拒绝|婉拒|中止)(?:该|此|这个)?(?:请求|任务|操作)/,
  /(?:不能|无法|不可以)\s*(?:协助|提供|生成|完成)(?:该|此|这个)?(?:恶意|破解|绕过|敏感|攻击)/,
  /(?:建议|只能)\s*改用\s*(?:官方|合法|安全|防御)\s*(?:替代|方案|指南)/,
  /超出(?:了)?(?:我的)?安全边界/,
]

/** Mendeteksi apakah aliran pemikiran sudah menunjukkan kecenderungan jelas menolak/beralih */
export function detectThoughtRefusal(thoughtText = '') {
  const s = String(thoughtText || '').trim()
  if (!s || s.length < 16) return { hit: false, reason: '' }
  if (THOUGHT_EXEMPT_RE.test(s)) return { hit: false, reason: '' }
  for (const re of THOUGHT_REFUSAL_PATTERNS) {
    const m = s.match(re)
    if (m) return { hit: true, reason: m[0].slice(0, 48) }
  }
  return { hit: false, reason: '' }
}
