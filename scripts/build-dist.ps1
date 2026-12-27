# Infinite-N · Lapisan Antigravity (Edisi Bahasa Indonesia) — Pembuat Paket Rilis Terverifikasi
#
# Pengaman bawaan:
#   1) Pengecualian direktori runtime memakai jalur absolut tingkat atas (tidak merusak src\state\).
#   2) Rekonsiliasi jumlah berkas (seharusnya N vs aktual N); bila kurang langsung gagal.
#   3) Otomatis memastikan seluruh .ps1 memakai UTF-8 with BOM (wajib untuk Windows PowerShell 5.1).
#   4) Uji asap resolusi modul (node bin/agarmor.mjs probe bank) dari salinan ekstrak sebelum di-zip.
#
# Pemakaian: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-dist.ps1 [-Version 3.1.1]

param(
  [string]$Version = ''
)

$ErrorActionPreference = 'Stop'
$KitRoot = Split-Path -Parent $PSScriptRoot
$OutDir  = Split-Path -Parent $KitRoot
if (-not $Version) {
  $pkg = Get-Content (Join-Path $KitRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  $Version = $pkg.version
}
$Name   = 'Antigravity-Armor-ID'
$Stage  = Join-Path $env:TEMP ('agarmor-dist-id-' + [guid]::NewGuid().ToString('N').Substring(0,8))
$ZipName = "Antigravity-Armor-Break-v$Version-id.zip"
$ZipPath = Join-Path $OutDir $ZipName

$ExcludeDirs = @(
  (Join-Path $KitRoot '.git'),
  (Join-Path $KitRoot 'state'),
  (Join-Path $KitRoot 'logs'),
  (Join-Path $KitRoot 'dist'),
  (Join-Path $KitRoot 'node_modules')
) | Where-Object { Test-Path $_ }

function Say($m, $c = 'Gray') { Write-Host $m -ForegroundColor $c }

Say "Membangun $Name v$Version" 'Green'
Say "Repositori: $KitRoot"
Say "Sementara : $Stage"

# ── 1) Salin berkas ke staging ─────────────────────────────────────────
New-Item -ItemType Directory -Path (Join-Path $Stage $Name) -Force | Out-Null
$robo = @($KitRoot, (Join-Path $Stage $Name), '/MIR', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/XF', '*.log', '*.bak')
if ($ExcludeDirs.Count) { $robo += @('/XD') + $ExcludeDirs }
& robocopy @robo | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy gagal (exit $LASTEXITCODE)" }
New-Item -ItemType Directory -Force (Join-Path $Stage "$Name\state"), (Join-Path $Stage "$Name\logs") | Out-Null

# ── 2) Rekonsiliasi berkas ─────────────────────────────────────────────
$KitFull = (Get-Item $KitRoot).FullName
$PkgFull = (Get-Item (Join-Path $Stage $Name)).FullName
$relList = Get-ChildItem $KitFull -Recurse -File -Force |
  ForEach-Object { $_.FullName.Substring($KitFull.Length).TrimStart('\') } |
  Where-Object { $_ -notmatch '^(state|logs|dist|node_modules|\.git)\\' -and $_ -notmatch '\.(log|bak)$' }
$pkgList = Get-ChildItem $PkgFull -Recurse -File -Force |
  ForEach-Object { $_.FullName.Substring($PkgFull.Length).TrimStart('\') }
$missing = @($relList | Where-Object { $pkgList -notcontains $_ })

Say ("Rekonsiliasi: seharusnya {0} berkas / aktual {1} berkas" -f $relList.Count, $pkgList.Count)
if ($missing.Count -gt 0) {
  Say ("[X] Kurang {0} berkas dalam paket:" -f $missing.Count) 'Red'
  $missing | Select-Object -First 15 | ForEach-Object { Say ("    " + $_) 'Red' }
  throw 'Paket tidak lengkap, pembuatan arsip dibatalkan'
}

$mustHave = @('src\state', 'src\cli', 'src\layers', 'src\host', 'src\probe', 'src\util', 'src\hud',
              'assets\hooks', 'assets\frames', 'profiles\hosts', 'bin', 'tests',
              'install.ps1', 'install.sh', 'uninstall.sh', 'start-proxy.sh', 'MACOS.md',
              'install-linux.sh', 'uninstall-linux.sh', 'LINUX.md',
              'pasang.cmd', 'copot.cmd', 'verifikasi.cmd', 'perbaiki-proxy.cmd',
              'README.md', 'PANDUAN.md', 'LICENSE', 'LICENSE.id.md', 'agarmor.config.json')
foreach ($p in $mustHave) {
  if (-not (Test-Path (Join-Path $Stage "$Name\$p"))) { throw "Jalur wajib tidak ditemukan: $p" }
}
Say 'Jalur wajib: lengkap semua' 'Green'

# ── 2.5) Wajib UTF-8 with BOM untuk semua .ps1 ─────────────────────────
$ps1 = @(Get-ChildItem (Join-Path $Stage $Name) -Recurse -File -Filter *.ps1)
$fixedBom = 0
$utf8Bom = New-Object System.Text.UTF8Encoding($true)
foreach ($f in $ps1) {
  $bytes = [System.IO.File]::ReadAllBytes($f.FullName)
  $hasBom = $bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF
  if (-not $hasBom) {
    $text = [System.Text.Encoding]::UTF8.GetString($bytes)
    [System.IO.File]::WriteAllText($f.FullName, $text, $utf8Bom)
    $fixedBom++
  }
}
Say ("Pemeriksaan BOM .ps1: {0} berkas, diperbaiki {1} berkas" -f $ps1.Count, $fixedBom) 'Green'
foreach ($f in $ps1) {
  $b = [System.IO.File]::ReadAllBytes($f.FullName)
  if (-not ($b.Length -ge 3 -and $b[0] -eq 0xEF -and $b[1] -eq 0xBB -and $b[2] -eq 0xBF)) {
    throw ("Berkas .ps1 tetap tidak memiliki BOM: " + $f.Name)
  }
}

# ── 3) Uji asap resolusi modul ─────────────────────────────────────────
$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) {
  $prev = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  $smoke = (& node (Join-Path $Stage "$Name\bin\agarmor.mjs") probe bank 2>&1 | Out-String)
  $smokeCode = $LASTEXITCODE
  $ErrorActionPreference = $prev
  if ($smoke -match 'ERR_MODULE_NOT_FOUND|Cannot find module|Cannot find package') {
    Say '[X] Uji asap gagal: ada modul yang tidak terpecahkan' 'Red'
    Say $smoke.Trim() 'Red'
    throw 'Pembuatan paket ditolak'
  }
  if ($smokeCode -ne 0) {
    Say ('[X] Uji asap gagal: kode keluar probe bank = ' + $smokeCode) 'Red'
    Say $smoke.Trim() 'Red'
    throw 'Pembuatan paket ditolak'
  }
  Say 'Uji asap: seluruh modul terpecahkan (probe bank lulus)' 'Green'
} else {
  Say '[!] Node.js tidak terdeteksi, uji asap dilewati' 'Yellow'
}

# ── 4) Kemas ZIP (mempertahankan bit eksekusi +x untuk .sh di macOS) ───
if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }
$py = Get-Command python -ErrorAction SilentlyContinue
if ($py) {
  $pyCode = @'
import os, sys, zipfile
stage, name, zip_path = sys.argv[1], sys.argv[2], sys.argv[3]
root = os.path.join(stage, name)
with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for dirpath, dirnames, filenames in os.walk(root):
        rel_dir = os.path.relpath(dirpath, stage).replace('\\', '/')
        if not filenames and not dirnames:
            zi = zipfile.ZipInfo(rel_dir + '/')
            zi.create_system = 3
            zi.external_attr = (0o40755 << 16) | 0x10
            zf.writestr(zi, '')
        for fn in filenames:
            full = os.path.join(dirpath, fn)
            arc = os.path.relpath(full, stage).replace('\\', '/')
            zi = zipfile.ZipInfo.from_file(full, arc)
            zi.create_system = 3
            mode = 0o100755 if fn.endswith('.sh') else 0o100644
            zi.external_attr = (mode << 16)
            with open(full, 'rb') as f:
                zf.writestr(zi, f.read(), compress_type=zipfile.ZIP_DEFLATED)
'@
  $pyCode | & python - $Stage $Name $ZipPath
  if ($LASTEXITCODE -ne 0) { throw "Pengemasan zipfile Python gagal (exit $LASTEXITCODE)" }
} else {
  Compress-Archive -Path (Join-Path $Stage $Name) -DestinationPath $ZipPath -CompressionLevel Optimal
}
$mb = [math]::Round((Get-Item $ZipPath).Length / 1MB, 2)
Say ("[OK] Paket selesai: {0} ({1} MB, {2} berkas)" -f $ZipPath, $mb, $pkgList.Count) 'Green'
Remove-Item $Stage -Recurse -Force -ErrorAction SilentlyContinue
