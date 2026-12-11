#!/usr/bin/env bash
# Infinite-N · Lapisan Antigravity — Pencopotan macOS (setara uninstall.ps1)
set -u

KIT="$(cd "$(dirname "$0")" && pwd)"
CLI="$KIT/bin/agarmor.mjs"
PLIST_LABEL="com.agarmor.divert"
PLIST_PATH="$HOME/Library/LaunchAgents/$PLIST_LABEL.plist"

NODE_BIN="$(command -v node || true)"
[ -n "$NODE_BIN" ] || { echo "[X] Node.js tidak ditemukan, tidak dapat mencopot."; exit 1; }

BUNDLE=""
for c in "/Applications/Antigravity.app" "$HOME/Applications/Antigravity.app"; do
  [ -d "$c/Contents/Resources" ] && BUNDLE="$c" && break
done

echo "[*] Menutup Antigravity"
osascript -e 'tell application "Antigravity" to quit' >/dev/null 2>&1 || true
sleep 2
pkill -x Antigravity >/dev/null 2>&1 || true
pkill -x language_server >/dev/null 2>&1 || true
sleep 1

echo "[*] Menghentikan proksi dan menghapus layanan otomatis launchd"
UID_NOW="$(id -u)"
launchctl bootout "gui/$UID_NOW/$PLIST_LABEL" >/dev/null 2>&1 || true
rm -f "$PLIST_PATH"
"$NODE_BIN" "$CLI" divert stop >/dev/null 2>&1 || true

echo "[*] Mencairkan pembaru otomatis (mengembalikan app-update.yml)"
"$NODE_BIN" "$CLI" update unfreeze --apply || echo "    [!] Pencairan gagal (kemungkinan memang belum dibekukan), lanjut ke lapisan berikutnya"

echo "[*] Mengembalikan seluruh lapisan ke kondisi semula"
"$NODE_BIN" "$CLI" uninstall --apply

if [ -n "$BUNDLE" ]; then
  echo "[*] Menandatangani ulang ad-hoc ${BUNDLE}"
  codesign --force --sign - "$BUNDLE/Contents/Resources/bin/language_server" || echo "    [!] Penandatanganan language_server gagal"
  codesign --force --deep --sign - "$BUNDLE" || echo "    [!] Penandatanganan ulang bundle gagal; jalankan manual: codesign --force --deep --sign - \"$BUNDLE\""
fi

echo ""
echo "[OK] Seluruh lapisan telah dicopot. Silakan buka kembali Antigravity."
echo "     Untuk kembali ke tanda tangan resmi pabrikan, pasang ulang paket resmi; folder state/ dan logs/ boleh dihapus manual."
