// Repack app.asar: simpul unpacked disalin apa adanya, hanya isi utama diberi offset, dan integrity berkas termodifikasi dihitung ulang.
//
// Aturan mutlak (review S1/S2):
//  - Selalu mulai dari berkas asli, jangan repack di atas hasil repack sebelumnya
//  - Entri unpacked tidak diberi offset dan tidak menyalin payload (payload tinggal di app.asar.unpacked/)
//  - Setelah ditulis wajib lolos 4 pemeriksaan host verify, kalau tidak jangan simpan ke disk
import { createHash } from 'node:crypto'
import { AsarError } from './read.mjs'

const ALIGN = 4
const align4 = (n) => Math.ceil(n / ALIGN) * ALIGN

/** Integrity per blok (memakai blockSize asli) — lebih presisi daripada membuang blok penuh */
export function integrityOf(data, blockSize = 4194304) {
  const bs = blockSize > 0 ? blockSize : 4194304
  const blocks = []
  for (let i = 0; i < data.length; i += bs) {
    blocks.push(createHash('sha256').update(data.subarray(i, i + bs)).digest('hex'))
  }
  if (!blocks.length) blocks.push(createHash('sha256').update(Buffer.alloc(0)).digest('hex'))
  return {
    algorithm: 'SHA256',
    hash: createHash('sha256').update(data).digest('hex'),
    blockSize: bs,
    blocks,
  }
}

/** Bangun pohon dari tabel entri. overrides: path -> Buffer (konten ditulis ulang) */
export function buildTree(asar, overrides = new Map()) {
  const tree = { files: {} }
  const placed = []
  const byPath = new Map(asar.entries.map((e) => [e.path, e]))
  const paths = [...byPath.keys()].sort()

  for (const path of paths) {
    const e = byPath.get(path)
    const parts = path.split('/').filter(Boolean)
    let dir = tree
    for (let i = 0; i < parts.length - 1; i++) {
      dir.files[parts[i]] ||= { files: {} }
      dir = dir.files[parts[i]]
    }
    const leaf = parts[parts.length - 1]

    if (e.unpacked) {
      // Salin apa adanya: pertahankan size / unpacked / executable / integrity
      const node = { size: e.size, unpacked: true }
      if (e.executable) node.executable = true
      if (e.integrity) node.integrity = e.integrity
      dir.files[leaf] = node
      continue
    }

    const body = overrides.has(path) ? overrides.get(path) : readBody(asar, e)
    const node = { size: body.length }
    if (e.executable) node.executable = true
    // Fidelitas integrity: yang diubah dihitung ulang dengan blockSize asli, yang tidak diubah dibawa apa adanya
    if (overrides.has(path)) node.integrity = integrityOf(body, e.integrity?.blockSize)
    else if (e.integrity) node.integrity = e.integrity
    dir.files[leaf] = node
    placed.push({ leaf: node, body })
  }
  return { tree, placed }
}

function readBody(asar, e) {
  const start = asar.dataStart + e.offset
  return asar.buf.subarray(start, start + e.size)
}

/** Pack: kembalikan Buffer. Urutan placed adalah urutan segmen data (sudah diurutkan berdasarkan path) */
export function packAsar(asar, overrides = new Map()) {
  const { tree, placed } = buildTree(asar, overrides)
  let cursor = 0
  for (const p of placed) {
    cursor = align4(cursor)
    p.leaf.offset = String(cursor)
    cursor += p.body.length
  }
  const json = JSON.stringify(tree)
  const jsonLen = Buffer.byteLength(json)
  const payloadAligned = align4(4 + jsonLen)
  const headerTotal = payloadAligned + 4
  const dataStart = 8 + headerTotal
  const total = align4(dataStart + cursor)
  const out = Buffer.alloc(total, 0)
  out.writeUInt32LE(4, 0)
  out.writeUInt32LE(headerTotal, 4)
  out.writeUInt32LE(payloadAligned, 8)
  out.writeUInt32LE(jsonLen, 12)
  out.write(json, 16, 'utf8')
  let c = 0
  for (const p of placed) {
    c = align4(c)
    p.body.copy(out, dataStart + c)
    c += p.body.length
  }
  return { buf: out, packedCount: placed.length, unpackedCount: asar.unpacked.length, dataStart }
}

export function assertCanPack(asar) {
  if (!asar?.header || !asar?.entries?.length) throw new AsarError('nothing-to-pack')
  if (asar.unpacked.some((e) => e.offset !== null)) throw new AsarError('unpacked-has-offset')
}
