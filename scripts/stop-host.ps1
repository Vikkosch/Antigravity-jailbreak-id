# 关闭 Antigravity 并**等到进程真的退出**（含子进程树）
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
    # taskkill 撞到"进程已随父树先死"会在 stderr 打 ERROR，而调用方
    # install.ps1 的 $ErrorActionPreference='Stop' 会把它当终止错误直接退出。
    # 这里临时降级并把输出整条吞掉，杀不掉就交给下面的轮询/调用方兜底。
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    foreach ($p in $procs) {
      if (-not (Get-Process -Id $p.Id -ErrorAction SilentlyContinue)) { continue }
      # /T = hentikan beserta pohon subproses; /F = paksa
      & taskkill.exe /F /T /PID $p.Id 2>&1 | Out-Null
    }
    $ErrorActionPreference = $prevEap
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
