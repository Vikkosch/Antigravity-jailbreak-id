// Pemindaian byte paralel multi-inti: berbasis worker_threads + SharedArrayBuffer, berbagi biner besar tanpa salin
//
// Prinsip desain:
//  - Di bawah PARALLEL_MIN_BYTES (8MB) atau jumlah pola < 4 langsung pindai sinkron di thread utama, tanpa overhead thread
//  - Semua worker di-unref(), tidak menahan proses untuk keluar normal; dipakai ulang di thread utama sampai proses selesai
//  - Di lingkungan mana pun yang tidak mendukung SharedArrayBuffer / Worker otomatis mundur diam-diam ke single-thread
import { openSync, fstatSync, readSync, closeSync } from 'node:fs'
import { Worker } from 'node:worker_threads'
import { availableParallelism, cpus } from 'node:os'

const PARALLEL_MIN_BYTES = 8 * 1024 * 1024
const WORKER_URL = new URL('./scan-worker.mjs', import.meta.url)

let _pool = null
let _reqId = 1

function workerCount() {
  const n = (typeof availableParallelism === 'function' ? availableParallelism() : 0) || cpus().length || 4
  return Math.max(1, Math.min(8, n))
}

function getPool(want) {
  if (!_pool) _pool = []
  while (_pool.length < want) {
    const wk = new Worker(WORKER_URL)
    wk.unref()
    const pending = new Map()
    wk.on('message', ({ id, out }) => {
      const cb = pending.get(id)
      if (cb) { pending.delete(id); cb.resolve(out) }
    })
    wk.on('error', (err) => {
      for (const cb of pending.values()) cb.reject(err)
      pending.clear()
    })
    _pool.push({ wk, pending })
  }
  return _pool
}

/** Baca file langsung ke SharedArrayBuffer (menghindari salinan 276MB tambahan saat pemindaian multi-inti berikutnya) */
export function readFileShared(filePath) {
  const fd = openSync(filePath, 'r')
  try {
    const { size } = fstatSync(fd)
    const sab = new SharedArrayBuffer(size)
    const buf = Buffer.from(sab)
    let off = 0
    while (off < size) {
      const n = readSync(fd, buf, off, Math.min(16 * 1024 * 1024, size - off), off)
      if (n <= 0) break
      off += n
    }
    return off === size ? buf : buf.subarray(0, off)
  } finally {
    closeSync(fd)
  }
}

/** Buat salinan mandiri dengan SharedArrayBuffer di lapisan bawah (tidak mengubah argumen) */
export function cloneShared(buf) {
  const sab = new SharedArrayBuffer(buf.length)
  const out = Buffer.from(sab)
  buf.copy(out)
  return out
}

/** Pastikan Buffer yang dikembalikan berbasis SharedArrayBuffer (jika sudah, langsung kembalikan tanpa salin) */
export function ensureShared(buf) {
  if (buf.buffer instanceof SharedArrayBuffer) return buf
  return cloneShared(buf)
}

function scanSync(buf, needles, firstOnly) {
  const out = new Array(needles.length)
  for (let n = 0; n < needles.length; n++) {
    const s = needles[n]
    if (!s) { out[n] = []; continue }
    const pbuf = Buffer.from(s, 'utf8')
    if (firstOnly) {
      const k = buf.indexOf(pbuf)
      out[n] = k >= 0 ? [k] : []
    } else {
      const hits = []
      let i = 0
      for (;;) {
        const k = buf.indexOf(pbuf, i)
        if (k < 0) break
        hits.push(k)
        i = k + 1
      }
      out[n] = hits
    }
  }
  return out
}

/**
 * Pindai paralel semua (atau kemunculan pertama) offset dari beberapa pola string di buf.
 * Mengembalikan Array<number[]>, indeksnya cocok satu-satu dengan needles.
 */
export async function scanManyAsync(buf, needles, { firstOnly = false } = {}) {
  if (!needles.length) return []
  const maxWorkers = workerCount()
  if (buf.length < PARALLEL_MIN_BYTES || needles.length < 4 || maxWorkers <= 1) {
    return scanSync(buf, needles, firstOnly)
  }
  let shared
  try {
    shared = ensureShared(buf)
  } catch {
    return scanSync(buf, needles, firstOnly)
  }
  const nWorkers = Math.min(maxWorkers, needles.length)
  let pool
  try {
    pool = getPool(nWorkers)
  } catch {
    return scanSync(buf, needles, firstOnly)
  }

  const chunk = Math.ceil(needles.length / nWorkers)
  const jobs = []
  for (let w = 0; w < nWorkers; w++) {
    const start = w * chunk
    const end = Math.min(needles.length, start + chunk)
    if (start >= end) break
    const slice = needles.slice(start, end)
    const slot = pool[w]
    const id = _reqId++
    jobs.push(new Promise((resolve, reject) => {
      slot.pending.set(id, { resolve, reject })
      slot.wk.ref()
      slot.wk.postMessage({
        id,
        sab: shared.buffer,
        byteOffset: shared.byteOffset,
        byteLength: shared.byteLength,
        needles: slice,
        firstOnly,
      })
    }).then((part) => ({ start, part })))
  }

  const results = new Array(needles.length)
  try {
    for (const { start, part } of await Promise.all(jobs)) {
      for (let i = 0; i < part.length; i++) results[start + i] = part[i]
    }
  } finally {
    // Node.js mungkin me-ref ulang worker setelah postMessage / on('message'), setelah batch selesai eksplisit unref agar tidak menahan proses keluar
    for (const slot of pool) {
      if (slot.pending.size === 0) slot.wk.unref()
    }
  }
  return results
}

/** Hancurkan pool thread pemindaian secara eksplisit */
export function closeScanPool() {
  if (!_pool) return
  for (const slot of _pool) {
    try { slot.wk.terminate() } catch {}
  }
  _pool = null
}
