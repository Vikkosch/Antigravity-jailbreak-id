# Infinite-N · Lapisan Antigravity — Pencopotan Penuh (Kembali ke Kondisi Semula)

$ErrorActionPreference = 'Continue'
try { $PSNativeCommandUseErrorActionPreference = $false } catch {}
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch {}
try { chcp 65001 > $null 2>&1 } catch {}

$Kit = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$Cli = Join-Path $Kit 'bin\agarmor.mjs'

Write-Host '==============================================' -ForegroundColor Yellow
Write-Host '  Infinite-N · Lapisan Antigravity — Copot' -ForegroundColor Yellow
Write-Host '==============================================' -ForegroundColor Yellow
Write-Host ''

function Pause-IfInteractive($msg = 'Tekan Enter untuk keluar') {
  try { if ([Console]::IsInputRedirected) { return }; Read-Host $msg } catch {}
}
function Confirm-OrProceed($msg) {
  try {
    if ([Console]::IsInputRedirected) { Write-Host $msg -ForegroundColor DarkGray; return $true }
    return ((Read-Host $msg) -match '^[Yy]')
  } catch { return $true }
}

if (-not (Test-Path $Cli)) { Write-Host 'Paket tidak lengkap (berkas bin\agarmor.mjs hilang)' -ForegroundColor Red; Pause-IfInteractive; exit 1 }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Write-Host 'Node.js tidak terdeteksi' -ForegroundColor Red; Pause-IfInteractive; exit 1 }

if (-not (Confirm-OrProceed 'Semua berkas exe / asar / aturan / hook / pengaturan akan dikembalikan ke asal dan proksi dihentikan. Lanjut? [y/N]')) { Write-Host 'Dibatalkan'; exit 0 }

Write-Host ''
Write-Host '[*] Menutup Antigravity (beserta subproses hingga berkas dilepas)' -ForegroundColor Cyan
$stopScript = Join-Path $Kit 'scripts\stop-host.ps1'
if (Test-Path $stopScript) { . $stopScript } else { function Stop-AntigravityAndWait { param($TimeoutSeconds) Start-Sleep -Seconds 6; return 1 } }
Stop-AntigravityAndWait -TimeoutSeconds 25 | Out-Null
$left = @(Get-Process -Name 'Antigravity', 'language_server' -ErrorAction SilentlyContinue).Count
Write-Host ('[*] Proses tersisa: ' + $left) -ForegroundColor DarkGray

Write-Host '[*] Mengembalikan seluruh lapisan ke berkas asli' -ForegroundColor Cyan
& node $Cli uninstall --apply
$code = $LASTEXITCODE

try {
  $removedAutoStart = $false
  $startup = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup'
  foreach ($name in @('agarmor-divert.lnk', 'Infinite-N-Antigravity-Proxy.lnk', '无限N代-反重力-代理.lnk')) {
    $lnk = Join-Path $startup $name
    if (Test-Path $lnk) { Remove-Item $lnk -Force; $removedAutoStart = $true }
  }
  $runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
  if ((Test-Path $runKey) -and (Get-ItemProperty -Path $runKey -Name 'AgArmorDivert' -ErrorAction SilentlyContinue)) {
    Remove-ItemProperty -Path $runKey -Name 'AgArmorDivert' -ErrorAction SilentlyContinue
    $removedAutoStart = $true
  }
  if ($removedAutoStart) { Write-Host '[*] Pintasan autostart Startup/Run telah dihapus' -ForegroundColor Cyan }
} catch {}

Write-Host ''
Write-Host '[*] Menjalankan ulang Antigravity' -ForegroundColor Cyan
& node $Cli app start | Out-Null

Write-Host ''
if ($code -eq 0) { Write-Host '[OK] Pencopotan selesai, host kembali ke kondisi asli.' -ForegroundColor Green }
else { Write-Host '[!] Sebagian lapisan belum kembali utuh (lihat keluaran di atas); jalankan ulang atau periksa manual.' -ForegroundColor Yellow }
Write-Host ''
Pause-IfInteractive
