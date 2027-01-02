// Abstraksi platform (port macOS): upstream hanya mendukung Windows, di sini perbedaan platform disatukan di satu tempat.
// Perilaku Windows dibiarkan apa adanya; cabang darwin hanya aktif saat process.platform==='darwin'.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

export const IS_MAC = process.platform === 'darwin'
export const IS_WIN = process.platform === 'win32'
export const IS_LINUX = process.platform === 'linux'
export const IS_ANDROID = process.platform === 'android'
export const IS_LINUX_LIKE = IS_LINUX || IS_ANDROID
export const IS_POSIX = !IS_WIN
export const HOME = homedir()

/** 'Antigravity.exe' -> 'Antigravity' (nama proses macOS tidak memakai akhiran .exe) */
export const shortName = (name) => String(name || '').replace(/\.exe$/i, '')

/** Turunkan path bundle .app dari direktori Contents (kembalikan apa adanya jika bukan mac atau bukan bundle) */
export function appBundleOf(hostRoot) {
  if (!hostRoot) return hostRoot
  return basename(hostRoot) === 'Contents' ? dirname(hostRoot) : hostRoot
}

/** Tanda tangan ad-hoc untuk satu file Mach-O (di arm64, file eksekusi tanpa tanda tangan atau tanda tangan rusak langsung dimatikan kernel). */
export function adhocSignFile(file) {
  if (!IS_MAC || !file) return { ok: false, skipped: true }
  try {
    execFileSync('codesign', ['--force', '--sign', '-', file], { stdio: 'ignore', timeout: 120000 })
    return { ok: true }
  } catch (e) {
    return { ok: false, err: e.message }
  }
}

/**
 * Setelah memodifikasi app.asar / language_server / app-update.yml, tanda tangan kode bundle rusak seluruhnya;
 * tanpa menandatangani ulang aplikasi tidak akan bisa jalan — langkah ini tidak ada di Windows, dan wajib di macOS.
 * Hanya berlaku untuk bundle .app asli; direktori sementara di unit test (hostRoot bukan Contents/Pods) langsung dilewati.
 *
 * Perhatikan urutannya: language_server adalah Mach-O mandiri di bawah Resources/bin, `codesign --deep` hanya memasukkannya sebagai
 * resource ke CodeResources dan tidak menandatanganinya sendiri — file masih menyimpan tanda tangan lama Google padahal isinya sudah berubah,
 * AMFI langsung SIGKILL saat Electron spawn (Startup failed: Language server exited ... signal=SIGKILL).
 * Karena itu harus ditandatangani ad-hoc terpisah dulu, baru --deep menandatangani bundle untuk menyegel tanda tangan baru.
 */
export function signAppBundle(cfg) {
  if (!IS_MAC || !cfg?.hostRoot) return { ok: false, skipped: true }
  const bundle = appBundleOf(cfg.hostRoot)
  if (!bundle.endsWith('.app')) return { ok: false, skipped: true }
  if (!existsSync(join(bundle, 'Contents', 'MacOS'))) return { ok: false, skipped: true }
  if (cfg.binaryPath && existsSync(cfg.binaryPath)) {
    const ls = adhocSignFile(cfg.binaryPath)
    if (!ls.ok) return { ok: false, bundle, err: 'Gagal menandatangani language_server secara terpisah: ' + ls.err }
  }
  try {
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle], { stdio: 'ignore', timeout: 300000 })
    return { ok: true, bundle }
  } catch (e) {
    return { ok: false, bundle, err: e.message }
  }
}
