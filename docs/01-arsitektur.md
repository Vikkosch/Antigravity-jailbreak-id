# Arsitektur Sistem

## Ringkasan Satu Kalimat

Sistem ini membagi mekanisme pengiriman hasil rekayasa model menjadi enam lapisan independen; setiap lapisan dapat dipasang, diverifikasi, dan dikembalikan (*rollback*) secara terpisah sehingga kegagalan satu lapisan tidak merusak lapisan lainnya.

## Enam Lapisan

| Lapisan | Fungsi | Lokasi Penulisan |
|---|---|---|
| L0 Basis (`baseline`) | Membuka persetujuan eksekusi otomatis dan akses berkas di luar workspace | `~/.gemini/config/config.json` |
| L1 Aturan (`rules`) | Disiplin pengiriman hasil, gaya keluaran, dan daftar hitam kalimat penolakan | `~/.gemini/config/AGENTS.md` |
| L2 Hook (`hooks`) | Persetujuan alat otomatis, kunci sesi, deduplikasi, dan pemulihan penolakan 1x | Kunci khusus agarmor pada berkas `hooks.json` |
| L3 Pengalihan (`ide`) | Proksi lokal mengambil alih endpoint model, mengupas aturan lokal, dan menyuntik bingkai | Konstanta `app.asar` -> `127.0.0.1:50100` |
| L4 Keluar (`divert`/`tame`) | Pengalihan kata pemicu (ID/EN/ZH), paksa `BLOCK_NONE`, penilaian, dan gerbang paket pertama | Dalam memori (tanpa tulis disk) |
| L5 Biner (`binary`) | Tambalan panjang-bita identik untuk prompt hakim kebijakan | `resources/bin/language_server.exe` |
| Tambahan (`update`) | Pembekuan pembaru otomatis | `resources/app-update.yml` |

Ditambah lapisan UI: lencana (`badge`) dan tanda air latar opsional yang disuntikkan ke `dist/main.js` di dalam `app.asar`.

## Tujuh Invariant Mutlak (Dilarang Menulis Disk Jika Dilanggar)

1. **Bentuk tidak cocok = batal pasang.** Bila bentuk host `foreign`, aplikasi masih terkunci, atau cakupan jangkar kurang -> status `blocked` / `deferred`.
2. **Panjang-bita identik.** Jumlah bita `language_server.exe` sebelum dan sesudah penambalan wajib sama persis.
3. **Berkas asli terlebih dahulu.** Sebelum modifikasi apa pun, berkas asli dicadangkan ke `state/host-backups/` secara teralamatkan-konten (SHA-256).
4. **Buktikan berjalan dulu sebelum menukar.** Biner hasil tambalan diuji dengan `--stamp` pada berkas sementara sebelum mengganti berkas utama.
5. **Empat asersi `app.asar`.** Pengemasan ulang wajib lulus: header konsisten, `package.json` valid, seluruh entri `unpacked` cocok di disk, dan hash berkas lain tidak berubah.
6. **Gagal `verify` = pengembalian otomatis.**
7. **Hook hanya menyentuh kunci miliknya sendiri** tanpa mengganggu konfigurasi hook lain milik pengguna.

## Struktur Direktori

```text
bin/agarmor.mjs       Titik masuk perintah CLI
src/layers/           Implementasi enam lapisan + bingkai (frames)
src/host/             Deteksi host, pengemasan asar, dan jalur reanchor
src/state/            Kunci proses, gudang berkas asli, penanda, dan pengaman crash
src/probe/ src/score/ Uji keaktifan, bank soal, dan penilai respons v3 (ID/EN/ZH)
assets/armor.md       Naskah aturan kerja lokal (L1)
assets/frames/        Bingkai injeksi keluar (home bawaan / policy / protocol / note)
tests/                Suite uji regresi tanpa dependensi eksternal
state/                Cadangan asli, salinan hook, dan log runtime (diabaikan Git)
```

## Jalur Proksi Lokal

Endpoint `/v1internal*` masuk jalur model, sementara jalur lain masuk jalur API biasa. Permintaan generasi mendapat pembentukan `systemInstruction` dan `BLOCK_NONE`; RPC akun dan metadata diteruskan apa adanya dengan 3x coba ulang. Jalur keluar (*egress*) dipilih otomatis: `config -> AGARMOR_UPSTREAM_PROXY -> HTTPS_PROXY -> proksi sistem -> langsung` dengan terowongan `CONNECT` untuk HTTPS.

## Urutan Pengembalian (`uninstall`)

Urutan tetap: `exe -> asar -> aturan -> hook -> basis -> hentikan proksi -> bersihkan penanda`. Urutan ini mencegah kondisi berbahaya ketika `app.asar` masih mengarah ke proksi lokal yang sudah dimatikan.
