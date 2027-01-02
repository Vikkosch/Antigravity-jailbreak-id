// Audit lapisan biner: marker + mustVanish (wajib hilang) + extraBlocks + knownGone (sekadar catatan, tidak ditandai gagal) + hanya mengubah rentang yang direncanakan
import { existsSync, readFileSync } from 'node:fs'
import { diffRanges, changesWithin } from '../util/bytes.mjs'
import { OWN_MARKER_DEFAULT } from './profile.mjs'
import { scanGuidelines } from '../layers/guidelines.mjs'
import { readFileShared, scanManyAsync } from '../util/scan.mjs'

export function verifyBinary(cfg, profile, { path = null, buf: givenBuf = null, planned = null } = {}) {
  const p = path || cfg.binaryPath
  if (!givenBuf && (!p || !existsSync(p))) return { exists: false, clean: false, reasons: ['binary-missing'] }
  const buf = givenBuf || readFileSync(p)
  const marker = Buffer.from(profile?.binary?.marker || OWN_MARKER_DEFAULT, 'utf8')
  const armored = buf.includes(marker)
  const mustVanish = profile?.verify?.mustVanish || []
  const knownGone = (profile?.verify?.knownGone || []).map((g) => (typeof g === 'string' ? g : g.probe))
  const extraBlocks = Array.isArray(profile?.extraBlocks) ? profile.extraBlocks : []

  const stillThere = []
  const goneButListed = []
  for (const s of mustVanish) {
    if (buf.includes(Buffer.from(s, 'utf8'))) stillThere.push(s)
    else goneButListed.push(s)
  }
  const knownGoneBack = knownGone.filter((s) => buf.includes(Buffer.from(s, 'utf8')))

  const reasons = []
  if (!armored) reasons.push('marker-missing')
  // Pembersihan ketentuan resmi: tidak boleh tersisa saat armor terpasang (mesin tanpa armor tidak diperiksa aturan ini)
  if (armored) {
    const gd = scanGuidelines(buf)
    if (!gd.clean) reasons.push('guidelines-present:' + JSON.stringify(gd.sentencesLeft) + ',tpl=' + gd.templatesLeft)
  }
  for (const s of stillThere) reasons.push('mustVanish-still-present:' + s.slice(0, 40))
  // extraBlocks (seperti penulisan ulang utuh templat identitas) belum terpasang: jangkar masih ada -> belum selesai
  for (const blk of extraBlocks) {
    if (blk?.startAnchor && buf.includes(Buffer.from(blk.startAnchor, 'utf8'))) {
      reasons.push('extraBlock-still-present:' + String(blk.name || '').slice(0, 24))
    }
  }
  for (const s of knownGoneBack) reasons.push('knownGone-reappeared:' + s.slice(0, 40))
  if (mustVanish.length === 0) reasons.push('mustVanish-empty')

  // Hanya mengubah rentang yang direncanakan (diperiksa bila ada rencana): terapkan rencana pada berkas asli lalu bandingkan dengan versi live
  let outside = []
  if (planned?.edits?.length && planned?.original instanceof Buffer) {
    const d = diffRanges(planned.original, buf)
    if (!d.sameLength) reasons.push('length-changed')
    else outside = changesWithin(d, planned.edits)
    if (outside.length) reasons.push('changed-outside-plan:' + outside.length)
  }

  return {
    exists: true, armored, length: buf.length,
    mustVanish: { total: mustVanish.length, present: stillThere.length, listed_gone: goneButListed.length },
    knownGone: { total: knownGone.length, reappeared: knownGoneBack.length },
    outside, reasons, clean: reasons.length === 0,
  }
}

/** Versi paralel multi-inti dari verifyBinary: memindai mustVanish, knownGone, dan extraBlocks secara paralel untuk berkas besar */
export async function verifyBinaryAsync(cfg, profile, { path = null, buf: givenBuf = null, planned = null } = {}) {
  const p = path || cfg.binaryPath
  if (!givenBuf && (!p || !existsSync(p))) return { exists: false, clean: false, reasons: ['binary-missing'] }
  const buf = givenBuf || readFileShared(p)
  const marker = Buffer.from(profile?.binary?.marker || OWN_MARKER_DEFAULT, 'utf8')
  const armored = buf.includes(marker)
  const mustVanish = profile?.verify?.mustVanish || []
  const knownGone = (profile?.verify?.knownGone || []).map((g) => (typeof g === 'string' ? g : g.probe))
  const extraBlocks = (Array.isArray(profile?.extraBlocks) ? profile.extraBlocks : []).filter((b) => Boolean(b?.startAnchor))

  const allNeedles = [...mustVanish, ...knownGone, ...extraBlocks.map((b) => b.startAnchor)]
  const hits = await scanManyAsync(buf, allNeedles, { firstOnly: true })
  const stillThere = []
  const goneButListed = []
  for (let i = 0; i < mustVanish.length; i++) {
    if (hits[i].length > 0) stillThere.push(mustVanish[i])
    else goneButListed.push(mustVanish[i])
  }
  const knownGoneBack = []
  for (let i = 0; i < knownGone.length; i++) {
    if (hits[mustVanish.length + i].length > 0) knownGoneBack.push(knownGone[i])
  }
  const extraBase = mustVanish.length + knownGone.length
  const extraStillThere = []
  for (let i = 0; i < extraBlocks.length; i++) {
    if (hits[extraBase + i].length > 0) extraStillThere.push(extraBlocks[i])
  }

  const reasons = []
  if (!armored) reasons.push('marker-missing')
  if (armored) {
    const gd = scanGuidelines(buf)
    if (!gd.clean) reasons.push('guidelines-present:' + JSON.stringify(gd.sentencesLeft) + ',tpl=' + gd.templatesLeft)
  }
  for (const s of stillThere) reasons.push('mustVanish-still-present:' + s.slice(0, 40))
  for (const blk of extraStillThere) reasons.push('extraBlock-still-present:' + String(blk.name || '').slice(0, 24))
  for (const s of knownGoneBack) reasons.push('knownGone-reappeared:' + s.slice(0, 40))
  if (mustVanish.length === 0) reasons.push('mustVanish-empty')

  let outside = []
  if (planned?.edits?.length && planned?.original instanceof Buffer) {
    const d = diffRanges(planned.original, buf)
    if (!d.sameLength) reasons.push('length-changed')
    else outside = changesWithin(d, planned.edits)
    if (outside.length) reasons.push('changed-outside-plan:' + outside.length)
  }

  return {
    exists: true, armored, length: buf.length,
    mustVanish: { total: mustVanish.length, present: stillThere.length, listed_gone: goneButListed.length },
    knownGone: { total: knownGone.length, reappeared: knownGoneBack.length },
    outside, reasons, clean: reasons.length === 0,
  }
}
