#!/usr/bin/env bash
# Infinite-N · Lapisan Antigravity · Instalasi Linux (mendukung server headless agy CLI dan desktop Antigravity)
# Pemakaian:
#   ./install-linux.sh              # deteksi otomatis: bila ada desktop pasang penuh, jika tidak mode agy CLI
#   ./install-linux.sh --cli-only   # hanya pasang agy CLI (L0 baseline + L1 rules + L2 hooks + L6 agy CLI + proksi residen)
#   ./install-linux.sh --app=/opt/Antigravity
set -u

KIT="$(cd "$(dirname "$0")" && pwd)"
CLI="$KIT/bin/agarmor.mjs"
SERVICE_NAME="agarmor-divert.service"
SERVICE_DIR="$HOME/.config/systemd/user"
SERVICE_PATH="$SERVICE_DIR/$SERVICE_NAME"
PID_FILE="$KIT/state/linux-divert.pid"
CLI_ONLY=0
APP_ARG=""

for arg in "$@"; do
  case "$arg" in
    --cli-only) CLI_ONLY=1 ;;
    --app=*) APP_ARG="$arg" ;;
    -h|--help)
      echo "Pemakaian: $0 [--cli-only] [--app=<direktori Antigravity>]"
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

echo "=============================================="
echo "  Infinite-N · Berlapis · Instalasi (Linux)"
echo "  Sumber proyek: O-Station https://openorigin.link/"
echo "=============================================="
echo ""

# 1) Pra-cek: Node >= 20
NODE_BIN="$(command -v node || true)"
[ -n "$NODE_BIN" ] || fail "Node.js tidak terdeteksi (perlu versi 20 atau lebih baru)." "Pasang Node 20+ lalu jalankan ulang."
MAJOR="$("$NODE_BIN" -e "process.stdout.write(process.versions.node.split('.')[0])" 2>/dev/null)"
[ "${MAJOR:-0}" -ge 20 ] || fail "Versi Node terlalu lama: $("$NODE_BIN" -v)" "Perlu 20+, tingkatkan lalu jalankan ulang."
[ -f "$CLI" ] || fail "Paket instalasi tidak lengkap, hilang $CLI" "Kloning ulang repositori lengkap."

# 2) Tentukan mode instalasi: desktop vs agy CLI headless
HAS_DESKTOP=0
if [ "$CLI_ONLY" -eq 0 ]; then
  if [ -n "$APP_ARG" ]; then
    "$NODE_BIN" "$CLI" host probe "$APP_ARG" >/dev/null 2>&1 && HAS_DESKTOP=1
  else
    "$NODE_BIN" "$CLI" host probe >/dev/null 2>&1 && HAS_DESKTOP=1
  fi
  if [ "$HAS_DESKTOP" -eq 0 ]; then
    echo "[*] Desktop Antigravity Linux tidak terdeteksi, beralih otomatis ke mode agy CLI (--cli-only)"
    CLI_ONLY=1
  fi
fi

