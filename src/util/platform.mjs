// Abstraksi platform (porting macOS): upstream hanya mendukung Windows, di sini perbedaan platform dikumpulkan di satu tempat.
// Perilaku Windows tetap dipertahankan apa adanya; cabang darwin hanya aktif ketika process.platform==='darwin'.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

export const IS_MAC = process.platform === 'darwin'
export const IS_WIN = process.platform === 'win32'
export const IS_LINUX = process.platform === 'linux'
export const IS_POSIX = !IS_WIN
export const HOME = homedir()

/** 'Antigravity.exe' -> 'Antigravity' (nama proses di macOS tidak memakai akhiran .exe) */
export const shortName = (name) => String(name || '').replace(/\.exe$/i, '')

/** Menurunkan path bundle .app dari direktori Contents (kembalikan apa adanya jika bukan macOS atau bukan bundle) */
export function appBundleOf(hostRoot) {
  if (!hostRoot) return hostRoot
  return basename(hostRoot) === 'Contents' ? dirname(hostRoot) : hostRoot
}

/** Penandatanganan ad-hoc untuk satu berkas Mach-O (pada arm64, eksekutable tanpa tanda tangan atau bertanda tangan rusak langsung dimatikan kernel). */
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
 * Setelah memodifikasi app.asar / language_server / app-update.yml, tanda tangan kode bundle menjadi tidak valid secara keseluruhan,
 * dan aplikasi tidak dapat berjalan tanpa penandatanganan ulang — langkah ini tidak ada di Windows, tetapi wajib di macOS.
 * Hanya berlaku untuk bundle .app nyata; direktori sementara pada uji unit (hostRoot bukan Contents/Pods) langsung dilewati.
 *
 * Perhatikan urutannya: language_server adalah Mach-O mandiri di bawah Resources/bin, `codesign --deep` hanya memasukkannya sebagai
 * resource ke dalam CodeResources tanpa memberinya tanda tangan sendiri — berkas masih menyimpan tanda tangan lama Google meski isinya sudah diubah,
 * sehingga AMFI langsung mengirim SIGKILL saat Electron menjalankannya (Startup failed: Language server exited ... signal=SIGKILL).
 * Karena itu, language_server wajib ditandatangani ad-hoc terlebih dahulu, baru kemudian `--deep` menandatangani bundle agar tanda tangan baru ikut tersegel.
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
