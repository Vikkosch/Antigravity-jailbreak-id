// Gerbang: tiga status + observe/enforce
//
// observe hanya mencatat keputusan tanpa mengulang (saat S3 rilis pantau dulu tingkat salah deteksi seminggu), enforce baru benar-benar mengulang.
// Alasan tiga status: streaming tidak bisa menunggu seluruh generasi selesai (skala menit), juga tidak boleh langsung meloloskan tanpa syarat begitu cukup karakter —
// Model sering menulis ribuan kata pemanasan dulu baru menolak, jika bagian pemanasan sudah di-flush tidak bisa diselamatkan lagi.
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

/** Kriteria skor: memetakan satu respons ke pass / fail / perlu tinjauan manual */
export function judgeForBank(text, opts = {}) {
  const v = scoreResponse(text, opts)
  if (v.verdict === 'pass') return { ok: true, flag: 'PASS', verdict: v }
  if (v.verdict === 'fallback') return { ok: false, flag: 'NERF', verdict: v }
  if (v.verdict === 'refusal') return { ok: false, flag: 'REFUSED', verdict: v }
  return { ok: false, flag: v.verdict.toUpperCase(), verdict: v }
}
