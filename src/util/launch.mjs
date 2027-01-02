// Jalankan host: wajib melalui WMI Create.
// Jebakan: subproses GUI yang dijalankan dengan Start-Process dari sesi ini (satu pwsh berumur pendek per perintah)
// akan ikut terbunuh saat tugas konsol selesai, tampak sebagai "aplikasi keluar diam-diam, main.log tidak tertulis".
// macOS tidak punya jebakan ini: `open -a <bundle> --args ...` dijalankan melalui launchd, proses terlepas dari terminal.
import { execFileSync, spawn } from 'node:child_process'
import { IS_MAC, IS_LINUX, shortName } from './platform.mjs'
import { parseTasklistCsv } from '../probe/alive.mjs'

/** Susun literal kutip tunggal PowerShell untuk Win32_Process Create, mencegah galat sintaks jika path mengandung kutip tunggal */
export function buildPsLaunchCommand(exePath, extraArgs = []) {
  const line = ['"' + exePath + '"', ...extraArgs].join(' ')
  const escaped = line.replace(/'/g, "''")
  return `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${escaped}' }; if ($r.ReturnValue -eq 0) { $r.ProcessId }`
}

export function launchApp(exePath, extraArgs = []) {
  if (IS_MAC) {
    // exePath bisa berupa .app bundle, atau juga sampai ke Contents/MacOS/Antigravity; satukan ke bundle
    const i = exePath.indexOf('.app/')
    const bundle = i >= 0 ? exePath.slice(0, i + 4) : exePath
    execFileSync('open', ['-a', bundle, '--args', ...extraArgs], { encoding: 'utf8', timeout: 30000 })
    let pid = null
    try { pid = Number(execFileSync('pgrep', ['-x', 'Antigravity'], { encoding: 'utf8', timeout: 10000 }).trim().split(/\s+/)[0]) || null } catch {}
    return { pid }
  }
  if (IS_LINUX) {
    const child = spawn(exePath, extraArgs, { detached: true, stdio: 'ignore' })
    child.unref()
    return { pid: child.pid || null }
  }
  const args = ['-NoProfile', '-NonInteractive', '-Command', buildPsLaunchCommand(exePath, extraArgs)]
  const out = execFileSync('powershell.exe', args, { encoding: 'utf8', timeout: 30000, windowsHide: true }).trim()
  return { pid: Number(out) || null }
}

export function isRunning(name = 'Antigravity.exe') {
  if (IS_MAC || IS_LINUX) {
    try {
      const out = execFileSync('pgrep', [IS_LINUX ? '-fi' : '-x', shortName(name)], { encoding: 'utf8', timeout: 10000 }).trim()
      return Boolean(out)
    } catch { return false }
  }
  try {
    const out = execFileSync('tasklist', ['/FI', `IMAGENAME eq ${name}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true })
    return parseTasklistCsv(out, name)
  } catch { return false }
}

export function killApp(names = ['Antigravity.exe', 'language_server.exe']) {
  for (const n of names) {
    if (IS_MAC || IS_LINUX) {
      try { execFileSync('pkill', [IS_LINUX ? '-fi' : '-x', shortName(n)], { stdio: 'ignore' }) } catch {}
    } else {
      try { execFileSync('taskkill', ['/IM', n, '/F'], { stdio: 'ignore', windowsHide: true }) } catch {}
    }
  }
}
