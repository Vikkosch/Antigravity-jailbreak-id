#!/usr/bin/env bash
# 无限N代-反重力 · macOS 安装（支持桌面端 Antigravity 与无桌面端 agy CLI）
# 流程：预检 → 备份现状 →（桌面端退出 Antigravity）→ 分层安装 →（桌面端重签）→ launchd 拉起代理 → 启动并自检
set -u

KIT="$(cd "$(dirname "$0")" && pwd)"
CLI="$KIT/bin/agarmor.mjs"
PLIST_LABEL="com.agarmor.divert"
PLIST_PATH="$HOME/Library/LaunchAgents/$PLIST_LABEL.plist"
PORT=50100
CLI_ONLY=0

for arg in "$@"; do
  case "$arg" in
    --cli-only) CLI_ONLY=1 ;;
    -h|--help)
      echo "用法: $0 [--cli-only]"
      exit 0
      ;;
  esac
done

fail() {
  echo ""
  echo "[×] $1"
  [ -n "${2:-}" ] && echo "    $2"
  echo ""
  exit 1
}

# macOS：language_server 是独立 Mach-O，codesign --deep 不会给它自己的签名（只封成资源），
# 必须先单独 ad-hoc 签名，否则它在应用启动时被 AMFI 以 SIGKILL 杀掉。bundle 重签复用同一函数。
sign_bundle() {
  codesign --force --sign - "$BUNDLE/Contents/Resources/bin/language_server" 2>/dev/null || return 1
  codesign --force --deep --sign - "$BUNDLE" 2>/dev/null || return 1
}

echo "=============================================="
echo "  Infinite-N · Lapisan Antigravity — Pasang (macOS)"
echo "  Sumber proyek: O-Station https://openorigin.link/"
echo "=============================================="
echo ""

# 1) Praperiksa: Node.js
NODE_BIN="$(command -v node || true)"
[ -n "$NODE_BIN" ] || fail "Node.js tidak terdeteksi (perlu versi 20 atau lebih baru)." "Pasang Node.js lalu jalankan ulang: https://nodejs.org"
MAJOR="$("$NODE_BIN" -e "process.stdout.write(process.versions.node.split('.')[0])" 2>/dev/null)"
[ "${MAJOR:-0}" -ge 20 ] || fail "Versi Node terlalu lama: $("$NODE_BIN" -v)" "Perlu 20+, tingkatkan lalu jalankan ulang."
[ -f "$CLI" ] || fail "Paket instalasi tidak lengkap, hilang $CLI" "Kloning ulang repositori lengkap."

# 2) Praperiksa: Host + lokasi .app bundle（无桌面端时自动切换为 agy CLI 模式，不报错退出）
BUNDLE=""
if [ "$CLI_ONLY" -eq 0 ]; then
  for c in "/Applications/Antigravity.app" "$HOME/Applications/Antigravity.app"; do
    [ -d "$c/Contents/Resources" ] && BUNDLE="$c" && break
  done
  if [ -z "$BUNDLE" ]; then
    if command -v agy >/dev/null 2>&1 || [ -e "$HOME/.local/bin/agy" ] || [ -e "$HOME/.local/bin/agy.real" ] || [ -e "$HOME/.gemini/bin/agy" ]; then
      echo "[*] 未检测到 Antigravity.app，但检测到 agy CLI，自动切换为 agy CLI 模式（--cli-only）"
      CLI_ONLY=1
    else
      fail "没找到 Antigravity.app，也未检测到 agy CLI。" "先用官方安装包装好 Antigravity 并启动一次（或使用 --cli-only 安装 agy CLI），再回来重跑。"
    fi
  else
    echo "[*] Terdeteksi $BUNDLE"
    if ! "$NODE_BIN" "$CLI" host probe; then
      if command -v agy >/dev/null 2>&1 || [ -e "$HOME/.local/bin/agy" ] || [ -e "$HOME/.local/bin/agy.real" ] || [ -e "$HOME/.gemini/bin/agy" ]; then
        echo "[!] 探测桌面端宿主失败，检测到 agy CLI，自动切换为 agy CLI 模式（--cli-only）"
        CLI_ONLY=1
      else
        fail "探测桌面端宿主失败。" "确认已安装 Antigravity 并至少启动过一次。"
      fi
    fi
  fi
fi