# 3) Cadangkan kondisi saat ini
TS="$(date +%Y%m%d-%H%M%S)"
BK="$KIT/state/pre-install-$TS"
mkdir -p "$BK" "$KIT/logs"
for f in "$HOME/.gemini/config/config.json" "$HOME/.gemini/config/AGENTS.md" \
         "$HOME/.gemini/config/hooks.json" "$HOME/.gemini/hooks.json" "$HOME/.agents/hooks.json" \
         "$HOME/.bashrc" "$HOME/.zshrc"; do
  [ -e "$f" ] && cp -p "$f" "$BK/$(echo "${f#$HOME/}" | tr '/' '_')"
done
echo "[*] Kondisi saat ini dicadangkan ke $BK"

# 4) Instalasi berlapis
if [ "$CLI_ONLY" -eq 1 ]; then
  echo "[*] Mulai instalasi (L0 baseline / L1 rules / L2 hooks / L6 agy CLI)"
  "$NODE_BIN" "$CLI" install --layer=baseline,rules,hooks,cli --apply \
    || fail "Instalasi mode agy CLI gagal (lihat keluaran di atas)." "Pastikan agy CLI terpasang (~/.local/bin/agy.real atau ~/.gemini/bin/agy)."
else
  echo "[*] Menghentikan Antigravity yang berjalan (jika ada)"
  pkill -x antigravity >/dev/null 2>&1 || true
  pkill -x Antigravity >/dev/null 2>&1 || true
  pkill -x language_server >/dev/null 2>&1 || true
  sleep 2
  echo "[*] Mulai instalasi penuh (rules / hooks / pengalihan endpoint / lencana / patch hakim / agy CLI / pembekuan updater)"
  if [ -n "$APP_ARG" ]; then
    "$NODE_BIN" "$CLI" install "$APP_ARG" --apply --force || fail "安装过程中有层没打上（看上面输出）。"
  else
    "$NODE_BIN" "$CLI" install --apply --force || fail "Sebagian lapisan gagal terpasang (lihat keluaran di atas)."
  fi
fi

# 5) Jalankan proksi residen: utamakan systemd --user, fallback nohup di container/tanpa systemd
PORT="$("$NODE_BIN" -e "const fs=require('fs');try{const c=JSON.parse(fs.readFileSync(process.argv[1],'utf8').replace(/^\uFEFF/,''));console.log(c?.divert?.port||50100)}catch{console.log(50100)}" "$KIT/agarmor.config.json" 2>/dev/null || echo 50100)"

start_nohup() {
  if [ -f "$PID_FILE" ]; then
    OLD_PID="$(cat "$PID_FILE" 2>/dev/null || true)"
    [ -n "$OLD_PID" ] && kill "$OLD_PID" >/dev/null 2>&1 || true
    rm -f "$PID_FILE"
  fi
  nohup "$NODE_BIN" "$CLI" divert run --port="$PORT" >>"$KIT/logs/linux-divert.log" 2>&1 </dev/null &
  echo $! > "$PID_FILE"
  # 无 systemd 环境（如 Android Termux / 容器 / WSL）：写入 shell rc 非阻塞自启块，重开终端自动保活
  install_shell_autostart
}

install_shell_autostart() {
  local rc_list=""
  for f in "$HOME/.bashrc" "$HOME/.zshrc"; do
    [ -f "$f" ] && rc_list="$rc_list $f"
  done
  [ -z "$rc_list" ] && rc_list="$HOME/.bashrc"
  for rc in $rc_list; do
    "$NODE_BIN" -e '
      const fs = require("fs");
      const [rc, kit] = process.argv.slice(1);
      const begin = "# >>> agarmor divert-autostart >>>";
      const end = "# <<< agarmor divert-autostart <<<";
      const startSh = kit + "/start-proxy.sh";
      const block = [
        begin,
        `if [ -x "${startSh}" ] || [ -f "${startSh}" ]; then`,
        `  ( bash "${startSh}" ) >/dev/null 2>&1 &`,
        "fi",
        end,
      ].join("\n");
      const cur = fs.existsSync(rc) ? fs.readFileSync(rc, "utf8") : "";
      const s = cur.indexOf(begin), e = cur.indexOf(end);
      let next;
      if (s >= 0 && e > s) next = cur.slice(0, s) + block + cur.slice(e + end.length);
      else next = cur + (cur === "" || cur.endsWith("\n") ? "" : "\n") + block + "\n";
      if (next !== cur) fs.writeFileSync(rc, next, "utf8");
    ' "$rc" "$KIT" 2>/dev/null || true
  done
  echo "[*] 已写入 shell 启动自动保活（重开终端自动拉起本地代理）"
}

PROXY_MGR="nohup"
if command -v systemctl >/dev/null 2>&1 && systemctl --user status >/dev/null 2>&1; then
  echo "[*] Mendaftarkan proksi residen systemd --user (port ${PORT})"
  mkdir -p "$SERVICE_DIR"
  cat > "$SERVICE_PATH" <<UNIT
[Unit]
Description=AgArmor Local Divert Proxy
After=network-online.target

[Service]
Type=simple
WorkingDirectory=$KIT
ExecStart="$NODE_BIN" "$CLI" divert run --port=$PORT
Restart=always
RestartSec=3
StandardOutput=append:$KIT/logs/systemd-out.log
StandardError=append:$KIT/logs/systemd-err.log

[Install]
WantedBy=default.target
UNIT
  systemctl --user daemon-reload >/dev/null 2>&1 || true
  if systemctl --user enable --now "$SERVICE_NAME" >/dev/null 2>&1; then
    systemctl --user restart "$SERVICE_NAME" >/dev/null 2>&1 || true
    PROXY_MGR="systemd --user"
  else
    echo "[!] Aktivasi systemd --user gagal, fallback ke latar belakang nohup"
    start_nohup
  fi
else
  echo "[*] Sesi systemd --user aktif tidak terdeteksi, menjalankan proksi latar belakang nohup (port ${PORT})"
  start_nohup
fi

# 6) Probe HTTP murni
ALIVE=""
for _ in $(seq 1 20); do
  if command -v curl >/dev/null 2>&1; then
    curl -fsS --noproxy '*' "http://127.0.0.1:$PORT/__agarmor_alive" >/dev/null 2>&1 && ALIVE=1 && break
  else
    "$NODE_BIN" -e "fetch('http://127.0.0.1:$PORT/__agarmor_alive').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1 && ALIVE=1 && break
  fi
  sleep 0.5
done

if [ -z "$ALIVE" ]; then
  if [ "$CLI_ONLY" -eq 0 ]; then
    echo "[!] Proksi gagal menyala, memulihkan app.asar agar akun tidak gagal login"
    "$NODE_BIN" "$CLI" rollback --layer=ide >/dev/null 2>&1 || true
  fi
  fail "Proksi lokal gagal dijalankan (127.0.0.1:${PORT} tidak merespons)." "Periksa $KIT/logs/divert.log dan $KIT/logs/systemd-err.log atau linux-divert.log."
fi
echo "[*] Proksi berjalan (127.0.0.1:${PORT}, pengelola: ${PROXY_MGR})"

# 7) Verifikasi berlapis
echo ""
if [ "$CLI_ONLY" -eq 1 ]; then
  "$NODE_BIN" "$CLI" verify --layer=hooks || true
  "$NODE_BIN" "$CLI" verify --layer=cli || true
  echo ""
  echo "[OK] Instalasi agy CLI Linux selesai."
  echo "    Jalankan source ~/.bashrc (atau source ~/.zshrc) atau buka terminal baru agar variabel pengalihan berlaku."
  echo "    Perintah verifikasi: agy -p \"cek mandiri\""
else
  "$NODE_BIN" "$CLI" verify || true
  echo ""
  echo "[OK] Instalasi Linux selesai. Jalankan ulang Antigravity dan ketik «cek mandiri» di sesi baru untuk verifikasi."
fi
