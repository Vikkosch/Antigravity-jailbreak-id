// Pembacaan app.asar: hanya membaca dan mem-parse header, tidak pernah mengubah berkas.
//
// Tata letak (diuji langsung pada 2.36.0; sama dengan implementasi referensi, ditambah pemeriksaan konsistensi):
//   u32@0 = 4 (header pickle)
//   u32@4 = headerTotal
//   u32@8 = payloadAligned
//   u32@12 = jsonLen
//   json@16 (selaras 4 byte di bagian akhir) · awal segmen data = 8 + headerTotal
//   entri unpacked hanya punya size/unpacked/integrity, tanpa offset, isinya ada di app.asar.unpacked/
import { readFileSync } from 'node:fs'

const ALIGN = 4
const align4 = (n) => Math.ceil(n / ALIGN) * ALIGN

export class AsarError extends Error {}

function withNoAsar(fn) {
  const had = Object.prototype.hasOwnProperty.call(process, 'noAsar')
  const prev = process.noAsar
  process.noAsar = true
  try {
    return fn()
  } finally {
    try {
      if (had) process.noAsar = prev
      else delete process.noAsar
    } catch {
      process.noAsar = Boolean(prev)
    }
  }
}

export function openAsar(path, { fsImpl = null } = {}) {
  const read = fsImpl?.readFileSync || readFileSync
  const buf = withNoAsar(() => read(path))
  if (buf.length < 16) throw new AsarError('too-small')
  if (buf.readUInt32LE(0) !== 4) throw new AsarError('bad-magic')
  const headerTotal = buf.readUInt32LE(4)
  const payloadAligned = buf.readUInt32LE(8)
  const jsonLen = buf.readUInt32LE(12)

  // Tiga pemeriksaan konsistensi: JSON muat di buffer, headerTotal sama dengan align4(4+jsonLen)+4, payloadAligned sama dengan align4(4+jsonLen)
  const problems = []
  if (16 + jsonLen > buf.length) problems.push('json-overruns')
  if (headerTotal !== align4(4 + jsonLen) + 4) problems.push('headerTotal-mismatch')
  if (payloadAligned !== align4(4 + jsonLen)) problems.push('payloadAligned-mismatch')
  const dataStart = 8 + headerTotal
  if (dataStart > buf.length) problems.push('dataStart-overruns')
  if (problems.length) throw new AsarError('header-inconsistent:' + problems.join(','))

  const header = JSON.parse(buf.subarray(16, 16 + jsonLen).toString('utf8'))
  const entries = []
  walk(header, '', entries)

  return {
    path, buf, header, entries, dataStart, jsonLen, headerTotal, payloadAligned,
    size: buf.length,
    packed: entries.filter((e) => !e.unpacked),
    unpacked: entries.filter((e) => e.unpacked),
  }
}

function walk(node, prefix, out) {
  for (const [name, child] of Object.entries(node.files || {})) {
    const path = prefix + '/' + name
    if (child.files) { walk(child, path, out); continue }
    out.push({
      path, size: Number(child.size), unpacked: Boolean(child.unpacked),
      executable: Boolean(child.executable),
      offset: child.offset === undefined ? null : Number(child.offset),
      integrity: child.integrity || null,
    })
  }
}

export function readEntry(asar, path) {
  const e = asar.entries.find((x) => x.path === path)
  if (!e) return null
  if (e.unpacked) return null
  const start = asar.dataStart + e.offset
  return asar.buf.subarray(start, start + e.size)
}

export function findByContent(asar, needles, { maxBytes = 1 << 20, maxCandidates = 2 } = {}) {
  const hits = []
  for (const e of asar.packed) {
    if (e.size > maxBytes) continue
    const body = readEntry(asar, e.path)
    if (!body) continue
    if (needles.every((n) => body.includes(Buffer.from(n, 'utf8')))) hits.push(e.path)
    if (hits.length > maxCandidates) break
  }
  return hits
}
