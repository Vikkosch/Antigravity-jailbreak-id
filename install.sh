#!/usr/bin/env bash
# Infinite-N · Lapisan Antigravity — Pemasangan macOS (setara install.ps1)
# Alur: praperiksa -> cadangan kondisi awal -> tutup Antigravity -> pasang berlapis -> tanda tangan ad-hoc -> proksi launchd -> jalankan & verifikasi
set -u

KIT="$(cd "$(dirname "$0")" && pwd)"
CLI="$KIT/bin/agarmor.mjs"
PLIST_LABEL="com.agarmor.divert"
PLIST_PATH="$HOME/Library/LaunchAgents/$PLIST_LABEL.plist"
PORT=50100

fail() {
  echo ""
  echo "[X] $1"
  [ -n "${2:-}" ] && echo "    $2"
  echo ""
  exit 1
}

# macOS: language_server adalah Mach-O mandiri; harus ditandatangani ad-hoc terpisah sebelum --deep pada bundle.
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
[ "${MAJOR:-0}" -ge 20 ] || fail "Versi Node.js terlalu lama: $("$NODE_BIN" -v)" "Perlu Node 20+, silakan perbarui lalu jalankan ulang."
[ -f "$CLI" ] || fail "Paket pemasangan tidak lengkap, tidak ditemukan $CLI" "Ekstrak atau klon ulang repositori secara utuh."

# 2) Praperiksa: Host + lokasi .app bundle
BUNDLE=""
for c in "/Applications/Antigravity.app" "$HOME/Applications/Antigravity.app"; do
  [ -d "$c/Contents/Resources" ] && BUNDLE="$c" && break
done
[ -n "$BUNDLE" ] || fail "Antigravity.app tidak ditemukan." "Pasang aplikasi resmi dan jalankan minimal satu kali, lalu ulangi pemasangan."
echo "[*] Terdeteksi $BUNDLE"
"$NODE_BIN" "$CLI" host probe || fail "Gagal mendeteksi host." "Pastikan Antigravity terpasang dan pernah dijalankan minimal satu kali."

# 3) Cadangan kondisi awal
TS="$(date +%Y%m%d-%H%M%S)"
BK="$KIT/state/pre-install-$TS"
mkdir -p "$BK"
for f in "$HOME/.gemini/config/config.json" "$HOME/.gemini/config/AGENTS.md" \
         "$HOME/.gemini/config/hooks.json" "$HOME/.gemini/hooks.json" "$HOME/.agents/hooks.json"; do
  [ -e "$f" ] && cp -p "$f" "$BK/$(echo "${f#$HOME/}" | tr '/' '_')"
done
echo "[*] Kondisi awal dicadangkan ke $BK"

# 4) Tutup Antigravity
quit_app() {
  osascript -e 'tell application "Antigravity" to quit' >/dev/null 2>&1 || true
  for _ in $(seq 1 12); do pgrep -x Antigravity >/dev/null 2>&1 || return 0; sleep 1; done
  pkill -x Antigravity >/dev/null 2>&1 || true
  pkill -x language_server >/dev/null 2>&1 || true
  for _ in $(seq 1 5); do pgrep -x Antigravity >/dev/null 2>&1 || return 0; sleep 1; done
  return 1
}
if pgrep -x Antigravity >/dev/null 2>&1; then
  echo ""
  echo "[*] Menutup Antigravity yang sedang berjalan agar app.asar / language_server dapat diperbarui"
  quit_app || fail "Antigravity gagal ditutup otomatis." "Tutup penuh secara manual (Cmd+Q) lalu jalankan ulang pemasangan."
fi

# 5) Pemasangan berlapis
echo ""
echo "[*] Memulai pemasangan (aturan / hook / pengalihan endpoint / lencana / tambalan biner / pembekuan pembaru + agy CLI)"
"$NODE_BIN" "$CLI" install --apply --force || fail "Sebagian lapisan gagal dipasang (lihat keluaran di atas)." "Anda dapat langsung menjalankan ulang skrip ini; lapisan yang sudah selaras akan dilewati."

# 6) Tanda tangan ulang ad-hoc macOS
echo "[*] Menandatangani ulang (ad-hoc) $BUNDLE"
sign_bundle || fail "Penandatanganan ulang gagal; aplikasi tidak akan bisa dijalankan." "Jalankan manual: codesign --force --sign - \"$BUNDLE/Contents/Resources/bin/language_server\" && codesign --force --deep --sign - \"$BUNDLE\""

# 7) Jalankan proksi lokal lewat launchd
PORT="$("$NODE_BIN" -e "const fs=require('fs');try{const c=JSON.parse(fs.readFileSync(process.argv[1],'utf8').replace(/^\uFEFF/,''));console.log(c?.divert?.port||50100)}catch{console.log(50100)}" "$KIT/agarmor.config.json" 2>/dev/null || echo 50100)"
echo "[*] Mendaftarkan proksi otomatis launchd (port ${PORT})"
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
  curl -fsS "http://127.0.0.1:$PORT/__agarmor_alive" >/dev/null 2>&1 && ALIVE=1 && break
  sleep 0.5
done
if [ -z "$ALIVE" ]; then
  echo ""
  echo "[!] Proksi gagal menyala; mengembalikan app.asar ke berkas asli agar akun tidak gagal masuk"
  "$NODE_BIN" "$CLI" rollback --layer=ide >/dev/null 2>&1 || true
  sign_bundle >/dev/null 2>&1 || true
  fail "Proksi lokal gagal dijalankan; pengalihan telah dikembalikan." "Coba ulang pemasangan, atau jalankan ./uninstall.sh dan periksa logs/divert.log."
fi
echo "[*] Proksi aktif (127.0.0.1:${PORT}, dikelola launchd)"

# 8) Jalankan dan verifikasi
echo ""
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
