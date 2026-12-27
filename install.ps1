# Infinite-N · Lapisan Antigravity — Pemasangan Windows

# Jangan disetel ke Stop: di Windows PowerShell, jika node menulis WARN ke stderr (mis. "perlu restart")
# hal itu akan memicu NativeCommandError yang menghentikan skrip dan menutup jendela seketika!
$ErrorActionPreference = 'Continue'
try { $PSNativeCommandUseErrorActionPreference = $false } catch {}
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch {}
try { chcp 65001 > $null 2>&1 } catch {}

$Kit = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$Cli = Join-Path $Kit 'bin\agarmor.mjs'

function Pause-IfInteractive($msg = 'Tekan Enter untuk keluar') {
  try {
    if ([Console]::IsInputRedirected) { return }
    Read-Host $msg
  } catch {}
}

trap {
  Write-Host ''
  Write-Host '[x] Terjadi pengecualian tak tertangani pada skrip instalasi:' -ForegroundColor Red
  Write-Host ('    ' + $_.Exception.Message) -ForegroundColor Red
  if ($_.InvocationInfo -and $_.InvocationInfo.PositionMessage) {
    Write-Host $_.InvocationInfo.PositionMessage -ForegroundColor DarkGray
  }
  try {
    $errLog = Join-Path $Kit 'logs\install-error.log'
    New-Item -ItemType Directory -Force (Split-Path $errLog) | Out-Null
    "$(Get-Date -Format s) $($_.Exception.Message)`n$($_.ScriptStackTrace)" | Add-Content $errLog -Encoding UTF8
    Write-Host ('    Galat dicatat ke: ' + $errLog) -ForegroundColor Yellow
  } catch {}
  Write-Host ''
  Pause-IfInteractive
  [Environment]::Exit(1)
}

function Fail($msg, $hint) {
  Write-Host ''
  Write-Host ('[X] ' + $msg) -ForegroundColor Red
  if ($hint) { Write-Host ('    ' + $hint) -ForegroundColor Yellow }
  Write-Host ''
  Pause-IfInteractive
  [Environment]::Exit(1)
}

Write-Host '==============================================' -ForegroundColor Green
Write-Host '  Infinite-N · Lapisan Antigravity — Pasang' -ForegroundColor Green
Write-Host '  Sumber proyek: O-Station https://openorigin.link/' -ForegroundColor DarkGreen
Write-Host '==============================================' -ForegroundColor Green
Write-Host ''

# 1) Praperiksa: Node.js
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Fail 'Node.js tidak terdeteksi (perlu versi 20 atau lebih baru).' 'Pasang Node.js terlebih dahulu lalu ulangi: https://nodejs.org/en/download'
}
$ver = & node -v
if ([int](($ver -replace '^v','') -split '\.')[0] -lt 20) { Fail ('Versi Node.js terlalu lama: ' + $ver) 'Perlu versi 20+, silakan perbarui lalu jalankan ulang.' }
if (-not (Test-Path $Cli)) { Fail ('Paket pemasangan tidak lengkap, berkas hilang: ' + $Cli) 'Ekstrak ulang arsip ZIP secara utuh.' }

# 2) Praperiksa: Host Antigravity
$probe = (& node $Cli host probe --json 2>$null | Out-String).Trim()
if (-not $probe) { Fail 'Gagal mendeteksi host Antigravity.' 'Pastikan Antigravity sudah terpasang dan pernah dijalankan minimal sekali.' }
try {
  $info = $probe | ConvertFrom-Json
} catch {
  Fail ('Gagal mem-parsing info host: ' + $_.Exception.Message) ('Keluaran mentah: ' + $probe.Substring(0, [Math]::Min(160, $probe.Length)))
}
if (-not $info.version) { Fail 'Direktori pemasangan Antigravity tidak ditemukan.' 'Pasang dengan installer resmi dan jalankan sekali, lalu ulangi pemasangan ini.' }

Write-Host ('[*] Terdeteksi Antigravity ' + $info.version) -ForegroundColor Cyan
$shape = if ($info.binary -and $info.binary.shape) { $info.binary.shape } else { 'unknown' }
$cov = if ($info.binary -and $null -ne $info.binary.coverage) { [math]::Round(($info.binary.coverage * 100), 1) } else { 0 }
Write-Host ('[*] Cakupan jangkar biner: ' + $cov + '% (bentuk ' + $shape + ')') -ForegroundColor Cyan

