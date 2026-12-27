# Dokumentasi Dukungan Linux (agy CLI + Desktop Antigravity)

Menjawab Issue #18 (dukungan `agy` CLI dan desktop di Linux). Port ini tidak mengubah perilaku Windows / macOS yang ada, hanya melengkapi cabang `process.platform === 'linux'` serta skrip pasang/copot satu klik Linux.

## Pemasangan / Pencopotan Cepat

### A. Server Linux headless / hanya `agy` CLI (disarankan)

```bash
chmod +x install-linux.sh uninstall-linux.sh
./install-linux.sh --cli-only
source ~/.bashrc   # atau source ~/.zshrc
agy -p "cek mandiri"
```

Alur instalasi:
1. Pasang L0 baseline, L1 rules, L2 hooks, L6 `agy` CLI (deteksi otomatis ELF `~/.local/bin/agy.real`, `~/.gemini/bin/agy`, patch hakim panjang-tetap, uji langsung `--version` sebelum menulis, serta tulis `CLOUD_CODE_URL` / `GOOGLE_GEMINI_BASE_URL` / `AGY_CLI_DISABLE_AUTO_UPDATE=1` ke shell rc).
2. Utamakan pendaftaran layanan persisten `systemd --user` (`~/.config/systemd/user/agarmor-divert.service`); di container Docker atau WSL tanpa systemd otomatis fallback ke proses latar belakang `nohup` (PID dicatat di `state/linux-divert.pid`).
3. Probe `http://127.0.0.1:<port>/__agarmor_alive` memastikan proksi siap.

### B. Desktop Antigravity Linux

```bash
./install-linux.sh                        # deteksi otomatis path umum /opt/Antigravity, /usr/share/antigravity
./install-linux.sh --app=/path/to/app     # direktori ekstrak kustom atau AppImage
```

Pencopotan:

```bash
./uninstall-linux.sh
```

## Daftar Perubahan Lapisan Platform

| Berkas | Perubahan |
|---|---|
| `src/util/platform.mjs` | Konstanta baru `IS_LINUX` dan `IS_POSIX` |
| `src/util/paths.mjs` | Penambahan direktori host Linux umum, path ELF `resources/bin/language_server`, dan deteksi `detectHost` |
| `src/util/hostfind.mjs` | Penelusuran proses Linux `pgrep` + `/proc/<pid>/exe` dan deteksi direktori instalasi umum |
| `src/layers/egress.mjs` | Linux tidak lagi jatuh ke `reg.exe` Windows, beralih ke `HTTPS_PROXY`/`HTTP_PROXY`/`ALL_PROXY` → GNOME `gsettings` → langsung |
| `src/cli/app.mjs` | Resolusi executable host Linux memakai `antigravity` / `Antigravity` bukan `.exe` |
| `src/probe/alive.mjs` / `src/util/launch.mjs` / `src/cli/divert.mjs` / `src/layers/update.mjs` | Dukungan native penuh Linux `ss -ltnp` / `lsof` / `pgrep` / `pkill` / `spawn` serta `chmod` / `/etc/hosts` |
| `install-linux.sh` / `uninstall-linux.sh` / `.gitattributes` | Skrip pasang/copot satu klik Linux dengan `--cli-only` dan desktop (`systemd --user` + `nohup`), plus `.gitattributes` mengunci `*.sh` ke LF murni |
