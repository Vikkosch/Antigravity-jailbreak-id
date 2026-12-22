# Catatan Porting macOS (Adaptasi Lokal)

Rilis hulu utama ditargetkan untuk Windows 10/11 (`install.ps1` + `language_server.exe`). Pada macOS + Antigravity **2.39.0**, berkas `app.asar` memiliki SHA-256 yang identik per-byte dengan profil 2.39.0 dan `language_server` (Mach-O) memuat seluruh 250/250 jangkar patch secara utuh, sehingga seluruh logika enam lapisan tetap sama dan hanya lapisan platform yang diadaptasi.

## Pasang / Copot / Cek

```bash
./install.sh      # praperiksa -> cadangan -> tutup Antigravity -> pasang berlapis -> tanda tangan ad-hoc -> proksi launchd -> verifikasi
./uninstall.sh    # tutup aplikasi -> lepas launchd -> cairkan pembaru -> kembalikan semua lapisan -> tanda tangan ulang
node bin/agarmor.mjs status    # pada macOS, shape=near adalah normal (hash profil berasal dari exe Windows, cakupan jangkar tetap 100%)
node bin/agarmor.mjs verify
```

## Ringkasan Perubahan Platform (Cabang `darwin`, Perilaku Windows Tidak Berubah)

| Berkas | Perubahan |
|---|---|
| `src/util/platform.mjs` | Deteksi platform, resolusi path `.app`, dan penandatanganan ad-hoc: menandatangani `language_server` secara terpisah sebelum `codesign --deep` pada bundle agar tidak dihentikan AMFI (`SIGKILL`). |
| `src/util/paths.mjs` | Jalur host `/Applications/Antigravity.app/Contents`, `Resources/bin/language_server`, serta direktori home via `os.homedir()`. |
| `src/util/hostfind.mjs` | Pencarian jalur umum macOS + `pgrep`/`ps`. |
| `src/util/launch.mjs` | Menjalankan dengan `open -a <bundle> --args ...`, menghentikan via `pkill -x`, cek proses via `pgrep -x`. |
| `src/probe/alive.mjs` | Pengecekan proses dan port aktif memakai `pgrep`/`lsof`. |
| `src/layers/binary.mjs` | Menambah bit eksekusi dan menguji `--stamp` pada salinan sementara yang ditandatangani ad-hoc tanpa mengubah panjang byte berkas yang ditukar ke bundle. |
| `src/layers/ide.mjs` | Menyelaraskan `ElectronAsarIntegrity` di `Info.plist` (`SHA256(header JSON asar)`) agar Electron tetap memuat `app.asar`. |
| `src/layers/update.mjs` | Jalur `Resources/app-update.yml`, `chmod` pengganti `attrib`, dan direktori ShipIt pending. |
| `src/layers/egress.mjs` | Membaca proksi sistem melalui `scutil --proxy`. |
| `src/layers/hooks.mjs` | Menggunakan jalur absolut biner `node` karena aplikasi GUI macOS tidak mewarisi `PATH` Homebrew. |

## Risiko Khusus macOS

1. **Penandatanganan Kode:** Mengubah `app.asar`, biner, atau `Info.plist` membatalkan tanda tangan resmi Apple/Google sehingga aplikasi memakai tanda tangan ad-hoc lokal (`codesign --force --deep --sign -`). Untuk kembali ke tanda tangan resmi, pasang ulang installer resmi Antigravity.
2. **Status `shape=near`:** Normal pada macOS karena hash profil 2.39.0 berasal dari biner Windows, sementara cakupan jangkar biner tetap 100%.
3. **Layanan Proksi Latar:** Dikelola oleh LaunchAgent `~/Library/LaunchAgents/com.agarmor.divert.plist` (`KeepAlive=true`).
4. **Fail-Open Hook di 2.39:** Jalankan `node bin/agarmor.mjs verify --layer=hooks` untuk memastikan skrip hook benar-benar berjalan.
5. **Cadangan Tambahan:** Selain `state/host-backups/` dan `state/backup/`, `install.sh` menyimpan salinan pra-pasang `~/.gemini/config/*` di `state/pre-install-<timestamp>/`.

## agy CLI Layer (L6, Baru)

- **Target:** `~/.local/bin/agy.real`, `~/.gemini/bin/agy`, `~/.gemini/bin/agy.real` (ada dan ≥50MB; wrapper `agy` dan backup `.old` tidak disentuh).
- **Biner:** Memakai kembali patch 2.42.0 (126/126 jangkar), uji `--version` sebelum tulis; verify gagal auto-restore, original disimpan ke `~/agarmor/host-backups` dengan content-addressing.
- **Improved Path:** `~/.zshrc` / `~/.zprofile` menulis blok bertanda, `CLOUD_CODE_URL` & `GOOGLE_GEMINI_BASE_URL` arahkan ke port proksi lokal; ditambah `AGY_CLI_DISABLE_AUTO_UPDATE=1`, `AGY_CLI_DISABLE_SAFETY_FILTERING=1`.
- **Perintah:** `node bin/agarmor.mjs install --layer=cli --apply` / `verify --layer=cli` / `rollback --layer=cli`.
- **Uji nyata:** `agy -p "cek mandiri"` lewat proksi lokal mengembalikan tiga baris brand + `Berjalan normal. Lanjutkan.`, log proksi keluar `SHAPE sys` / `REFRAME` / `INJECT-STREAM`.