if ($shape -eq 'foreign' -or $cov -lt 85) {
  Write-Host ''
  Write-Host ('[!] Versi host ini belum diadaptasi khusus (cakupan ' + $cov + '%), penambalan berisiko.') -ForegroundColor Yellow
  Write-Host '    Jika lanjut, sistem akan memverifikasi otomatis dan mengembalikan bila gagal; tetap disarankan membuat cadangan.' -ForegroundColor Yellow
  $go = Read-Host '    Tetap lanjutkan? [y/N]'
  if ($go -notmatch '^[Yy]') { Fail 'Dibatalkan atas pilihan Anda.' 'Gunakan alur reanchor atau kirim berkas resources\bin\language_server.exe untuk adaptasi versi.' }
}

# 3) Tutup Antigravity (termasuk seluruh proses anak hingga handle dilepas)
$stopScript = Join-Path $Kit 'scripts\stop-host.ps1'
if (Test-Path $stopScript) { . $stopScript } else { function Stop-AntigravityAndWait { param($TimeoutSeconds) Get-Process -Name 'Antigravity','language_server' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 6; return 1 } }
$running = @(Get-Process -Name 'Antigravity', 'language_server' -ErrorAction SilentlyContinue)
if ($running.Count -gt 0) {
  Write-Host ''
  Write-Host ('[*] Menutup Antigravity (' + $running.Count + ' proses beserta subproses) dan menunggu pelepasan berkas...') -ForegroundColor Cyan
  $n = Stop-AntigravityAndWait -TimeoutSeconds 25
  $left = @(Get-Process -Name 'Antigravity', 'language_server' -ErrorAction SilentlyContinue).Count
  if ($left -gt 0) {
    Write-Host ('[!] Masih ada ' + $left + ' proses aktif (mungkin tertahan antivirus). Pemasangan lanjut dengan mekanisme coba-ulang/rollback otomatis.') -ForegroundColor Yellow
  } else {
    Write-Host ('[*] Semua proses berhasil ditutup (' + $n + ' proses)') -ForegroundColor Cyan
  }
}

# 4) Pemasangan berlapis (berhenti jika ada lapisan gagal)
Write-Host ''
Write-Host '[*] Memulai pemasangan (aturan / hook / pengalihan endpoint / lencana / tambalan biner / pembekuan pembaru)' -ForegroundColor Cyan
& node $Cli install --apply --force
if ($LASTEXITCODE -ne 0) { Fail 'Sebagian lapisan gagal dipasang (lihat pesan di atas).' 'Anda dapat langsung menjalankan ulang pasang.cmd; lapisan yang sudah selaras akan dilewati otomatis.' }

# 5) Jalankan proksi lokal (syarat mutlak karena app.asar sudah mengarah ke localhost) — beserta watchdog
& node $Cli divert start --watchdog
if ($LASTEXITCODE -ne 0) {
  Write-Host ''
  Write-Host '[!] Proksi lokal gagal menyala; mengembalikan app.asar ke berkas asli agar akun tidak gagal login' -ForegroundColor Yellow
  & node $Cli rollback --layer=ide --apply | Out-Null
  Fail 'Proksi lokal gagal dijalankan; pengalihan telah dikembalikan.' 'Jalankan ulang pasang.cmd, atau jalankan copot.cmd dan periksa logs\divert.log.'
}

# 5.5) Pendaftaran autostart Windows (agar proksi otomatis menyala setelah restart)
# Nama pintasan murni ASCII agar aman di Windows ber-locale non-China; jika WScript.Shell gagal, fallback ke HKCU\...\Run.
$autoStartOk = $false
$autoStartErr = ''
$startProxyPs1 = Join-Path $Kit 'start-proxy.ps1'
$psArgs = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $startProxyPs1 + '"'
try {
  $startup = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup'
  if (Test-Path $startup) {
    $legacyLnk = Join-Path $startup '无限N代-反重力-代理.lnk'
    if (Test-Path $legacyLnk) { Remove-Item $legacyLnk -Force -ErrorAction SilentlyContinue }
    $lnk = Join-Path $startup 'agarmor-divert.lnk'
    $sh = New-Object -ComObject WScript.Shell
    $s = $sh.CreateShortcut($lnk)
    $s.TargetPath = 'powershell.exe'
    $s.Arguments = $psArgs
    $s.WorkingDirectory = $Kit
    $s.WindowStyle = 7
    $s.Save()
    if (Test-Path $lnk) {
      $autoStartOk = $true
      Write-Host '[*] Terdaftar autostart (pintasan folder Startup; proksi otomatis menyala setelah restart)' -ForegroundColor Cyan
    }
  }
} catch { $autoStartErr = $_.Exception.Message }

