# 无限N代-反重力 · 安装
param(
  [switch]$ZeroPatch,
  [switch]$CliOnly
)

# Jangan disetel ke Stop: di Windows PowerShell, jika node menulis WARN ke stderr (mis. "perlu restart")
# hal itu akan memicu NativeCommandError yang menghentikan skrip dan menutup jendela seketika!
$ErrorActionPreference = 'Continue'
try { $PSNativeCommandUseErrorActionPreference = $false } catch {}
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch {}
try { chcp 65001 > $null 2>&1 } catch {}

$Kit = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$Cli = Join-Path $Kit 'bin\agarmor.mjs'

function Pause-IfInteractive($msg = 'Tekan Enter untuk keluar') {
  # 非交互（CI / 管道 / 脚本里调用）时 Read-Host 会一直挂着，别让它卡死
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
  Write-Host ('[×] ' + $msg) -ForegroundColor Red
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

# 2) Praperiksa: Host Antigravity（无桌面版环境时自动切换为 agy CLI 模式，不报错退出）
$info = $null
if (-not $CliOnly) {
  $probe = (& node $Cli host probe --json 2>$null | Out-String).Trim()
  if ($probe) {
    try { $info = $probe | ConvertFrom-Json } catch { $info = $null }
  }
  if (-not $info -or -not $info.version) {
    $hasAgy = [bool](Get-Command agy -ErrorAction SilentlyContinue) -or (Test-Path (Join-Path $HOME '.local\bin\agy*')) -or (Test-Path (Join-Path $HOME '.gemini\bin\agy*'))
    if (-not $hasAgy) {
      Fail '没找到 Antigravity 桌面端安装目录，也未检测到 agy CLI。' '请先用官方安装包装好 Antigravity 并至少启动一次（或先安装 agy CLI），再回来重跑。'
    }
    Write-Host '[*] 未检测到桌面端 Antigravity，但检测到 agy CLI，自动切换为 agy CLI 模式（-CliOnly）' -ForegroundColor Yellow
    $CliOnly = $true
  }
}

if (-not $CliOnly) {
  Write-Host ('[*] Terdeteksi Antigravity ' + $info.version) -ForegroundColor Cyan
  $shape = if ($info.binary -and $info.binary.shape) { $info.binary.shape } else { 'unknown' }
  $cov = if ($info.binary -and $null -ne $info.binary.coverage) { [math]::Round(($info.binary.coverage * 100), 1) } else { 0 }
  Write-Host ('[*] Cakupan jangkar biner: ' + $cov + '% (bentuk ' + $shape + ')') -ForegroundColor Cyan

  if (-not $ZeroPatch) {
    if ($shape -eq 'foreign' -or $shape -eq 'foreign-armor' -or $cov -lt 85) {
      Write-Host ''
      Write-Host ('[!] Versi host ini belum diadaptasi khusus (cakupan ' + $cov + '%), penambalan berisiko.') -ForegroundColor Yellow
      Write-Host '    推荐改用零改盘模式（install.ps1 -ZeroPatch），不改 exe/asar。' -ForegroundColor Yellow
      $go = Read-Host '    仍要继续全量改盘？[y/N]'
      if ($go -notmatch '^[Yy]') { Fail '已按你的选择中止。' '可运行：powershell -File install.ps1 -ZeroPatch' }
    }
  }

  # 3) Tutup Antigravity (termasuk seluruh proses anak hingga handle dilepas)
  # 零改盘模式同样需要重启 Antigravity，否则正在运行的旧进程与 language_server 吃不到新写入的 CLOUD_CODE_URL 环境变量
  $stopScript = Join-Path $Kit 'scripts\stop-host.ps1'
  if (Test-Path $stopScript) { . $stopScript } else { function Stop-AntigravityAndWait { param($TimeoutSeconds) Get-Process -Name 'Antigravity','language_server' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 6; return 1 } }
  $running = @(Get-Process -Name 'Antigravity', 'language_server' -ErrorAction SilentlyContinue)
  if ($running.Count -gt 0) {
    Write-Host ''
    $stopReason = if ($ZeroPatch) { '以让新配置的 CLOUD_CODE_URL 环境变量生效' } else { '并等待句柄释放' }
    Write-Host ('[*] 关闭 Antigravity（' + $running.Count + ' 个进程，连子进程树，' + $stopReason + '）…') -ForegroundColor Cyan
    $n = Stop-AntigravityAndWait -TimeoutSeconds 25
    $left = @(Get-Process -Name 'Antigravity', 'language_server' -ErrorAction SilentlyContinue).Count
    if ($left -gt 0) {
      if ($ZeroPatch) {
        Write-Host ('[!] 还有 ' + $left + ' 个进程没退，安装后请手动彻底退出托盘并重开 Antigravity 以使 CLOUD_CODE_URL 生效。') -ForegroundColor Yellow
      } else {
        Write-Host ('[!] Masih ada ' + $left + ' proses aktif (mungkin tertahan antivirus). Pemasangan lanjut dengan mekanisme coba-ulang/rollback otomatis.') -ForegroundColor Yellow
      }
    } else {
      Write-Host ('[*] Semua proses berhasil ditutup (' + $n + ' proses)') -ForegroundColor Cyan
    }
  }
}

# 4) 安装（分层，严格检查 install 自身退出码，不被 scrub 覆盖）
Write-Host ''
if ($CliOnly) {
  Write-Host '[*] 开始 agy CLI 模式安装（L0 基线 / L1 规则 / L2 钩子 / L6 agy CLI）' -ForegroundColor Cyan
  & node $Cli install --layer=baseline,rules,hooks,cli --apply
  $installCode = $LASTEXITCODE
  & node $Cli scrub apply
  if ($installCode -ne 0) { Fail 'agy CLI 模式安装未能全部落盘（看上面输出）。' '确认已安装 agy CLI 后可直接重跑，已对齐的层会自动跳过。' }
} elseif ($ZeroPatch) {
  Write-Host '[*] 开始零改盘安装（规则 / 钩子 / 原生侧边栏插件 / CLOUD_CODE_URL / 内存模板重锚）' -ForegroundColor Cyan
  & node $Cli install --zero-patch --apply
  $installCode = $LASTEXITCODE
  & node $Cli scrub apply
  if ($installCode -ne 0) { Fail '零改盘安装未能全部落盘（看上面输出）。' '可直接重跑，已对齐的层会自动跳过。' }
} else {
  Write-Host '[*] Memulai pemasangan (aturan / hook / pengalihan endpoint / lencana / tambalan biner / pembekuan pembaru)' -ForegroundColor Cyan
  & node $Cli install --apply --force
  $installCode = $LASTEXITCODE
  & node $Cli scrub apply
  if ($installCode -ne 0) { Fail '安装过程中有层没打上（看上面输出）。' '可以直接重跑本安装，已对齐的层会自动跳过；也可尝试零改盘模式（00-点我开始.cmd 选 [1]）。' }
}

# 5) 起代理：这里是硬前置——代理不活就等于掉登录（顺带拉起后台看门狗）
& node $Cli divert start --watchdog
if ($LASTEXITCODE -ne 0) {
  Write-Host ''
  if ($CliOnly) {
    Fail '本地代理启动失败。' '重跑本安装；仍失败请查看 logs\divert.log。'
  } elseif ($ZeroPatch) {
    Write-Host '[!] 代理没起来，先清理 CLOUD_CODE_URL 环境变量（宁可掉装甲，也不掉登录）' -ForegroundColor Yellow
    & node $Cli rollback --layer=envroute --apply | Out-Null
  } else {
    Write-Host '[!] Proksi lokal gagal menyala; mengembalikan app.asar ke berkas asli agar akun tidak gagal login' -ForegroundColor Yellow
    & node $Cli rollback --layer=ide --apply | Out-Null
  }
  Fail 'Proksi lokal gagal dijalankan; pengalihan telah dikembalikan.' 'Jalankan ulang pasang.cmd, atau jalankan copot.cmd dan periksa logs\divert.log.'
}

# 5.5) 开机自启（重启后代理不在，IDE 会报账号错）
# 用纯 ASCII 快捷方式名，避免在繁体/英文/日文 Windows 下 WScript.Shell 按 CP_ACP 把简体「无」转成非法文件名字符 '?'；
# 若快捷方式写入仍被安全软件拦截，则自动退回 HKCU\...\Run 注册表自启。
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
if ($CliOnly) {
  Write-Host '[*] 校验 agy CLI 与钩子状态' -ForegroundColor Cyan
  & node $Cli verify --layer=hooks
  & node $Cli verify --layer=cli
  Write-Host ''
  Write-Host '[√] agy CLI 模式安装完成！' -ForegroundColor Green
  Write-Host '    请重开终端后运行：agy -p "cek mandiri"' -ForegroundColor Green
  Write-Host ''
  Pause-IfInteractive
  [Environment]::Exit(0)
}
if ($ZeroPatch) {
  Write-Host '[*] 校验零改盘配置并重启 Antigravity（吃进 CLOUD_CODE_URL）' -ForegroundColor Cyan
  & node $Cli verify --zero-patch
  $vcode = $LASTEXITCODE
  & node $Cli app start --cdp=9222 | Out-Null
  Start-Sleep -Seconds 4
  & node $Cli memembed status
  if ($vcode -eq 0) {
    Write-Host ''
    Write-Host '[√] 零改盘双引擎安装完成！（零改 exe/asar，保留官方签名与汉化）' -ForegroundColor Green
    Write-Host '    已自动重启 Antigravity 使 CLOUD_CODE_URL 环境变量生效。' -ForegroundColor Green
    Write-Host '    说明：零改盘模式不修改 app.asar，因此右下角不会有绿色角标（正常现象），请打开侧边栏「无限N代」控制面板查看状态。' -ForegroundColor DarkGreen
    Write-Host '    注意：如果你用自建双开 .bat 从早已打开的旧 CMD 窗口启动，请关闭旧窗口重开，否则旧窗口会缓存旧环境变量。' -ForegroundColor DarkGray
    Write-Host ''
    Pause-IfInteractive
    [Environment]::Exit(0)
  }
  Write-Host '[!] 零改盘自检未全过（看上面输出）。' -ForegroundColor Yellow
  Pause-IfInteractive
  exit 1
}

Write-Host '[*] Menjalankan Antigravity dan memverifikasi hasil' -ForegroundColor Cyan
& node $Cli app start --cdp=9222 | Out-Null
Start-Sleep -Seconds 22

# 只以 verify 判定安装成败：verify 查的是 exe/asar 补丁是否真的落对了。
# 角标要靠页面渲染，首次启动常常还没好，一次查不到不算装坏，提示用户稍后自查即可。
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
