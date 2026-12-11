# Hentikan Antigravity dan tunggu hingga proses benar-benar keluar (termasuk pohon subproses)
#
# Latar belakang: sebelumnya hanya memakai Stop-Process -Force + jeda 3 detik. Subproses Electron
# (seperti language_server.exe) sering melepas file handle exe beberapa detik setelah proses utama berakhir,
# sehingga penulisan lapisan binary langsung terkena "locked" dan meninggalkan language_server.exe tanpa patch.
# Sekarang: taskkill /F /T menghentikan seluruh pohon proses, lalu melakukan polling hingga proses benar-benar hilang (maks. 25 detik).

function Stop-AntigravityAndWait {
  param(
    [int]$TimeoutSeconds = 25,
    [string[]]$Names = @('Antigravity', 'language_server')
  )
  $killed = 0
  foreach ($n in $Names) {
    $procs = @(Get-Process -Name $n -ErrorAction SilentlyContinue)
    if ($procs.Count -eq 0) { continue }
    $killed += $procs.Count
    foreach ($p in $procs) {
      # /T = hentikan beserta pohon subproses; /F = paksa
      & taskkill.exe /F /T /PID $p.Id 2>$null | Out-Null
    }
  }
  if ($killed -eq 0) { return 0 }

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    $left = 0
    foreach ($n in $Names) {
      $left += @(Get-Process -Name $n -ErrorAction SilentlyContinue).Count
    }
    if ($left -eq 0) { return $killed }
    Start-Sleep -Milliseconds 400
  }
  # Tetap kembalikan saat timeout agar pemanggil yang memutuskan (lapisan binary masih punya fallback locked)
  return $killed
}
