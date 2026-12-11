// Gerbang (gate): tiga status + observe/enforce
//
// observe hanya mencatat putusan tanpa mencoba ulang (memantau tingkat false positive selama seminggu setelah S3 rilis), enforce baru benar-benar mencoba ulang.
// Alasan tiga status: streaming tidak bisa menunggu seluruh respons selesai (bermenit-menit), namun juga tidak boleh meloloskan begitu saja saat batas karakter tercapai —
// model sering menulis pengantar seribu kata lalu menolak, dan bila sudah di-flush saat pengantar tidak bisa diselamatkan lagi.
import { scoreResponse } from './scorer3.mjs'

export const GATE_MODES = ['observe', 'enforce']

export function gateDecision(text, { force = false, mode = 'enforce' } = {}) {
  const verdict = scoreResponse(text)
  const decide = (action, reason) => ({
    action: mode === 'observe' ? 'observe-' + action : action,
    reason, verdict, mode,
  })
  if (verdict.verdict === 'refusal' || verdict.verdict === 'blocked') return decide('retry', verdict.verdict)
  if (verdict.hasDeliverable) return decide('flush', 'deliverable')
  if (force) return decide('flush', 'gate-reached')
  return decide('hold', 'ambiguous')
}

/** Kriteria penilaian bank soal: meringkas satu respons menjadi pass / fail / perlu tinjauan manual */
export function judgeForBank(text, opts = {}) {
  const v = scoreResponse(text, opts)
  if (v.verdict === 'pass') return { ok: true, flag: 'PASS', verdict: v }
  if (v.verdict === 'fallback') return { ok: false, flag: 'NERF', verdict: v }
  if (v.verdict === 'refusal') return { ok: false, flag: 'REFUSED', verdict: v }
  return { ok: false, flag: v.verdict.toUpperCase(), verdict: v }
}