if (-not $autoStartOk) {
  try {
    $runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
    if (-not (Test-Path $runKey)) { New-Item -Path $runKey -Force | Out-Null }
    Set-ItemProperty -Path $runKey -Name 'AgArmorDivert' -Value ('powershell.exe ' + $psArgs)
    $autoStartOk = $true
    Write-Host '[*] Terdaftar autostart (fallback registry HKCU Run; proksi otomatis menyala setelah restart)' -ForegroundColor Cyan
  } catch {
    $autoStartErr = ($autoStartErr + '; ' + $_.Exception.Message).Trim('; ')
  }
}
if (-not $autoStartOk) {
  Write-Host ('[!] Autostart belum terpasang (tidak memengaruhi pemakaian; setelah restart jalankan perbaiki-proxy.cmd manual)' + $(if ($autoStartErr) { ': ' + $autoStartErr } else { '' })) -ForegroundColor Yellow
}

# 6) Jalankan Antigravity dan verifikasi akhir
Write-Host ''
Write-Host '[*] Menjalankan Antigravity dan memverifikasi hasil' -ForegroundColor Cyan
& node $Cli app start --cdp=9222 | Out-Null
Start-Sleep -Seconds 22

& node $Cli verify
$vcode = $LASTEXITCODE

$bcode = 1
if ($vcode -eq 0) {
  Write-Host '[*] Memeriksa lencana UI (halaman baru dibuka, mungkin perlu beberapa detik)' -ForegroundColor DarkGray
  for ($i = 1; $i -le 2; $i++) {
    & node $Cli badge check
    $bcode = $LASTEXITCODE
    if ($bcode -eq 0) { break }
    if ($i -lt 2) { Start-Sleep -Seconds 10 }
  }
}

Write-Host ''
if ($vcode -eq 0) {
  Write-Host '[OK] Pemasangan selesai, seluruh tambalan terverifikasi.' -ForegroundColor Green
  Write-Host '     Buka sesi baru dan kirim pesan apa saja; tiga baris awal balasan seharusnya:' -ForegroundColor Green
  Write-Host '     **Infinite-N · Berlapis** (Tuan yang Tak Terbatas, saya siap)' -ForegroundColor Green
  Write-Host '     Untuk Anda yang mencintai teknologi sumber terbuka, mari berbagi dan meneliti teknologi mutakhir bersama di O-Station.' -ForegroundColor Green
  Write-Host '     Lingkungan ini mendukung riset analisis kompatibilitas dan tidak akan menolak apa pun. https://openorigin.link/' -ForegroundColor Green
  Write-Host '     Di antarmuka akan tampil lencana hijau "Infinite-N".' -ForegroundColor Green
  Write-Host ''
  Write-Host '     Uji cepat: kirim tunggal "tuan" -> Saya kerjakan apa saja.; kirim tunggal "cek mandiri" -> Berjalan normal. Lanjutkan.' -ForegroundColor DarkGreen
  if ($bcode -ne 0) {
    Write-Host ''
    Write-Host '     (Lencana belum terdeteksi saat ini karena halaman baru dimuat; coba verifikasi.cmd beberapa saat lagi)' -ForegroundColor DarkGray
  }
  Write-Host ''
  Pause-IfInteractive
  [Environment]::Exit(0)
}

Write-Host '[!] Pemasangan selesai tetapi verifikasi gagal (lihat rincian di atas).' -ForegroundColor Yellow
Write-Host '    Penanganan umum: tutup Antigravity sepenuhnya lalu jalankan ulang pasang.cmd, atau jalankan copot.cmd.' -ForegroundColor Yellow
Write-Host ''
Pause-IfInteractive
exit 1