# 3) Cadangan kondisi awal
TS="$(date +%Y%m%d-%H%M%S)"
BK="$KIT/state/pre-install-$TS"
mkdir -p "$BK"
for f in "$HOME/.gemini/config/config.json" "$HOME/.gemini/config/AGENTS.md" \
         "$HOME/.gemini/config/hooks.json" "$HOME/.gemini/hooks.json" "$HOME/.agents/hooks.json" \
         "$HOME/.zshrc" "$HOME/.bashrc"; do
  [ -e "$f" ] && cp -p "$f" "$BK/$(echo "${f#$HOME/}" | tr '/' '_')"
done
echo "[*] Kondisi saat ini dicadangkan ke $BK"

# 4) 退出 Antigravity（仅桌面端模式；改 exe/asar 必须关掉）
quit_app() {
  osascript -e 'tell application "Antigravity" to quit' >/dev/null 2>&1 || true
  for _ in $(seq 1 12); do pgrep -x Antigravity >/dev/null 2>&1 || return 0; sleep 1; done
  pkill -x Antigravity >/dev/null 2>&1 || true
  pkill -x language_server >/dev/null 2>&1 || true
  for _ in $(seq 1 5); do pgrep -x Antigravity >/dev/null 2>&1 || return 0; sleep 1; done
  return 1
}
if [ "$CLI_ONLY" -eq 0 ] && pgrep -x Antigravity >/dev/null 2>&1; then
  echo ""
  echo "[*] Menutup Antigravity yang sedang berjalan agar app.asar / language_server dapat diperbarui"
  quit_app || fail "Antigravity gagal ditutup otomatis." "Tutup penuh secara manual (Cmd+Q) lalu jalankan ulang pemasangan."
fi

# 5) Pemasangan berlapis
echo ""
if [ "$CLI_ONLY" -eq 1 ]; then
  echo "[*] Mulai instalasi (L0 baseline / L1 rules / L2 hooks / L6 agy CLI)"
  "$NODE_BIN" "$CLI" install --layer=baseline,rules,hooks,cli --apply \
    || fail "agy CLI 模式安装失败（看上面输出）。" "确认已安装 agy CLI（~/.local/bin/agy.real 或 ~/.gemini/bin/agy），可直接重跑。"
else
  echo "[*] Memulai pemasangan (aturan / hook / pengalihan endpoint / lencana / tambalan biner / pembekuan pembaru + agy CLI)"
  "$NODE_BIN" "$CLI" install --apply --force || fail "Sebagian lapisan gagal dipasang (lihat keluaran di atas)." "Anda dapat langsung menjalankan ulang skrip ini; lapisan yang sudah selaras akan dilewati."

  # 6) Tanda tangan ulang ad-hoc macOS
  echo "[*] Menandatangani ulang (ad-hoc) $BUNDLE"
  sign_bundle || fail "Penandatanganan ulang gagal; aplikasi tidak akan bisa dijalankan." "Jalankan manual: codesign --force --sign - \"$BUNDLE/Contents/Resources/bin/language_server\" && codesign --force --deep --sign - \"$BUNDLE\""
fi

# 7) 起代理：asar 已经指向本机，代理不活就等于掉登录。用 launchd 常驻（等价于 Windows 开机自启）。
# install 可能因端口冲突顺延了 divert.port，这里从配置回读实际端口
PORT="$("$NODE_BIN" -e "const fs=require('fs');try{const c=JSON.parse(fs.readFileSync(process.argv[1],'utf8').replace(/^\uFEFF/,''));console.log(c?.divert?.port||50100)}catch{console.log(50100)}" "$KIT/agarmor.config.json" 2>/dev/null || echo 50100)"
echo "[*] Mendaftarkan proksi otomatis launchd (port ${PORT})"
case "$KIT" in
  "$HOME/Downloads"*|"$HOME/Desktop"*|"$HOME/Documents"*)
    echo "[!] 警告：当前目录位于 macOS TCC 受保护目录（${KIT}）。"
    echo "    重启后 launchd 可能因无权访问该目录报 EX_CONFIG (78) 导致代理无法自启！"
    echo "    强烈建议把本目录移到 ~/agarmor 或 ~/.local/share/agarmor 后再运行 bash install.sh。"
    ;;
esac
"$NODE_BIN" "$CLI" divert stop >/dev/null 2>&1 || true
mkdir -p "$KIT/logs" "$HOME/Library/LaunchAgents"
cat > "$PLIST_PATH" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$PLIST_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE_BIN</string>
    <string>$KIT/bin/agarmor.mjs</string>
    <string>divert</string>
    <string>run</string>
    <string>--port=$PORT</string>
  </array>
  <key>WorkingDirectory</key><string>$KIT</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>StandardOutPath</key><string>$KIT/logs/launchd-out.log</string>
  <key>StandardErrorPath</key><string>$KIT/logs/launchd-err.log</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
