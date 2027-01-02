# Checklist rilis fork Bahasa Indonesia (vX.Y.Z-id) — aman & satu perintah.
# Pemakaian:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\release-id.ps1 -Version 3.6.0 -Push -Release
#   Tambahkan -DryRun untuk simulasi tanpa commit/tag/push/upload.
param(
  [Parameter(Mandatory=$true)][string]$Version,
  [string]$Tag = '',
  [switch]$Push,
  [switch]$Release,
  [switch]$SkipTests,
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$KitRoot = Split-Path -Parent $PSScriptRoot
if (-not $Tag) { $Tag = "v$Version-id" }
$IdVer = "v$Version-id"
$OutZip = Join-Path (Split-Path -Parent $KitRoot) "Antigravity-Armor-Break-$IdVer.zip"

function Say($m, $c='Gray') { Write-Host $m -ForegroundColor $c }

Say "=== Rilis $IdVer ===" 'Green'
# 1) Update versi package.json + dokumen
$pkgPath = Join-Path $KitRoot 'package.json'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$pkgText = [IO.File]::ReadAllText($pkgPath, [Text.Encoding]::UTF8)
$pkgText = [regex]::Replace($pkgText, '("version":\s*")[^"]+(")', "`${1}$Version`${2}")
if (-not $DryRun) { [IO.File]::WriteAllText($pkgPath, $pkgText, $utf8NoBom) }
foreach ($rel in @('README.md', 'PANDUAN.md', 'backup\terjemahan-dan-penolakan.md')) {
  $p = Join-Path $KitRoot $rel
  if (Test-Path $p) {
    $t = [IO.File]::ReadAllText($p, [Text.Encoding]::UTF8)
    $t = [regex]::Replace($t, 'v\d+\.\d+\.\d+(?:\.\d+)?-id', $IdVer)
    if (-not $DryRun) { [IO.File]::WriteAllText($p, $t, $utf8NoBom) }
  }
}
Say "[1/5] Versi $IdVer disiapkan." 'Cyan'

# 2) Test gate
if (-not $SkipTests) {
  Push-Location $KitRoot
  try {
    & npm test
    if ($LASTEXITCODE -ne 0) { throw "npm test gagal (exit $LASTEXITCODE)" }
    & node bin/agarmor.mjs selftest
    if ($LASTEXITCODE -ne 0) { throw "selftest gagal (exit $LASTEXITCODE)" }
  } finally { Pop-Location }
  Say '[2/5] npm test + selftest LULUS.' 'Cyan'
} else { Say '[2/5] Test dilewati (-SkipTests).' 'Yellow' }

# 3) Build ZIP
if (-not $DryRun) {
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'build-dist.ps1') -Version $Version
  if ($LASTEXITCODE -ne 0) { throw "build-dist gagal (exit $LASTEXITCODE)" }
}
Say "[3/5] ZIP siap: $OutZip" 'Cyan'

# 4) Commit + tag/push
Push-Location $KitRoot
try {
  if (-not $DryRun) {
    & git add -A
    $hasDiff = (& git status --porcelain)
    if ($hasDiff) {
      & git commit -m "chore(release): $IdVer"
      if ($LASTEXITCODE -ne 0) { throw "git commit gagal" }
    }
    & git tag -f $Tag
    if ($LASTEXITCODE -ne 0) { throw "git tag gagal" }
  }
  if ($Push -and -not $DryRun) {
    $envFile = Join-Path (Split-Path -Parent $KitRoot) '.env.local'
    $token = ''
    if (Test-Path $envFile) {
      $token = ((Get-Content $envFile | Where-Object { $_ -match '^GITHUB_TOKEN=' } | Select-Object -First 1) -replace '^GITHUB_TOKEN=','').Trim().Trim('"').Trim("'")
    }
    if (-not $token) { $token = $env:GITHUB_TOKEN }
    if (-not $token) { throw 'Token GitHub tidak ditemukan (.env.local GITHUB_TOKEN atau env GITHUB_TOKEN)' }
    $basic = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("x-access-token:$token"))
    & git -c credential.helper= -c "http.https://github.com/.extraheader=Authorization: Basic $basic" push origin main
    if ($LASTEXITCODE -ne 0) { throw "push main gagal" }
    & git -c credential.helper= -c "http.https://github.com/.extraheader=Authorization: Basic $basic" push -f origin $Tag
    if ($LASTEXITCODE -ne 0) { throw "push tag gagal" }
    Say "[4/5] main + tag $Tag ter-push." 'Cyan'

    if ($Release) {
      $repo = 'Vikkosch/Antigravity-jailbreak-id'
      $headers = @{ Authorization = "Bearer $token"; Accept = 'application/vnd.github+json'; 'User-Agent' = 'agarmor-release-id' }
      try {
        $rel = Invoke-RestMethod -Uri "https://api.github.com/repos/$repo/releases/tags/$Tag" -Headers $headers
      } catch {
        $body = @{ tag_name = $Tag; name = "Infinite-N Antigravity Armor $IdVer"; draft = $false; prerelease = $false } | ConvertTo-Json
        $rel = Invoke-RestMethod -Method Post -Uri "https://api.github.com/repos/$repo/releases" -Headers $headers -Body $body -ContentType 'application/json'
      }
      $zipName = Split-Path -Leaf $OutZip
      foreach ($a in $rel.assets) {
        if ($a.name -eq $zipName) { Invoke-RestMethod -Method Delete -Uri ("https://api.github.com/repos/$repo/releases/assets/" + $a.id) -Headers $headers | Out-Null }
      }
      $uploadUrl = ($rel.upload_url -replace '\{\?name,label\}$','') + "?name=$zipName"
      $up = @{ Authorization = "Bearer $token"; Accept = 'application/vnd.github+json'; 'User-Agent' = 'agarmor-release-id'; 'Content-Type' = 'application/zip' }
      $res = Invoke-RestMethod -Method Post -Uri $uploadUrl -Headers $up -InFile $OutZip
      Say "[5/5] Aset rilis terunggah: $($res.browser_download_url)" 'Cyan'
    }
  } else { Say '[4/5] DryRun / tanpa -Push: commit/tag/push dilewati.' 'Yellow' }
} finally { Pop-Location }
Say "=== Selesai: $IdVer ===" 'Green'