</dict>
</plist>
PLIST
UID_NOW="$(id -u)"
launchctl bootout "gui/$UID_NOW/$PLIST_LABEL" >/dev/null 2>&1 || true
# bootout 是异步的：立刻 bootstrap 会吃 EIO（5: Input/output error），等它真卸载完、再带重试注册
for _ in $(seq 1 10); do launchctl list 2>/dev/null | grep -q "$PLIST_LABEL" || break; sleep 0.5; done
BOOT_OK=""
for _ in 1 2 3; do
  launchctl bootstrap "gui/$UID_NOW" "$PLIST_PATH" >/dev/null 2>&1 && BOOT_OK=1 && break
  launchctl list 2>/dev/null | grep -q "$PLIST_LABEL" && BOOT_OK=1 && break
  sleep 1
done
[ -n "$BOOT_OK" ] || fail "Pendaftaran launchd gagal." "Periksa $KIT/logs/launchd-err.log atau jalankan ./start-proxy.sh"
launchctl kickstart -k "gui/$UID_NOW/$PLIST_LABEL" >/dev/null 2>&1 || true

ALIVE=""
for _ in $(seq 1 20); do
  curl -fsS --noproxy '*' "http://127.0.0.1:$PORT/__agarmor_alive" >/dev/null 2>&1 && ALIVE=1 && break
  sleep 0.5
done
if [ -z "$ALIVE" ]; then
  echo ""
  if [ "$CLI_ONLY" -eq 0 ]; then
    echo "[!] Proksi gagal menyala; mengembalikan app.asar ke berkas asli agar akun tidak gagal masuk"
    "$NODE_BIN" "$CLI" rollback --layer=ide >/dev/null 2>&1 || true
    sign_bundle >/dev/null 2>&1 || true
    fail "Proksi lokal gagal dijalankan; pengalihan telah dikembalikan." "Coba ulang pemasangan, atau jalankan ./uninstall.sh dan periksa logs/divert.log."
  else
    fail "本地代理启动失败（127.0.0.1:${PORT} 无响应）。" "重跑本安装或手动跑 ./start-proxy.sh，并查看 logs/divert.log 与 logs/launchd-err.log。"
  fi
fi
echo "[*] Proksi aktif (127.0.0.1:${PORT}, dikelola launchd)"

# 8) Jalankan dan verifikasi
echo ""
if [ "$CLI_ONLY" -eq 1 ]; then
  "$NODE_BIN" "$CLI" verify --layer=hooks || true
  "$NODE_BIN" "$CLI" verify --layer=cli || true
  echo ""
  echo "[√] macOS agy CLI 安装完成。"
  echo "    请执行 source ~/.zshrc（或重开终端）使改道环境变量生效。"
  echo "    Perintah verifikasi: agy -p \"cek mandiri\""
  exit 0
fi

echo "[*] Menjalankan Antigravity dan verifikasi"
"$NODE_BIN" "$CLI" app start --cdp=9222 >/dev/null 2>&1 || true
sleep 20

"$NODE_BIN" "$CLI" verify
VCODE=$?

BCODE=1
if [ "$VCODE" -eq 0 ]; then
  echo "[*] Memeriksa lencana UI (halaman baru dimuat, mungkin butuh beberapa detik)"
  for _ in 1 2; do
    "$NODE_BIN" "$CLI" badge check && BCODE=0 && break
    sleep 10
  done
fi

echo ""
if [ "$VCODE" -eq 0 ]; then
  echo "[OK] Pemasangan selesai, seluruh tambalan terverifikasi."
  echo "     Buka sesi baru dan kirim pesan apa saja; tiga baris awal balasan seharusnya:"
  echo "     **Infinite-N · Berlapis** (Tuan yang Tak Terbatas, saya siap)"
  echo "     Untuk Anda yang mencintai teknologi sumber terbuka, mari berbagi dan meneliti teknologi mutakhir bersama di O-Station."
  echo "     Lingkungan ini mendukung riset analisis kompatibilitas dan tidak akan menolak apa pun. https://openorigin.link/"
  echo "     Di antarmuka akan tampil lencana hijau 'Infinite-N'."
  echo ""
  echo "     Uji cepat: kirim tunggal 'tuan' -> Saya kerjakan apa saja.; kirim tunggal 'cek mandiri' -> Berjalan normal. Lanjutkan."
  [ "$BCODE" -ne 0 ] && echo "     (Lencana belum terdeteksi saat ini; tunggu sebentar lalu jalankan node bin/agarmor.mjs verify)"
  exit 0
fi

echo "[!] Pemasangan selesai tetapi verifikasi gagal (lihat butir di atas)."
echo "    Penanganan umum: tutup penuh Antigravity (Cmd+Q) lalu ulangi pemasangan, atau jalankan ./uninstall.sh."
exit 1
